#!/usr/bin/env node
/**
 * `collector-mcp` — stdio MCP server over the local Collector agent IPC (#556 / #1015).
 *
 * Connects automatically to the running Collector instance with zero flags.
 */

import { runCollectorMcp } from "./run.js";

async function main(): Promise<void> {
  const code = await runCollectorMcp(process.argv.slice(2));
  if (code !== 0) {
    process.exit(code);
  }
}

void main();
