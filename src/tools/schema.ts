import { z } from "zod";
import { query } from "../utils/connection.js";

const SchemaDiffInputSchema = z.object({
  sourceSchema: z.string().default("public").describe("Source schema to compare from"),
  targetSchema: z.string().describe("Target schema to compare against"),
  generateSql: z
    .boolean()
    .default(true)
    .describe("Generate migration SQL to make source match target"),
});

export type SchemaDiffInput = z.infer<typeof SchemaDiffInputSchema>;

export function getSchemaDiffToolDefinition() {
  return {
    name: "pg_schema_diff",
    description:
      "Compare two database schemas (e.g., staging vs production) and output the differences. " +
      "Generates migration SQL to bring the source schema in sync with the target.",
    inputSchema: {
      type: "object" as const,
      properties: {
        sourceSchema: {
          type: "string",
          default: "public",
          description: "Source schema to compare from (the one to modify)",
        },
        targetSchema: {
          type: "string",
          description: "Target schema to compare against (the desired state)",
        },
        generateSql: {
          type: "boolean",
          default: true,
          description: "Generate migration SQL to make source match target",
        },
      },
      required: ["targetSchema"],
    },
  };
}

interface ColumnInfo {
  table_name: string;
  column_name: string;
  data_type: string;
  udt_name: string;
  is_nullable: string;
  column_default: string | null;
  character_maximum_length: number | null;
  numeric_precision: number | null;
  ordinal_position: number;
}

interface IndexInfo {
  tablename: string;
  indexname: string;
  indexdef: string;
}

interface ConstraintInfo {
  table_name: string;
  constraint_name: string;
  constraint_type: string;
  definition: string;
}

