#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { getExplainToolDefinition, handleExplain } from "./tools/explain.js";
import { getIndexAdvisorToolDefinition, handleIndexAdvisor } from "./tools/indexes.js";
import { getSchemaDiffToolDefinition, handleSchemaDiff } from "./tools/schema.js";
import { getLockDetectorToolDefinition, handleLockDetector } from "./tools/locks.js";
import { getBloatToolDefinition, handleBloat } from "./tools/bloat.js";
import { closePool } from "./utils/connection.js";

const server = new Server(
  {
    name: "postgres-advanced-mcp",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Register all tools
const tools = [
  getExplainToolDefinition(),
  getIndexAdvisorToolDefinition(),
  getSchemaDiffToolDefinition(),
  getLockDetectorToolDefinition(),
  getBloatToolDefinition(),
];

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "pg_explain_analyze":
        return await handleExplain(args);
      case "pg_index_advisor":
        return await handleIndexAdvisor(args);
      case "pg_schema_diff":
        return await handleSchemaDiff(args);
      case "pg_deadlock_detector":
        return await handleLockDetector(args);
      case "pg_table_bloat":
        return await handleBloat(args);
      default:
        return {
          content: [
            {
              type: "text",
              text: `Unknown tool: ${name}`,
            },
          ],
          isError: true,
        };
    }
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: "text",
          text: `Error executing ${name}: ${errorMessage}`,
        },
      ],
      isError: true,
    };
  }
});

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("PostgreSQL Advanced MCP server running on stdio");
}

// Graceful shutdown
process.on("SIGINT", async () => {
  await closePool();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  await closePool();
  process.exit(0);
});

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
