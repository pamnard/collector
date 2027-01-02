import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  defaultCreateFolderParentPath,
  folderDeleteDialogCopy,
  folderLeafNameDialogCopy,
} from "./sidebar-folder-dialog-copy.ts";

describe("folderLeafNameDialogCopy", () => {
  it("builds rename copy from leaf name", () => {
    assert.deepEqual(
      folderLeafNameDialogCopy({ kind: "rename", path: "projects/notes" }, "en"),
      {
        title: "Rename folder",
        description: "New name for “notes”.",
        confirmLabel: "Save",
        initialValue: "notes",
        placeholder: undefined,
      },
    );
  });

  it("builds create-child copy from parent path", () => {
    assert.deepEqual(
      folderLeafNameDialogCopy({ kind: "create", path: "projects" }, "en"),
      {
        title: "New folder",
        description: "Child folder inside “projects”.",
        confirmLabel: "Create",
        initialValue: "",
        placeholder: "Folder name",
      },
    );
  });
});

describe("folderDeleteDialogCopy", () => {
  it("uses leaf as title and full path in description", () => {
    assert.deepEqual(folderDeleteDialogCopy("a/b/c", "en"), {
      title: "c",
      description:
        "Folder “a/b/c” and all nested folders and items will be permanently deleted.",
    });
  });
});

describe("defaultCreateFolderParentPath", () => {
  it("uses active folder path when filter is folder", () => {
    assert.equal(
      defaultCreateFolderParentPath({ type: "folder", folderPath: "inbox" }, "en"),
      "inbox",
    );
  });

  it("uses empty parent when filter is not a folder", () => {
    assert.equal(defaultCreateFolderParentPath("all"), "");
    assert.equal(
      defaultCreateFolderParentPath({ type: "tag", tagId: "t1" }, "en"),
      "",
    );
  });
});