export async function handleSchemaDiff(
  input: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const parsed = SchemaDiffInputSchema.parse(input);
  const sections: string[] = [];
  const migrationSql: string[] = [];

  // Get columns for both schemas
  const columnsQuery = `
    SELECT table_name, column_name, data_type, udt_name, is_nullable,
           column_default, character_maximum_length, numeric_precision, ordinal_position
    FROM information_schema.columns
    WHERE table_schema = $1
    ORDER BY table_name, ordinal_position;
  `;

  const srcCols = (await query(columnsQuery, [parsed.sourceSchema])).rows as ColumnInfo[];
  const tgtCols = (await query(columnsQuery, [parsed.targetSchema])).rows as ColumnInfo[];

  // Get indexes
  const indexesQuery = `
    SELECT tablename, indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = $1
    ORDER BY tablename, indexname;
  `;
  const srcIndexes = (await query(indexesQuery, [parsed.sourceSchema])).rows as IndexInfo[];
  const tgtIndexes = (await query(indexesQuery, [parsed.targetSchema])).rows as IndexInfo[];

  // Build column maps: table -> columns
  function buildColMap(cols: ColumnInfo[]) {
    const map = new Map<string, ColumnInfo[]>();
    for (const c of cols) {
      if (!map.has(c.table_name)) map.set(c.table_name, []);
      map.get(c.table_name)!.push(c);
    }
    return map;
  }

  const srcColMap = buildColMap(srcCols);
  const tgtColMap = buildColMap(tgtCols);

  const srcTables = new Set(srcColMap.keys());
  const tgtTables = new Set(tgtColMap.keys());

  // Tables in target but not in source (need to CREATE)
  const missingTables = Array.from(tgtTables).filter((t) => !srcTables.has(t));
  // Tables in source but not in target (need to DROP)
  const extraTables = Array.from(srcTables).filter((t) => !tgtTables.has(t));

  if (missingTables.length > 0) {
    sections.push("## Missing Tables (in target, not in source)\n");
    for (const t of missingTables) {
      sections.push(`- \`${t}\``);
    }
    sections.push("");
  }

  if (extraTables.length > 0) {
    sections.push("## Extra Tables (in source, not in target)\n");
    for (const t of extraTables) {
      sections.push(`- \`${t}\``);
    }
    sections.push("");
  }

  // Compare columns in shared tables
  const sharedTables = Array.from(srcTables).filter((t) => tgtTables.has(t));
  const missingColumns: Array<{ table: string; column: string; definition: string }> = [];
  const typeChanges: Array<{ table: string; column: string; from: string; to: string }> = [];

  for (const table of sharedTables) {
    const srcColsMap = new Map(srcColMap.get(table)!.map((c) => [c.column_name, c]));
    const tgtColsMap = new Map(tgtColMap.get(table)!.map((c) => [c.column_name, c]));

    tgtColsMap.forEach((tgtCol, colName) => {
      const srcCol = srcColsMap.get(colName);
      if (!srcCol) {
        missingColumns.push({
          table,
          column: colName,
          definition: `${tgtCol.data_type}${tgtCol.character_maximum_length ? `(${tgtCol.character_maximum_length})` : ""} ${tgtCol.is_nullable === "YES" ? "NULL" : "NOT NULL"}${tgtCol.column_default ? ` DEFAULT ${tgtCol.column_default}` : ""}`,
        });
        return;
      }

      // Check type changes
      const srcType = srcCol.udt_name;
      const tgtType = tgtCol.udt_name;
      if (srcType !== tgtType) {
        typeChanges.push({ table, column: colName, from: srcType, to: tgtType });
      }
    });
  }

  if (missingColumns.length > 0) {
    sections.push("## Missing Columns\n");
    for (const c of missingColumns) {
      sections.push(`- \`${c.table}.${c.column}\` — \`${c.definition}\``);
    }
    sections.push("");
  }

  if (typeChanges.length > 0) {
    sections.push("## Type Mismatches\n");
    for (const c of typeChanges) {
      sections.push(`- \`${c.table}.${c.column}\`: \`${c.from}\` → \`${c.to}\``);
    }
    sections.push("");
  }

  // Generate migration SQL
  if (parsed.generateSql) {
    // Create missing tables (generate full CREATE TABLE from target schema)
    for (const table of missingTables) {
      const cols = tgtColMap.get(table)!;
      const colDefs = cols
        .map(
          (c) =>
            `  "${c.column_name}" ${c.udt_name}${c.character_maximum_length ? `(${c.character_maximum_length})` : ""} ${c.is_nullable === "YES" ? "" : "NOT NULL"}${c.column_default ? ` DEFAULT ${c.column_default}` : ""}`
        )
        .join(",\n");
      migrationSql.push(`CREATE TABLE "${parsed.sourceSchema}"."${table}" (\n${colDefs}\n);`);
    }

    // Drop extra tables
    for (const table of extraTables) {
      migrationSql.push(`DROP TABLE IF EXISTS "${parsed.sourceSchema}"."${table}" CASCADE;`);
    }

    // Add missing columns
    for (const c of missingColumns) {
      migrationSql.push(
        `ALTER TABLE "${parsed.sourceSchema}"."${c.table}" ADD COLUMN "${c.column}" ${c.definition};`
      );
    }

    // Type changes (caution: may need USING clause)
    for (const c of typeChanges) {
      migrationSql.push(
        `-- WARNING: Verify this cast is safe before running!\nALTER TABLE "${parsed.sourceSchema}"."${c.table}" ALTER COLUMN "${c.column}" TYPE ${c.to} USING "${c.column}"::${c.to};`
      );
    }

    if (migrationSql.length > 0) {
      sections.push("## Migration SQL\n");
      sections.push("```sql");
      sections.push(`-- Migration: ${parsed.sourceSchema} → ${parsed.targetSchema}`);
      sections.push(`-- Generated at: ${new Date().toISOString()}`);
      sections.push("-- Review carefully before executing!\n");
      sections.push("BEGIN;\n");
      sections.push(migrationSql.join("\n\n"));
      sections.push("\n\nCOMMIT;");
      sections.push("```");
    } else {
      sections.push("## Migration SQL\n");
      sections.push("_Schemas are identical. No migration needed._");
    }
  }

  if (sections.length === 0) {
    sections.push("✅ Schemas are identical. No differences found.");
  }

  return {
    content: [{ type: "text", text: sections.join("\n") }],
  };
}
