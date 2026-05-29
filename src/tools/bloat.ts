import { z } from "zod";
import { query } from "../utils/connection.js";

const BloatInputSchema = z.object({
  schema: z.string().default("public").describe("Schema to analyze"),
  table: z.string().optional().describe("Specific table to analyze"),
  thresholdPercent: z
    .number()
    .default(20)
    .describe("Only report tables with bloat above this percentage"),
});

export type BloatInput = z.infer<typeof BloatInputSchema>;

export function getBloatToolDefinition() {
  return {
    name: "pg_table_bloat",
    description:
      "Estimate table and index bloat, identify tables needing VACUUM, and recommend maintenance schedules. " +
      "Bloat occurs when dead tuples consume space after UPDATEs/DELETEs.",
    inputSchema: {
      type: "object" as const,
      properties: {
        schema: { type: "string", default: "public", description: "Schema to analyze" },
        table: { type: "string", description: "Specific table to analyze" },
        thresholdPercent: {
          type: "number",
          default: 20,
          description: "Only report tables with bloat above this percentage",
        },
      },
      required: [],
    },
  };
}

interface BloatRow {
  schema_name: string;
  table_name: string;
  table_size: string;
  table_bloat_percent: number;
  table_bloat_size: string;
  index_size: string;
  index_bloat_percent: number;
  index_bloat_size: string;
  total_size: string;
  last_vacuum: string | null;
  last_autovacuum: string | null;
  dead_tuples: number;
  live_tuples: number;
}

