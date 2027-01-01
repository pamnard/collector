import { describe, expect, it } from "vitest";
import { CliUsageError, parseCliArgs } from "./parse-args.js";

describe("parseCliArgs (#172/#173 / #550 G / #1015)", () => {
  it("parses health with zero connection flags", () => {
    expect(parseCliArgs(["health"])).toEqual({
      command: { name: "health" },
    });
  });

  it("parses search", () => {
    expect(parseCliArgs(["search", "hello", "world"])).toEqual({
      command: { name: "search", query: "hello world" },
    });
  });

  it("parses get-item", () => {
    expect(parseCliArgs(["get-item", "abc"])).toEqual({
      command: { name: "get-item", itemId: "abc" },
    });
  });

  it("parses create-item / update-item / delete-item", () => {
    expect(
      parseCliArgs([
        "create-item",
        "--title",
        "Hello",
        "--type",
        "note",
        "--content",
        "body",
      ]),
    ).toEqual({
      command: {
        name: "create-item",
        title: "Hello",
        content_type: "note",
        content: "body",
      },
    });

    expect(
      parseCliArgs([
        "update-item",
        "id1",
        "--title",
        "Next",
        "--type",
        "article",
        "--tags",
        "tag-a,tag-b",
      ]),
    ).toEqual({
      command: {
        name: "update-item",
        itemId: "id1",
        title: "Next",
        content_type: "article",
        tags: ["tag-a", "tag-b"],
      },
    });

    expect(parseCliArgs(["delete-item", "id1"])).toEqual({
      command: { name: "delete-item", itemId: "id1" },
    });
  });

  it("parses get/update item source (#351)", () => {
    expect(parseCliArgs(["get-item-source", "id1"])).toEqual({
      command: { name: "get-item-source", itemId: "id1" },
    });
    expect(
      parseCliArgs(["update-item-source", "id1", "--content", "---\ntitle: A\n---\n"]),
    ).toEqual({
      command: {
        name: "update-item-source",
        itemId: "id1",
        rawMarkdown: "---\ntitle: A\n---\n",
      },
    });
  });

  it("parses folder writes", () => {
    expect(parseCliArgs(["create-folder", "Work/Notes"])).toEqual({
      command: { name: "create-folder", folderPath: "Work/Notes" },
    });
    expect(parseCliArgs(["list-folders"])).toEqual({
      command: { name: "list-folders" },
    });
    expect(parseCliArgs(["list-folder-items", "Work"])).toEqual({
      command: { name: "list-folder-items", folderPath: "Work" },
    });
    expect(parseCliArgs(["rename-folder", "Old", "New"])).toEqual({
      command: { name: "rename-folder", oldPath: "Old", newPath: "New" },
    });
    expect(parseCliArgs(["move-folder", "Old", "New"])).toEqual({
      command: { name: "move-folder", oldPath: "Old", newPath: "New" },
    });
    expect(parseCliArgs(["delete-folder", "Old"])).toEqual({
      command: { name: "delete-folder", folderPath: "Old" },
    });
    expect(parseCliArgs(["move-item", "id1", "--folder", "Work"])).toEqual({
      command: { name: "move-item", itemId: "id1", folderPath: "Work" },
    });
  });

  it("parses media CRUD commands (#353)", () => {
    expect(parseCliArgs(["list-item-media", "id1"])).toEqual({
      command: { name: "list-item-media", itemId: "id1" },
    });
    expect(
      parseCliArgs(["attach-media", "id1", "--file", "/tmp/a.png", "--filename", "b.png"]),
    ).toEqual({
      command: {
        name: "attach-media",
        itemId: "id1",
        filePath: "/tmp/a.png",
        filename: "b.png",
      },
    });
    expect(
      parseCliArgs(["replace-media", "id1", "m1", "--file", "/tmp/c.png"]),
    ).toEqual({
      command: {
        name: "replace-media",
        itemId: "id1",
        mediaId: "m1",
        filePath: "/tmp/c.png",
      },
    });
    expect(parseCliArgs(["delete-media", "id1", "m1"])).toEqual({
      command: { name: "delete-media", itemId: "id1", mediaId: "m1" },
    });
    expect(parseCliArgs(["set-item-cover", "id1", "m1"])).toEqual({
      command: { name: "set-item-cover", itemId: "id1", mediaId: "m1" },
    });
  });

  it("rejects legacy connection flags (--base-url, --data-dir, --token, --ipc-path)", () => {
    expect(() => parseCliArgs(["--base-url", "http://127.0.0.1:9", "health"])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs(["--data-dir", "/data", "health"])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs(["--token", "secret", "health"])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs(["--ipc-path", "/tmp/x.sock", "health"])).toThrow(
      CliUsageError,
    );
  });

  it("rejects missing command, unknown command, and invalid update-item", () => {
    expect(() => parseCliArgs([])).toThrow(/Usage: collector-cli/);
    expect(() => parseCliArgs(["no-such-command"])).toThrow(
      /Unknown command: no-such-command/,
    );
    expect(() => parseCliArgs(["create-tag", "x"])).toThrow(
      /Unknown command: create-tag/,
    );
    expect(() => parseCliArgs(["update-item", "id1"])).toThrow(
      /at least one field flag/,
    );
  });

  it("parses import-folder with --wait before value flags (#747)", () => {
    expect(
      parseCliArgs(["import-folder", "--wait", "--path", "/tmp/drop", "--folder", "Inbox"]),
    ).toEqual({
      command: {
        name: "import-folder",
        sourceDirAbs: "/tmp/drop",
        folder_path: "Inbox",
        wait: true,
      },
    });
  });

  it("parses wanted-link-targets, wanted-link-target-sources, and broken-outgoing-link-sources", () => {
    expect(parseCliArgs(["wanted-link-targets"])).toEqual({
      command: {
        name: "wanted-link-targets",
        limit: 60,
        offset: 0,
        sort: { key: "source_count", dir: "desc" },
      },
    });
    expect(
      parseCliArgs(["wanted-link-target-sources", "--target", "foo", "--status", "unresolved"]),
    ).toEqual({
      command: {
        name: "wanted-link-target-sources",
        rawTarget: "foo",
        resolveStatus: "unresolved",
      },
    });
    expect(parseCliArgs(["broken-outgoing-link-sources"])).toEqual({
      command: {
        name: "broken-outgoing-link-sources",
        limit: 60,
        offset: 0,
        sort: { key: "broken_count", dir: "desc" },
      },
    });
  });
});
