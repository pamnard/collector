import { describe, expect, it } from "vitest";
import type { Dispatch, SetStateAction } from "react";
import type { ItemFile } from "@collector/shared";
import type { ItemDetailMode } from "../../components/layout/item-chrome";
import type { ItemFormValues } from "../../types/item";
import {
  applyItemDetailIdentityChange,
  resetItemDetailEditSession,
} from "./reset-item-detail-edit-session";

type EditSessionOutcome = {
  item: ItemFile | null;
  content: string | null;
  formValues: ItemFormValues | null;
  itemTagNames: string[];
  mode: ItemDetailMode;
  sourceText: string | null;
  sourceBaseline: string | null;
};

function captureEditSession(initial: {
  item: ItemFile | null;
  content?: string | null;
  formValues?: ItemFormValues | null;
  itemTagNames?: string[];
  mode: ItemDetailMode;
  sourceText: string | null;
  sourceBaseline: string | null;
}): {
  outcome: EditSessionOutcome;
  setItem: Dispatch<SetStateAction<ItemFile | null>>;
  setContent: Dispatch<SetStateAction<string | null>>;
  setFormValues: Dispatch<SetStateAction<ItemFormValues | null>>;
  setItemTagNames: Dispatch<SetStateAction<string[]>>;
  setMode: Dispatch<SetStateAction<ItemDetailMode>>;
  setSourceText: Dispatch<SetStateAction<string | null>>;
  setSourceBaseline: Dispatch<SetStateAction<string | null>>;
} {
  const outcome: EditSessionOutcome = {
    item: initial.item,
    content: initial.content ?? null,
    formValues: initial.formValues ?? null,
    itemTagNames: initial.itemTagNames ?? [],
    mode: initial.mode,
    sourceText: initial.sourceText,
    sourceBaseline: initial.sourceBaseline,
  };

  return {
    outcome,
    setItem: (value) => {
      outcome.item =
        typeof value === "function" ? value(outcome.item) : value;
    },
    setContent: (value) => {
      outcome.content =
        typeof value === "function" ? value(outcome.content) : value;
    },
    setFormValues: (value) => {
      outcome.formValues =
        typeof value === "function" ? value(outcome.formValues) : value;
    },
    setItemTagNames: (value) => {
      outcome.itemTagNames =
        typeof value === "function" ? value(outcome.itemTagNames) : value;
    },
    setMode: (value) => {
      outcome.mode =
        typeof value === "function" ? value(outcome.mode) : value;
    },
    setSourceText: (value) => {
      outcome.sourceText =
        typeof value === "function" ? value(outcome.sourceText) : value;
    },
    setSourceBaseline: (value) => {
      outcome.sourceBaseline =
        typeof value === "function"
          ? value(outcome.sourceBaseline)
          : value;
    },
  };
}

describe("resetItemDetailEditSession", () => {
  it("after reset: mode is view and both source buffers are null", () => {
    const stub = { id: "kept/item.md" } as ItemFile;
    const { outcome, setMode, setSourceText, setSourceBaseline } =
      captureEditSession({
        item: stub,
        mode: "source",
        sourceText: "draft markdown",
        sourceBaseline: "saved markdown",
      });

    resetItemDetailEditSession({
      setMode,
      setSourceText,
      setSourceBaseline,
    });

    expect(outcome.mode).toBe("view");
    expect(outcome.sourceText).toBe(null);
    expect(outcome.sourceBaseline).toBe(null);
    expect(outcome.item).toBe(stub);
  });
});

describe("applyItemDetailIdentityChange", () => {
  it("when id changes: item/form/tags cleared, mode view, source buffers null", () => {
    const stub = { id: "old/note.md" } as ItemFile;
    const formStub = { title: "Old", tags: ["kept"] } as ItemFormValues;
    const {
      outcome,
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    } = captureEditSession({
      item: stub,
      content: "body",
      formValues: formStub,
      itemTagNames: ["kept"],
      mode: "form",
      sourceText: "unsaved draft",
      sourceBaseline: "previous baseline",
    });

    const changed = applyItemDetailIdentityChange({
      previousId: "old/note.md",
      nextId: "new/note.md",
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    });

    expect(changed).toBe(true);
    expect(outcome).toEqual({
      item: null,
      content: null,
      formValues: null,
      itemTagNames: [],
      mode: "view",
      sourceText: null,
      sourceBaseline: null,
    });
  });

  it("when id is unchanged: edit session state stays put", () => {
    const stub = { id: "same/note.md" } as ItemFile;
    const formStub = { title: "Same", tags: ["a"] } as ItemFormValues;
    const {
      outcome,
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    } = captureEditSession({
      item: stub,
      content: "body",
      formValues: formStub,
      itemTagNames: ["a"],
      mode: "source",
      sourceText: "kept draft",
      sourceBaseline: "kept baseline",
    });

    const changed = applyItemDetailIdentityChange({
      previousId: "same/note.md",
      nextId: "same/note.md",
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    });

    expect(changed).toBe(false);
    expect(outcome).toEqual({
      item: stub,
      content: "body",
      formValues: formStub,
      itemTagNames: ["a"],
      mode: "source",
      sourceText: "kept draft",
      sourceBaseline: "kept baseline",
    });
  });

  it("on first load: seeds known item when present and resets edit session", async () => {
    const { rememberItems, clearItemKnownPreview } = await import(
      "../../lib/item-known-preview"
    );
    clearItemKnownPreview();
    const seeded = {
      id: "first/note.md",
      title: "Seeded",
    } as ItemFile;
    rememberItems([seeded]);

    const {
      outcome,
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    } = captureEditSession({
      item: { id: "stale" } as ItemFile,
      content: "stale",
      formValues: { title: "stale", tags: ["x"] } as ItemFormValues,
      itemTagNames: ["x"],
      mode: "form",
      sourceText: "leftover",
      sourceBaseline: "leftover baseline",
    });

    const changed = applyItemDetailIdentityChange({
      previousId: undefined,
      nextId: "first/note.md",
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    });

    expect(changed).toBe(true);
    expect(outcome.item).toEqual(seeded);
    expect(outcome).toMatchObject({
      content: null,
      formValues: null,
      itemTagNames: [],
      mode: "view",
      sourceText: null,
      sourceBaseline: null,
    });
    clearItemKnownPreview();
  });

  it("on first load without known preview: item null and edit session reset", () => {
    const {
      outcome,
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    } = captureEditSession({
      item: { id: "stale" } as ItemFile,
      content: "stale",
      formValues: { title: "stale", tags: ["x"] } as ItemFormValues,
      itemTagNames: ["x"],
      mode: "form",
      sourceText: "leftover",
      sourceBaseline: "leftover baseline",
    });

    const changed = applyItemDetailIdentityChange({
      previousId: undefined,
      nextId: "cold/note.md",
      setItem,
      setContent,
      setFormValues,
      setItemTagNames,
      setMode,
      setSourceText,
      setSourceBaseline,
    });

    expect(changed).toBe(true);
    expect(outcome).toEqual({
      item: null,
      content: null,
      formValues: null,
      itemTagNames: [],
      mode: "view",
      sourceText: null,
      sourceBaseline: null,
    });
  });
});
