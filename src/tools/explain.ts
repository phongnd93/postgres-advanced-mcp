import { z } from "zod";
import { query } from "../utils/connection.js";

const ExplainInputSchema = z.object({
  sql: z.string().describe("The SQL query to analyze"),
  analyze: z
    .boolean()
    .default(true)
    .describe("Actually execute the query (EXPLAIN ANALYZE vs EXPLAIN)"),
  buffers: z.boolean().default(true).describe("Include buffer usage information"),
  verbose: z.boolean().default(false).describe("Include output column list"),
  format: z
    .enum(["text", "json"])
    .default("json")
    .describe("Output format"),
});

export type ExplainInput = z.infer<typeof ExplainInputSchema>;

export function getExplainToolDefinition() {
  return {
    name: "pg_explain_analyze",
    description:
      "Run EXPLAIN ANALYZE on a SQL query and provide AI-friendly interpretation of query performance, " +
      "identifying bottlenecks, missing indexes, sequential scans, and offering optimization suggestions.",
    inputSchema: {
      type: "object" as const,
      properties: {
        sql: { type: "string", description: "The SQL query to analyze" },
        analyze: {
          type: "boolean",
          default: true,
          description: "Actually execute the query (EXPLAIN ANALYZE vs EXPLAIN)",
        },
        buffers: {
          type: "boolean",
          default: true,
          description: "Include buffer usage information",
        },
        verbose: {
          type: "boolean",
          default: false,
          description: "Include output column list",
        },
        format: {
          type: "string",
          enum: ["text", "json"],
          default: "json",
          description: "Output format",
        },
      },
      required: ["sql"],
    },
  };
}

interface PlanNode {
  "Node Type": string;
  "Total Cost": number;
  "Actual Total Time"?: number;
  "Actual Rows"?: number;
  "Actual Loops"?: number;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  "Relation Name"?: string;
  "Index Name"?: string;
  "Filter"?: string;
  "Rows Removed by Filter"?: number;
  "Sort Method"?: string;
  "Sort Space Used"?: number;
  Plans?: PlanNode[];
  [key: string]: unknown;
}

function interpretPlan(node: PlanNode, depth = 0): string[] {
  const insights: string[] = [];
  const indent = "  ".repeat(depth);
  const nodeType = node["Node Type"];
  const cost = node["Total Cost"];
  const actualTime = node["Actual Total Time"];
  const relation = node["Relation Name"];
  const indexName = node["Index Name"];
  const rowsRemoved = node["Rows Removed by Filter"] ?? 0;

  // Detect sequential scans on large tables
  if (nodeType === "Seq Scan") {
    if (cost > 1000) {
      insights.push(
        `${indent}⚠️  SEQUENTIAL SCAN on "${relation}" (cost: ${cost.toFixed(1)}). ` +
          `Consider adding an index.`
      );
    }
    if (rowsRemoved > 0) {
      insights.push(
        `${indent}⚠️  Filter removed ${rowsRemoved} rows on "${relation}". ` +
          `An index on the filter column(s) could help.`
      );
    }
  }

  // Detect nested loop with high cost
  if (nodeType === "Nested Loop" && cost > 10000) {
    insights.push(
      `${indent}⚠️  Expensive NESTED LOOP (cost: ${cost.toFixed(1)}). ` +
        `Consider a hash or merge join by ensuring join columns are indexed.`
    );
  }

  // Detect sort operations
  if (nodeType === "Sort") {
    const method = node["Sort Method"];
    const spaceUsed = node["Sort Space Used"];
    if (method === "external merge Disk") {
      insights.push(
        `${indent}⚠️  External disk SORT (space: ${spaceUsed}kB). ` +
          `Consider increasing work_mem or adding an index to avoid sorting.`
      );
    }
  }

  // Detect hash joins with high memory
  if (nodeType === "Hash Join" && cost > 5000) {
    insights.push(
      `${indent}ℹ️  HASH JOIN (cost: ${cost.toFixed(1)}). Usually efficient, but verify both sides fit in memory.`
    );
  }

  // Detect high buffer reads (cache misses)
  const readBlocks = node["Shared Read Blocks"] ?? 0;
  const hitBlocks = node["Shared Hit Blocks"] ?? 0;
  if (readBlocks > 1000 && readBlocks > hitBlocks) {
    insights.push(
      `${indent}⚠️  High disk I/O: ${readBlocks} blocks read vs ${hitBlocks} cached. ` +
        `Consider increasing shared_buffers or ensuring data is warm in cache.`
    );
  }

  // Positive indicators
  if (nodeType === "Index Only Scan") {
    insights.push(`${indent}✅ Index Only Scan on "${relation}" using "${indexName}" — very efficient.`);
  }
  if (nodeType === "Index Scan" && (actualTime ?? 0) < 1) {
    insights.push(`${indent}✅ Fast Index Scan on "${relation}" using "${indexName}".`);
  }

  // Recurse into child plans
  if (node.Plans) {
    for (const child of node.Plans) {
      insights.push(...interpretPlan(child, depth + 1));
    }
  }

  return insights;
}

export async function handleExplain(
  input: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const parsed = ExplainInputSchema.parse(input);

  const options: string[] = [];
  if (parsed.format === "json") options.push("FORMAT JSON");
  if (parsed.analyze) options.push("ANALYZE true");
  if (parsed.buffers) options.push("BUFFERS true");
  if (parsed.verbose) options.push("VERBOSE true");

  // Wrap in a transaction to rollback if ANALYZE
  let explainResult: string;
  let planData: PlanNode | null = null;

  if (parsed.analyze) {
    // Use a transaction so we can ROLLBACK after ANALYZE
    await query("BEGIN");
    try {
      const explainSql = `EXPLAIN (${options.join(", ")}) ${parsed.sql}`;
      const result = await query(explainSql);
      explainResult = result.rows.map((r: Record<string, unknown>) => r["QUERY PLAN"]).join("\n");

      if (parsed.format === "json") {
        planData = result.rows[0]?.["QUERY PLAN"] as unknown as PlanNode;
        // The JSON output wraps in an array
        if (Array.isArray(planData)) {
          planData = planData[0] as PlanNode;
        }
      }
    } finally {
      await query("ROLLBACK");
    }
  } else {
    const explainSql = `EXPLAIN (${options.join(", ")}) ${parsed.sql}`;
    const result = await query(explainSql);
    explainResult = result.rows.map((r: Record<string, unknown>) => r["QUERY PLAN"]).join("\n");

    if (parsed.format === "json") {
      planData = result.rows[0]?.["QUERY PLAN"] as unknown as PlanNode;
      if (Array.isArray(planData)) {
        planData = planData[0] as PlanNode;
      }
    }
  }

  const sections: string[] = [];

  sections.push("## EXPLAIN ANALYZE Results\n");
  sections.push("```\n" + explainResult + "\n```\n");

  if (planData) {
    const insights = interpretPlan(planData);
    if (insights.length > 0) {
      sections.push("## Performance Insights\n");
      sections.push(insights.join("\n"));
      sections.push("");
    }

    // Summary stats
    const planningTime = (planData as Record<string, unknown>)["Planning Time"];
    const executionTime = (planData as Record<string, unknown>)["Execution Time"];
    if (planningTime !== undefined || executionTime !== undefined) {
      sections.push("## Timing Summary\n");
      if (planningTime !== undefined) sections.push(`- Planning: ${planningTime}ms`);
      if (executionTime !== undefined) sections.push(`- Execution: ${executionTime}ms`);
      sections.push("");
    }
  }

  return {
    content: [{ type: "text", text: sections.join("\n") }],
  };
}
