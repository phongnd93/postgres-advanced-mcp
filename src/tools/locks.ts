import { z } from "zod";
import { query } from "../utils/connection.js";

const LockDetectorInputSchema = z.object({
  includeIdle: z.boolean().default(false).describe("Include idle connections"),
  checkDeadlocks: z.boolean().default(true).describe("Query pg_stat_activity for deadlock info"),
  blockingThreshold: z
    .number()
    .default(5)
    .describe("Minimum seconds of blocking to report (default: 5)"),
});

export type LockDetectorInput = z.infer<typeof LockDetectorInputSchema>;

export function getLockDetectorToolDefinition() {
  return {
    name: "pg_deadlock_detector",
    description:
      "Detect lock contention, blocking chains, and potential deadlocks in PostgreSQL. " +
      "Shows which queries are blocking others, for how long, and suggests resolution steps.",
    inputSchema: {
      type: "object" as const,
      properties: {
        includeIdle: { type: "boolean", default: false, description: "Include idle connections" },
        checkDeadlocks: { type: "boolean", default: true, description: "Query for deadlock info" },
        blockingThreshold: {
          type: "number",
          default: 5,
          description: "Minimum seconds of blocking to report",
        },
      },
      required: [],
    },
  };
}

interface BlockingInfo {
  blocked_pid: number;
  blocked_query: string;
  blocked_user: string;
  blocked_duration: string;
  blocking_pid: number;
  blocking_query: string;
  blocking_user: string;
  blocking_duration: string;
  lock_type: string;
  lock_mode: string;
}

interface LockWaitInfo {
  pid: number;
  usename: string;
  datname: string;
  relation: string;
  locktype: string;
  mode: string;
  granted: boolean;
  query: string;
  state: string;
  wait_event_type: string;
  wait_event: string;
  query_start: string;
  state_change: string;
}

interface DeadlockInfo {
  deadlocks: string;
}

