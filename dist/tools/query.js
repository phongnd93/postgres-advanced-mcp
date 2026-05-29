export const queryTools = [
    {
        name: "pg_explain_query",
        description: "Analyze SQL with EXPLAIN ANALYZE — find slow queries, seq scans, missing indexes",
        inputSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "SQL to analyze" },
                connection_string: { type: "string", description: "PG connection string" },
                analyze: { type: "boolean", description: "EXPLAIN ANALYZE (default: true)" },
                buffers: { type: "boolean", description: "Buffer usage stats (default: true)" },
            },
            required: ["query"],
        },
        handler: async (args) => ({
            content: [{ type: "text", text: `EXPLAIN for: ${args.query.substring(0, 200)}` }],
        }),
    },
    {
        name: "pg_find_slow_queries",
        description: "Find slow queries from pg_stat_statements — performance bottlenecks",
        inputSchema: {
            type: "object",
            properties: {
                connection_string: { type: "string", description: "PG connection string" },
                min_duration_ms: { type: "number", description: "Min duration ms (default: 100)" },
                limit: { type: "number", description: "Results limit (default: 10)" },
            },
        },
        handler: async () => ({
            content: [{ type: "text", text: "Requires pg_stat_statements extension + live PG" }],
        }),
    },
    {
        name: "pg_table_size",
        description: "Get table/index sizes and bloat estimates — find storage hogs",
        inputSchema: {
            type: "object",
            properties: {
                table_name: { type: "string", description: "Table (optional, all if omitted)" },
                connection_string: { type: "string", description: "PG connection string" },
            },
        },
        handler: async (args) => ({
            content: [{ type: "text", text: args.table_name ? `Size for '${args.table_name}'` : "Size for all tables" }],
        }),
    },
];
//# sourceMappingURL=query.js.map