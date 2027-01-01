/**
 * Minimal argv parser for the Collector CLI (#172/#173 / #550 G / #1015).
 */

import {
  ALL_COMMAND_FLAGS,
  getCommandParser,
} from "./parse-args/commands/registry.js";
import { stripKnownOpts } from "./parse-args/helpers.js";
import { CliUsageError, type ParsedCliArgs } from "./parse-args/types.js";

export type { CliCommand, ParsedCliArgs } from "./parse-args/types.js";
export { CliUsageError } from "./parse-args/types.js";

const FORBIDDEN_CONNECTION_FLAGS = new Set([
  "--ipc-path",
  "--base-url",
  "--data-dir",
  "--token",
]);

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  for (const arg of argv) {
    const flag = arg.split("=")[0] ?? arg;
    if (FORBIDDEN_CONNECTION_FLAGS.has(flag)) {
      throw new CliUsageError(
        `Flag ${flag} is no longer supported; collector-cli connects automatically`,
      );
    }
  }

  const positional = stripKnownOpts(argv, ALL_COMMAND_FLAGS);
  const [command, ...rest] = positional;
  if (command === undefined) {
    throw new CliUsageError("Usage: collector-cli <command> …");
  }

  const parse = getCommandParser(command);
  if (parse === undefined) {
    throw new CliUsageError(`Unknown command: ${command}`);
  }

  return { command: parse(argv, rest) };
}
