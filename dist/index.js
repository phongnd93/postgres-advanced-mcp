import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, } from "@modelcontextprotocol/sdk/types.js";
import { schemaTools } from "./tools/schema.js";
import { queryTools } from "./tools/query.js";
import { migrationTools } from "./tools/migration.js";
const server = new Server({ name: "postgres-advanced", version: "0.1.0" }, { capabilities: { tools: {} } });
const allTools = [...schemaTools, ...queryTools, ...migrationTools];
server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: allTools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
    })),
}));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = allTools.find((t) => t.name === request.params.name);
    if (!tool)
        throw new Error(`Unknown tool: ${request.params.name}`);
    return await tool.handler(request.params.arguments ?? {});
});
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("PostgreSQL Advanced MCP Server running on stdio");
//# sourceMappingURL=index.js.map