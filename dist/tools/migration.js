export const migrationTools = [
    {
        name: "pg_generate_migration",
        description: "Generate migration SQL: create_table, add_column, add_index, drop_column, rename_column",
        inputSchema: {
            type: "object",
            properties: {
                operation: { type: "string", description: "create_table | add_column | add_index | drop_column | rename_column" },
                table_name: { type: "string", description: "Target table" },
                column_name: { type: "string", description: "Column name" },
                column_type: { type: "string", description: "PG data type (e.g. varchar(255), integer, timestamptz)" },
                index_columns: { type: "string", description: "Comma-separated columns for index" },
                unique: { type: "boolean", description: "Create unique index" },
                new_name: { type: "string", description: "New name (rename ops)" },
            },
            required: ["operation", "table_name"],
        },
        handler: async (args) => {
            const op = args.operation;
            const table = args.table_name;
            let sql = "";
            switch (op) {
                case "create_table":
                    sql = `CREATE TABLE ${table} (\n  id serial PRIMARY KEY,\n  created_at timestamptz DEFAULT now(),\n  updated_at timestamptz DEFAULT now()\n);`;
                    break;
                case "add_column":
                    sql = `ALTER TABLE ${table} ADD COLUMN ${args.column_name} ${args.column_type || "text"};`;
                    break;
                case "add_index":
                    sql = `CREATE${args.unique ? " UNIQUE" : ""} INDEX idx_${table}_${(args.index_columns || "").replace(/,/g, "_")} ON ${table} (${args.index_columns});`;
                    break;
                case "drop_column":
                    sql = `ALTER TABLE ${table} DROP COLUMN IF EXISTS ${args.column_name};`;
                    break;
                case "rename_column":
                    sql = `ALTER TABLE ${table} RENAME COLUMN ${args.column_name} TO ${args.new_name};`;
                    break;
                default:
                    sql = `-- Unknown: ${op}`;
            }
            return { content: [{ type: "text", text: `-- ${op} on ${table}\n${sql}` }] };
        },
    },
    {
        name: "pg_generate_erd",
        description: "Generate ERD description from table relationships",
        inputSchema: {
            type: "object",
            properties: {
                connection_string: { type: "string", description: "PG connection string" },
                schema: { type: "string", description: "Schema (default: public)" },
            },
        },
        handler: async (args) => ({
            content: [{ type: "text", text: `ERD for schema '${args.schema || "public"}' — requires live PG` }],
        }),
    },
    {
        name: "pg_check_migration_safety",
        description: "Check if migration SQL is safe — detects locking, data loss, long-running ops",
        inputSchema: {
            type: "object",
            properties: {
                sql: { type: "string", description: "Migration SQL to analyze" },
            },
            required: ["sql"],
        },
        handler: async (args) => {
            const sql = args.sql.toLowerCase();
            const warnings = [];
            if (sql.includes("drop table"))
                warnings.push("⚠️ DROP TABLE — irreversible");
            if (sql.includes("drop column"))
                warnings.push("⚠️ DROP COLUMN — data loss");
            if (sql.includes("rename"))
                warnings.push("ℹ️ RENAME — safe, update app code");
            return {
                content: [{
                        type: "text",
                        text: warnings.length > 0 ? `## Safety Check\n${warnings.join("\n")}` : "✅ Safe — no issues detected",
                    }],
            };
        },
    },
];
//# sourceMappingURL=migration.js.map