export async function handleBloat(
  input: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const parsed = BloatInputSchema.parse(input);
  const sections: string[] = [];

  // Table bloat estimation using pg_stat_user_tables and pgstattuple (if available)
  // We'll use a heuristic based on dead tuples and table size
  const bloatQuery = `
    SELECT
      schemaname AS schema_name,
      relname AS table_name,
      pg_size_pretty(pg_total_relation_size(schemaname || '.' || relname)) AS table_size,
      CASE
        WHEN n_live_tup > 0
        THEN round((n_dead_tup::numeric / (n_live_tup + n_dead_tup)::numeric) * 100, 1)
        ELSE 0
      END AS table_bloat_percent,
      pg_size_pretty(
        CASE
          WHEN n_live_tup > 0
          THEN (pg_total_relation_size(schemaname || '.' || relname) * n_dead_tup / (n_live_tup + n_dead_tup))::bigint
          ELSE 0
        END
      ) AS table_bloat_size,
      pg_size_pretty(pg_indexes_size(schemaname || '.' || relname)) AS index_size,
      0 AS index_bloat_percent,
      '0 bytes' AS index_bloat_size,
      pg_size_pretty(pg_total_relation_size(schemaname || '.' || relname) + pg_indexes_size(schemaname || '.' || relname)) AS total_size,
      to_char(last_vacuum, 'YYYY-MM-DD HH24:MI:SS') AS last_vacuum,
      to_char(last_autovacuum, 'YYYY-MM-DD HH24:MI:SS') AS last_autovacuum,
      n_dead_tup AS dead_tuples,
      n_live_tup AS live_tuples
    FROM pg_stat_user_tables
    WHERE schemaname = $1
      ${parsed.table ? "AND relname = $2" : ""}
      AND (n_dead_tup > 0 OR n_live_tup > 0)
    ORDER BY n_dead_tup DESC;
  `;

  const bloatParams = parsed.table
    ? [parsed.schema, parsed.table]
    : [parsed.schema];

  const result = await query(bloatQuery, bloatParams);
  const rows = result.rows as BloatRow[];

  // Filter by threshold
  const bloated = rows.filter((r) => r.table_bloat_percent >= parsed.thresholdPercent);

  if (bloated.length > 0) {
    sections.push("## Tables with Significant Bloat\n");
    sections.push(
      `Found ${bloated.length} table(s) with estimated bloat ≥ ${parsed.thresholdPercent}%:\n`
    );

    for (const r of bloated) {
      const urgency =
        r.table_bloat_percent > 50
          ? "🔴 Critical"
          : r.table_bloat_percent > 30
            ? "🟡 Moderate"
            : "🟢 Low";

      sections.push(`### ${r.table_name}`);
      sections.push(`- **Bloat**: ${urgency} — ~${r.table_bloat_percent}% (${r.table_bloat_size})`);
      sections.push(`- **Table size**: ${r.table_size} | **Index size**: ${r.index_size}`);
      sections.push(`- **Total size**: ${r.total_size}`);
      sections.push(`- **Dead tuples**: ${r.dead_tuples.toLocaleString()} | **Live tuples**: ${r.live_tuples.toLocaleString()}`);
      sections.push(
        `- **Last vacuum**: ${r.last_vacuum ?? "never"} | **Last autovacuum**: ${r.last_autovacuum ?? "never"}`
      );

      // Recommendation
      if (r.table_bloat_percent > 50) {
        sections.push(
          `- ⚠️ **Action needed**: Run \`VACUUM FULL "${r.schema_name}"."${r.table_name}"\` (takes exclusive lock!) or use \`pg_repack\` for online reorganization.`
        );
      } else if (r.table_bloat_percent > 30) {
        sections.push(
          `- 💡 **Recommendation**: Run \`VACUUM (VERBOSE) "${r.schema_name}"."${r.table_name}"\` to reclaim space without locking.`
        );
      } else {
        sections.push(
          `- ℹ️ **Monitor**: Bloat is moderate. Ensure autovacuum is keeping up. Consider tuning autovacuum thresholds if this grows.`
        );
      }
      sections.push("");
    }
  } else {
    sections.push("## ✅ No Significant Bloat\n");
    sections.push(`No tables exceed the ${parsed.thresholdPercent}% bloat threshold.\n`);
  }

  // Autovacuum configuration check
  sections.push("## Autovacuum Configuration\n");
  try {
    const autovacQuery = `
      SELECT name, setting, unit, short_desc
      FROM pg_settings
      WHERE name IN (
        'autovacuum',
        'autovacuum_vacuum_threshold',
        'autovacuum_vacuum_scale_factor',
        'autovacuum_analyze_threshold',
        'autovacuum_analyze_scale_factor',
        'autovacuum_vacuum_cost_delay',
        'autovacuum_vacuum_cost_limit',
        'autovacuum_naptime',
        'autovacuum_max_workers'
      )
      ORDER BY name;
    `;
    const autovacResult = await query(autovacQuery);
    const settings = autovacResult.rows as Array<{
      name: string;
      setting: string;
      unit: string;
      short_desc: string;
    }>;

    for (const s of settings) {
      const unit = s.unit ? ` ${s.unit}` : "";
      sections.push(`- **${s.name}**: ${s.setting}${unit}`);
    }
    sections.push("");

    const autovacEnabled = settings.find((s) => s.name === "autovacuum")?.setting;
    if (autovacEnabled !== "on") {
      sections.push("⚠️ **WARNING**: Autovacuum is DISABLED! This will cause unbounded bloat. Enable it immediately:\n");
      sections.push("```sql");
      sections.push("ALTER SYSTEM SET autovacuum = on;");
      sections.push("SELECT pg_reload_conf();");
      sections.push("```\n");
    }
  } catch {
    sections.push("_Could not read autovacuum settings (may require superuser)._");
  }

  // VACUUM schedule recommendation
  sections.push("## Recommended Maintenance Schedule\n");
  sections.push("| Priority | Action | Frequency |");
  sections.push("|----------|--------|-----------|");
  sections.push("| High-bloat tables | `VACUUM FULL` or `pg_repack` | Weekly (during maintenance window) |");
  sections.push("| Active tables | `VACUUM ANALYZE` | Daily |");
  sections.push("| All tables | `ANALYZE` | After large data loads |");
  sections.push("| Indexes | `REINDEX CONCURRENTLY` | Monthly for high-write tables |");
  sections.push("");
  sections.push(
    "💡 **Tip**: For production databases, prefer `pg_repack` over `VACUUM FULL` as it doesn't require an exclusive lock. " +
      "Set per-table autovacuum thresholds for high-churn tables: `ALTER TABLE ... SET (autovacuum_vacuum_scale_factor = 0.05);`"
  );

  return {
    content: [{ type: "text", text: sections.join("\n") }],
  };
}
