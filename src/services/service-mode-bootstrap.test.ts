import { beforeEach, describe, expect, it, vi } from "vitest";

const setCollectorService = vi.fn();
vi.mock("./collector-client", () => ({
  setCollectorService: (...args: unknown[]) => setCollectorService(...args),
}));

const createHttpUiCutover = vi.fn(async () => ({
  service: { kind: "http-service" },
  session: { kind: "http-session" },
  transport: { kind: "http-transport" },
}));
vi.mock("./http-adapter", () => ({
  createHttpUiCutover: (...args: unknown[]) => createHttpUiCutover(...args),
}));

const setHostMediaCredentials = vi.fn();
vi.mock("../utils/asset-src", () => ({
  setHostMediaCredentials: (...args: unknown[]) =>
    setHostMediaCredentials(...args),
}));

const isTauri = vi.fn(() => false);
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => isTauri(),
  invoke: (...args: unknown[]) => invoke(...args),
}));

import { bootstrapServiceModeCutover } from "./service-mode-bootstrap";

describe("bootstrapServiceModeCutover (Tauri-only)", () => {
  beforeEach(() => {
    setCollectorService.mockReset();
    createHttpUiCutover.mockClear();
    setHostMediaCredentials.mockClear();
    isTauri.mockReset();
    invoke.mockReset();
    isTauri.mockReturnValue(false);
  });

  it("fails outside Tauri", async () => {
    await expect(bootstrapServiceModeCutover()).rejects.toThrow(/desktop shell/);
    expect(setCollectorService).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("uses perf-smoke host injection without Tauri", async () => {
    vi.stubGlobal("window", {
      __COLLECTOR_PERF_SMOKE_HOST__: {
        baseUrl: "http://127.0.0.1:4455",
        token: "perf-token",
      },
    });
    try {
      await bootstrapServiceModeCutover();
      expect(invoke).not.toHaveBeenCalled();
      expect(createHttpUiCutover).toHaveBeenCalledWith(
        "http://127.0.0.1:4455",
        "perf-token",
      );
      expect(setCollectorService).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("installs HTTP host from get_host_connection", async () => {
    isTauri.mockReturnValue(true);
    invoke.mockResolvedValue({
      baseUrl: "http://127.0.0.1:4455",
      token: "boot-token",
      wsEventsUrl: "ws://127.0.0.1:4455/api/events",
      dataDir: "/tmp/data",
      configDir: "/tmp/config",
    });
    await expect(bootstrapServiceModeCutover()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledWith("get_host_connection");
    expect(createHttpUiCutover).toHaveBeenCalledWith(
      "http://127.0.0.1:4455",
      "boot-token",
    );
    expect(setHostMediaCredentials).toHaveBeenCalledWith(
      "http://127.0.0.1:4455",
      "boot-token",
    );
    expect(setCollectorService).toHaveBeenCalled();
  });

  it("fails when get_host_connection omits credentials", async () => {
    isTauri.mockReturnValue(true);
    invoke.mockResolvedValue({
      baseUrl: "",
      token: "",
      wsEventsUrl: "",
      dataDir: "",
      configDir: "",
    });
    await expect(bootstrapServiceModeCutover()).rejects.toThrow(
      /empty baseUrl\/token/,
    );
    expect(setCollectorService).not.toHaveBeenCalled();
  });
});
