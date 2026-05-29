function buildDSN(args) {
    const host = args.host || "localhost";
    const port = args.port || 5432;
    const db = args.database || "postgres";
    const user = args.user || process.env.PGUSER || "postgres";
    const pass = args.password || process.env.PGPASSWORD || "";
    return `postgresql://${user}:***@${host}:${port}/${db}`;
}
export const schemaTools = [
    {
        name: "pg_list_tables",
        description: "List all tables in the database with their schema, type, and row estimates",
        inputSchema: {
            type: "object",
            properties: {
                connection_string: { type: "string", description: "PostgreSQL connection string" },
                host: { type: "string", description: "Database host" },
                port: { type: "number", description: "Database port" },
                database: { type: "string", description: "Database name" },
                user: { type: "string", description: "Database user" },
                password: { type: "string", description: "Database password" },
                schema: { type: "string", description: "Filter by schema (default: public)" },
            },
        },
        handler: async (args) => {
            const connStr = args.connection_string || process.env.PG_CONNECTION_STRING || process.env.DATABASE_URL;
            if (!connStr) {
                return { content: [{ type: "text", text: "Error: No connection string. Set PG_CONNECTION_STRING or pass connection_string." }] };
            }
            return {
                content: [{ type: "text", text: `Connection: ${connStr.replace(/\/\/.*@/, "//***@")}\nSchema: ${args.schema || "public"}` }],
            };
        },
    },
    {
        name: "pg_describe_table",
        description: "Get detailed schema info for a table — columns, types, constraints, indexes",
        inputSchema: {
            type: "object",
            properties: {
                table_name: { type: "string", description: "Table to describe" },
                schema: { type: "string", description: "Schema name (default: public)" },
                connection_string: { type: "string", description: "PG connection string" },
            },
            required: ["table_name"],
        },
        handler: async (args) => ({
            content: [{ type: "text", text: `Schema for '${args.table_name}' — requires live PG connection` }],
        }),
    },
    {
        name: "pg_list_indexes",
        description: "List all indexes for a table with size, usage stats, duplication detection",
        inputSchema: {
            type: "object",
            properties: {
                table_name: { type: "string", description: "Table name" },
                connection_string: { type: "string", description: "PG connection string" },
            },
            required: ["table_name"],
        },
        handler: async (args) => ({
            content: [{ type: "text", text: `Index analysis for '${args.table_name}' — requires live PG` }],
        }),
    },
];
//# sourceMappingURL=schema.js.map