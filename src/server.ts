#!/usr/bin/env node
/** MCP server (stdio). Write tools only with MY_EPITECH_WRITES=1, dry run by default. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { open, settings } from "./config.ts";
import { TOOLS } from "./tools.ts";

const VERSION = "0.1.0";

export function buildServer() {
  const { ep } = open();
  const server = new McpServer({ name: "my-epitech", version: VERSION });
  let writes = 0;

  const reply = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 1) }] });
  const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: (e as Error).message ?? String(e) }] });

  for (const t of TOOLS) {
    if (t.kind === "read") {
      server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.input(z), annotations: { readOnlyHint: true, openWorldHint: true } }, async (input: Record<string, unknown>) => {
        try {
          return reply(await t.run(ep, input));
        } catch (e) {
          return fail(e);
        }
      });
      continue;
    }
    if (!settings.writes) continue;
    const shape = { ...t.input(z), dry_run: z.boolean().optional().describe("Default true: only check, write nothing. Set false to really do it, once the user agreed.") };
    server.registerTool(
      t.name,
      { title: t.title, description: `${t.description} Dry run by default.`, inputSchema: shape, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true } },
      async (input: Record<string, unknown>) => {
        try {
          if (input.dry_run !== false) return reply({ dry_run: true, ...((await t.check(ep, input)) as object) });
          if (writes >= settings.maxWrites) return reply({ ok: false, error: "write budget of this server process exhausted" });
          const res = (await t.apply(ep, input)) as { ok?: boolean };
          if (res.ok) writes++;
          return reply(res);
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
  return server;
}

if (import.meta.main) {
  await buildServer().connect(new StdioServerTransport());
}