export async function handleLockDetector(
  input: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const parsed = LockDetectorInputSchema.parse(input);
  const sections: string[] = [];

  // 1. Find blocking chains
  const blockingQuery = `
    SELECT
      blocked.pid AS blocked_pid,
      blocked.query AS blocked_query,
      blocked.usename AS blocked_user,
      now() - blocked.query_start AS blocked_duration,
      blocking.pid AS blocking_pid,
      blocking.query AS blocking_query,
      blocking.usename AS blocking_user,
      now() - blocking.query_start AS blocking_duration,
      locks.locktype AS lock_type,
      locks.mode AS lock_mode
    FROM pg_catalog.pg_locks locks
    JOIN pg_catalog.pg_stat_activity blocked ON blocked.pid = locks.pid
    JOIN pg_catalog.pg_locks bl ON bl.pid = locks.pid
      AND bl.locktype = locks.locktype
      AND bl.relation = locks.relation
      AND bl.page = locks.page
      AND bl.tuple = locks.tuple
      AND bl.transactionid = locks.transactionid
      AND bl.pid != locks.pid
    JOIN pg_catalog.pg_stat_activity blocking ON blocking.pid = bl.pid
    WHERE NOT locks.granted
      AND (now() - blocked.query_start) > interval '${parsed.blockingThreshold} seconds'
    ORDER BY blocked_duration DESC;
  `;

  // Simpler, more reliable blocking detection
  const simpleBlockingQuery = `
    SELECT
      bl.pid AS blocked_pid,
      a.query AS blocked_query,
      a.usename AS blocked_user,
      now() - a.query_start AS blocked_duration,
      kl.pid AS blocking_pid,
      ka.query AS blocking_query,
      ka.usename AS blocking_user,
      now() - ka.query_start AS blocking_duration,
      bl.locktype AS lock_type,
      bl.mode AS lock_mode
    FROM pg_catalog.pg_locks bl
    JOIN pg_catalog.pg_stat_activity a ON a.pid = bl.pid
    JOIN pg_catalog.pg_locks kl ON kl.transactionid = bl.transactionid AND kl.pid != bl.pid
    JOIN pg_catalog.pg_stat_activity ka ON ka.pid = kl.pid
    WHERE NOT bl.granted
    ORDER BY a.query_start;
  `;

  try {
    const blockingResult = await query(simpleBlockingQuery);
    const blocking = blockingResult.rows as BlockingInfo[];

    if (blocking.length > 0) {
      sections.push("## 🚨 Active Blocking Chains\n");
      sections.push(
        `${blocking.length} query(s) currently blocked. Some may be waiting on locks held by other sessions.\n`
      );

      for (const b of blocking) {
        sections.push(`### Blocked Session (PID: ${b.blocked_pid})`);
        sections.push(`- **User**: ${b.blocked_user}`);
        sections.push(`- **Query**: \`${b.blocked_query?.substring(0, 200)}\``);
        sections.push(`- **Waiting for**: ${b.blocking_duration}`);
        sections.push(`- **Blocked by PID**: ${b.blocking_pid}`);
        sections.push(`  - **User**: ${b.blocking_user}`);
        sections.push(`  - **Query**: \`${b.blocking_query?.substring(0, 200)}\``);
        sections.push(`  - **Running for**: ${b.blocking_duration}`);
        sections.push(`- **Lock type**: ${b.lock_type} (${b.lock_mode})`);
        sections.push("");
      }

      sections.push("### Resolution Steps\n");
      sections.push(
        "1. Review the blocking queries — are they long-running transactions that should be optimized?"
      );
      sections.push("2. Consider `pg_cancel_backend(blocking_pid)` for gentle cancellation");
      sections.push("3. Use `pg_terminate_backend(blocking_pid)` only as a last resort");
      sections.push("4. Long-term: optimize queries, add indexes, reduce transaction scope\n");
    } else {
      sections.push("## ✅ No Active Blocking\n");
      sections.push("No queries are currently blocked by other sessions.\n");
    }
  } catch {
    sections.push("## Blocking Detection\n");
    sections.push("_Could not query lock information (may require superuser access)._");
    sections.push("");
  }

  // 2. Lock wait analysis
  try {
    const lockWaitQuery = `
      SELECT
        l.pid,
        a.usename,
        a.datname,
        c.relname AS relation,
        l.locktype,
        l.mode,
        l.granted,
        a.query,
        a.state,
        a.wait_event_type,
        a.wait_event,
        a.query_start,
        a.state_change
      FROM pg_locks l
      JOIN pg_stat_activity a ON l.pid = a.pid
      LEFT JOIN pg_class c ON l.relation = c.oid
      WHERE NOT l.granted
        ${parsed.includeIdle ? "" : "AND a.state != 'idle'"}
      ORDER BY a.query_start;
    `;

    const lockResult = await query(lockWaitQuery);
    const locks = lockResult.rows as LockWaitInfo[];

    if (locks.length > 0) {
      sections.push("## Lock Wait Details\n");
      for (const l of locks) {
        sections.push(
          `- PID ${l.pid} (${l.usename}): Waiting for \`${l.mode}\` on \`${l.relation ?? l.locktype}\` — State: ${l.state}, Wait: ${l.wait_event_type}/${l.wait_event}`
        );
      }
      sections.push("");
    }
  } catch {
    // Silently skip if not available
  }

  // 3. Deadlock stats (from pg_stat_database)
  if (parsed.checkDeadlocks) {
    try {
      const deadlockQuery = `
        SELECT datname, deadlocks
        FROM pg_stat_database
        WHERE deadlocks > 0 AND datname IS NOT NULL
        ORDER BY deadlocks DESC;
      `;
      const deadlockResult = await query(deadlockQuery);
      const deadlocks = deadlockResult.rows as DeadlockInfo[];

      if (deadlocks.length > 0) {
        sections.push("## Deadlock Statistics\n");
        sections.push("Deadlocks detected since last stats reset:\n");
        for (const d of deadlocks) {
          sections.push(`- **${(d as unknown as { datname: string }).datname}**: ${(d as unknown as { deadlocks: string }).deadlocks} deadlocks`);
        }
        sections.push("");
        sections.push(
          "💡 **Tip**: Deadlocks often occur when transactions acquire locks in inconsistent order. " +
            "Ensure your application always locks tables in the same order."
        );
      } else {
        sections.push("## Deadlock Statistics\n");
        sections.push("_No deadlocks recorded since last statistics reset._");
      }
    } catch {
      // Silently skip
    }
  }

  return {
    content: [{ type: "text", text: sections.join("\n") }],
  };
}
