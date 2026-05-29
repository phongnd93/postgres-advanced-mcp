import { z } from "zod";
import { query } from "../utils/connection.js";

const IndexAdvisorInputSchema = z.object({
  table: z.string().optional().describe("Specific table to analyze (analyzes all if omitted)"),
  schema: z.string().default("public").describe("Schema name"),
  includeUnused: z
    .boolean()
    .default(true)
    .describe("Include detection of unused indexes that could be dropped"),
});

export type IndexAdvisorInput = z.infer<typeof IndexAdvisorInputSchema>;

export function getIndexAdvisorToolDefinition() {
  return {
    name: "pg_index_advisor",
    description:
      "Analyze database tables and query patterns to recommend optimal indexes. " +
      "Examines sequential scans, missing index hints from pg_stat_user_tables, " +
      "and detects unused indexes that waste write performance.",
    inputSchema: {
      type: "object" as const,
      properties: {
        table: {
          type: "string",
          description: "Specific table to analyze (analyzes all if omitted)",
        },
        schema: { type: "string", default: "public", description: "Schema name" },
        includeUnused: {
          type: "boolean",
          default: true,
          description: "Include detection of unused indexes that could be dropped",
        },
      },
      required: [],
    },
  };
}

interface SeqScanInfo {
  relname: string;
  seq_scan: string;
  seq_tup_read: string;
  idx_scan: string;
  n_live_tup: string;
}

interface ForeignKeyInfo {
  table_name: string;
  column_name: string;
  constraint_name: string;
  foreign_table: string;
  foreign_column: string;
}

interface UnusedIndexInfo {
  table: string;
  index: string;
  size: string;
  scans: string;
}

export async function handleIndexAdvisor(
  input: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const parsed = IndexAdvisorInputSchema.parse(input);
  const sections: string[] = [];

  // 1. Find tables with high sequential scans (potential index candidates)
  const seqScanQuery = `
    SELECT relname,
           seq_scan,
           seq_tup_read,
           idx_scan,
           n_live_tup
    FROM pg_stat_user_tables
    WHERE schemaname = $1
      AND seq_scan > 0
      ${parsed.table ? "AND relname = $2" : ""}
    ORDER BY seq_tup_read DESC
    LIMIT 50;
  `;
  const seqScanParams = parsed.table
    ? [parsed.schema, parsed.table]
    : [parsed.schema];
  const seqScanResult = await query(seqScanQuery, seqScanParams);
  const seqScans = seqScanResult.rows as SeqScanInfo[];

  if (seqScans.length > 0) {
    sections.push("## Tables with High Sequential Scans\n");
    sections.push(
      "These tables are being scanned sequentially frequently. " +
        "If specific columns are used in WHERE/JOIN clauses, they may benefit from indexes.\n"
    );

    for (const t of seqScans) {
      const seqCount = parseInt(t.seq_scan, 10);
      const idxCount = parseInt(t.idx_scan, 10);
      const ratio =
        seqCount + idxCount > 0
          ? ((seqCount / (seqCount + idxCount)) * 100).toFixed(1)
          : "N/A";

      sections.push(
        `- **${t.relname}**: ${t.seq_scan} seq scans, ${t.idx_scan} index scans ` +
          `(${ratio}% sequential), ${t.n_live_tup} rows, ${t.seq_tup_read} tuples read sequentially`
      );
    }
    sections.push("");
  }

  // 2. Find foreign key columns without indexes
  const fkQuery = `
    SELECT
      tc.table_name,
      kcu.column_name,
      tc.constraint_name,
      ccu.table_name AS foreign_table,
      ccu.column_name AS foreign_column
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name
      AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = $1
      ${parsed.table ? "AND tc.table_name = $2" : ""}
    ORDER BY tc.table_name;
  `;
  const fkParams = parsed.table
    ? [parsed.schema, parsed.table]
    : [parsed.schema];
  const fkResult = await query(fkQuery, fkParams);
  const foreignKeys = fkResult.rows as ForeignKeyInfo[];

  // Check which FK columns lack indexes
  const missingFkIndexes: Array<{ table: string; column: string; constraint: string }> = [];
  for (const fk of foreignKeys) {
    const indexCheckQuery = `
      SELECT 1
      FROM pg_indexes
      WHERE schemaname = $1
        AND tablename = $2
        AND indexdef LIKE '%${fk.column_name}%'
      LIMIT 1;
    `;
    const indexResult = await query(indexCheckQuery, [parsed.schema, fk.table_name]);
    if (indexResult.rows.length === 0) {
      missingFkIndexes.push({
        table: fk.table_name,
        column: fk.column_name,
        constraint: fk.constraint_name,
      });
    }
  }

  if (missingFkIndexes.length > 0) {
    sections.push("## Missing Foreign Key Indexes\n");
    sections.push(
      "Foreign key columns without indexes cause slow JOIN operations " +
        "and slow ON DELETE/UPDATE CASCADE operations.\n"
    );
    for (const missing of missingFkIndexes) {
      sections.push(
        `- **${missing.table}.${missing.column}** (${missing.constraint})`
      );
    }
    sections.push("");
  }

  // 3. Detect unused indexes
  if (parsed.includeUnused) {
    const unusedQuery = `
      SELECT
        schemaname || '.' || tablename AS table,
        indexrelname AS index,
        pg_size_pretty(pg_relation_size(indexrelid)) AS size,
        idx_scan AS scans
      FROM pg_stat_user_indexes
      JOIN pg_index ON pg_stat_user_indexes.indexrelid = pg_index.indexrelid
      WHERE schemaname = $1
        AND idx_scan < 50
        AND NOT indisunique
        AND NOT indisprimary
        ${parsed.table ? "AND tablename = $2" : ""}
      ORDER BY pg_relation_size(indexrelid) DESC;
    `;
    const unusedParams = parsed.table
      ? [parsed.schema, parsed.table]
      : [parsed.schema];
    const unusedResult = await query(unusedQuery, unusedParams);
    const unusedIndexes = unusedResult.rows as UnusedIndexInfo[];

    if (unusedIndexes.length > 0) {
      sections.push("## Unused Indexes (Candidates for Removal)\n");
      sections.push(
        "These indexes have very few scans and may be wasting write performance " +
          "and disk space. Verify they aren't used by rare but critical queries before dropping.\n"
      );
      for (const idx of unusedIndexes) {
        sections.push(`- **${idx.index}** on ${idx.table} — ${idx.size}, only ${idx.scans} scans`);
      }
      sections.push("");
    }
  }

  // 4. Generate CREATE INDEX suggestions
  sections.push("## Suggested Index Statements\n");
  const suggestions: string[] = [];

  for (const missing of missingFkIndexes) {
    const stmt = `CREATE INDEX CONCURRENTLY idx_${missing.table}_${missing.column} ON "${parsed.schema}"."${missing.table}" ("${missing.column}");`;
    suggestions.push(stmt);
  }

  if (suggestions.length > 0) {
    sections.push("```sql");
    sections.push(suggestions.join("\n"));
    sections.push("```");
  } else {
    sections.push("_No specific index suggestions at this time. Check the sequential scan analysis above for manual review._");
  }

  sections.push("");
  sections.push(
    "💡 **Tip**: Always use `CREATE INDEX CONCURRENTLY` on production databases to avoid locking the table. " +
      "Run `pg_explain_analyze` on your slow queries to see exactly where indexes would help."
  );

  return {
    content: [{ type: "text", text: sections.join("\n") }],
  };
}
