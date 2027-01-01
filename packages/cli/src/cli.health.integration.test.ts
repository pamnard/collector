import { describe, expect, it } from "vitest";
import { cliArgs, useTempDataDirs } from "./cli-integration-test-harness.js";
import { runCollectorCli } from "./run.js";

describe("collector CLI health (#172 / #550 G / #922 / #1015)", () => {
  const { startHost } = useTempDataDirs();

  it("health succeeds against a live host with zero flags; fails clearly without paths when absent", async () => {
    const { host, dataDir } = await startHost("collector-cli-");
    const lines: string[] = [];
    const code = await runCollectorCli(cliArgs(host, dataDir, "health"), {
      stdout: (line) => lines.push(line),
      stderr: (line) => lines.push(`ERR:${line}`),
    });
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/"ok"\s*:\s*true/);
    await host.close();

    const err: string[] = [];
    const missing = await runCollectorCli(["health"], {
      stdout: () => {},
      stderr: (line) => err.push(line),
    });
    expect(missing).toBe(1);
    expect(err.join("\n")).toBe("Collector is not running");
  });
});
