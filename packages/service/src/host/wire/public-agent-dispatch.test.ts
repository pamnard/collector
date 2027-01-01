import { describe, expect, it, vi } from "vitest";
import type { ServiceDomainRuntime } from "../domain-runtime.js";
import {
  createPublicAgentWireRequestHandler,
  isPublicAgentWireMethod,
  PUBLIC_AGENT_WIRE_METHODS,
  sanitizePublicAgentMessage,
} from "./public-agent-dispatch.js";

function makeStubRuntime(): ServiceDomainRuntime {
  return {
    ensureInitialized: vi.fn(async () => {}),
    mediaCover: {
      listItemMedia: vi.fn(async () => [
        {
          id: "m1",
          item_id: "notes/a.md",
          filename: "pic.png",
          media_type: "image",
          created_at: "2026-01-01T00:00:00.000Z",
          absolute_path: "/home/user/.local/share/collector/vaults/default/media/pic.png",
        },
      ]),
      attachMediaFiles: vi.fn(async () => [
        {
          id: "m2",
          item_id: "notes/a.md",
          filename: "doc.pdf",
          media_type: "file",
          created_at: "2026-01-01T00:00:00.000Z",
          absolute_path: "/home/user/.local/share/collector/vaults/default/media/doc.pdf",
        },
      ]),
      replaceItemMedia: vi.fn(async () => ({
        id: "m1",
        item_id: "notes/a.md",
        filename: "pic2.png",
        media_type: "image",
        created_at: "2026-01-01T00:00:00.000Z",
        absolute_path: "/home/user/.local/share/collector/vaults/default/media/pic2.png",
      })),
    },
    itemsSearch: {
      getItemById: vi.fn(async () => {
        throw new Error(
          "ENOENT: /home/user/.local/share/collector/vaults/default/missing.md at http://127.0.0.1:43210",
        );
      }),
    },
  } as unknown as ServiceDomainRuntime;
}

describe("public-agent-dispatch", () => {
  it("excludes all internal UI-only methods from the public allowlist", () => {
    const forbidden = [
      "getDataDirectory",
      "listVaults",
      "switchVault",
      "createVault",
      "getAppSettings",
      "updateAppSettings",
      "getCredentialAvailability",
      "setCredential",
      "listSyncPlugins",
      "configureTelegramSync",
      "syncNow",
      "exportItemPdf",
      "startVaultFilesystemWatcher",
      "loadDashboardItems",
      "ensureDashboardSnapshot",
    ];
    for (const method of forbidden) {
      expect(isPublicAgentWireMethod(method)).toBe(false);
    }
    expect(PUBLIC_AGENT_WIRE_METHODS.length).toBeGreaterThan(20);
  });

  it("returns undefined for non-allowlisted methods", async () => {
    const dispatch = createPublicAgentWireRequestHandler(makeStubRuntime());
    await expect(dispatch("getDataDirectory", {})).resolves.toBeUndefined();
    await expect(dispatch("getAppSettings", {})).resolves.toBeUndefined();
    await expect(dispatch("listVaults", {})).resolves.toBeUndefined();
  });

  it("strips absolute_path from media results", async () => {
    const dispatch = createPublicAgentWireRequestHandler(makeStubRuntime());

    const listed = (await dispatch("listItemMedia", {
      itemId: "notes/a.md",
    })) as Array<Record<string, unknown>>;
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty("absolute_path");
    expect(listed[0]).toMatchObject({ id: "m1", filename: "pic.png" });

    const attached = (await dispatch("attachMediaFiles", {
      itemId: "notes/a.md",
      files: [{ name: "doc.pdf", dataBase64: "AQID" }],
    })) as Array<Record<string, unknown>>;
    expect(attached[0]).not.toHaveProperty("absolute_path");

    const replaced = (await dispatch("replaceItemMedia", {
      itemId: "notes/a.md",
      mediaId: "m1",
      file: { name: "pic2.png", dataBase64: "AQID" },
    })) as Record<string, unknown>;
    expect(replaced).not.toHaveProperty("absolute_path");
  });

  it("sanitizes internal paths and loopback URLs from errors", async () => {
    const internalPath = "/home/user/.local/share/collector";
    const dispatch = createPublicAgentWireRequestHandler(makeStubRuntime(), {
      internalPaths: [internalPath],
    });
    await expect(dispatch("getItemById", { itemId: "missing.md" })).rejects.toThrow(
      /\[internal\].*\[internal\]/,
    );
    expect(
      sanitizePublicAgentMessage(
        "failed at /home/user/.local/share/collector/db and http://127.0.0.1:9999",
        [internalPath],
      ),
    ).toBe("failed at [internal]/db and [internal]");
  });
});
