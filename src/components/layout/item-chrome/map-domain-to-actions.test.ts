import { beforeEach, describe, expect, it } from "vitest";
import {
  clearItemKnownPreview,
  rememberTitles,
} from "../../../lib/item-known-preview";
import {
  domainForRoute,
  mapDomainToActions,
  mapDomainToBreadcrumbs,
} from "./map-domain-to-actions";
import type { ItemChromeDomain } from "./types";

function domain(
  overrides: Partial<ItemChromeDomain> = {},
): ItemChromeDomain {
  return {
    itemId: "inbox/a.md",
    status: "ready",
    item: { id: "inbox/a.md", title: "Title", folder_path: "inbox" },
    formReady: true,
    mode: "view",
    isSaving: false,
    isDeleting: false,
    onView: () => {},
    onForm: () => {},
    onSource: () => {},
    onMove: () => {},
    onRename: () => {},
    onImport: () => {},
    onExportPdf: () => {},
    onLint: () => {},
    onDelete: () => {},
    importAvailable: false,
    onActionsMenuOpenChange: () => {},
    ...overrides,
  };
}

describe("mapDomainToBreadcrumbs", () => {
  beforeEach(() => {
    clearItemKnownPreview();
  });

  it("returns null off item route", () => {
    expect(
      mapDomainToBreadcrumbs({
        domain: null,
        routeItemId: null,
        onCopyRouteId: () => {},
        idCopyFeedback: null,
      }),
    ).toBeNull();
  });

  it("shows folder from route id immediately while title may be pending", () => {
    const onCopy = () => {};
    expect(
      mapDomainToBreadcrumbs({
        domain: null,
        routeItemId: "projects/note.md",
        onCopyRouteId: onCopy,
        idCopyFeedback: null,
      }),
    ).toEqual({
      folderPath: "projects",
      title: null,
      idCopyFeedback: null,
      copyReady: true,
      onCopyId: onCopy,
    });
  });

  it("uses known title before domain is ready", () => {
    rememberTitles([{ id: "projects/note.md", title: "Known" }]);
    const mapped = mapDomainToBreadcrumbs({
      domain: domain({
        itemId: "projects/note.md",
        status: "loading",
        item: null,
        formReady: false,
      }),
      routeItemId: "projects/note.md",
      onCopyRouteId: () => {},
      idCopyFeedback: null,
    });
    expect(mapped?.folderPath).toBe("projects");
    expect(mapped?.title).toBe("Known");
    expect(mapped?.copyReady).toBe(true);
  });

  it("domainForRoute drops stale domain from a previous item id", () => {
    rememberTitles([{ id: "b/note.md", title: "B" }]);
    const stale = domain({
      itemId: "a/note.md",
      item: { id: "a/note.md", title: "A", folder_path: "a" },
    });
    const filtered = domainForRoute(stale, "b/note.md");
    expect(filtered).toBeNull();
    const mapped = mapDomainToBreadcrumbs({
      domain: filtered,
      routeItemId: "b/note.md",
      onCopyRouteId: () => {},
      idCopyFeedback: null,
    });
    expect(mapped?.folderPath).toBe("b");
    expect(mapped?.title).toBe("B");
  });

  it("domainForRoute drops item-null domain bound to another route", () => {
    const stale = domain({
      itemId: "a/note.md",
      status: "error",
      item: null,
      formReady: false,
    });
    expect(domainForRoute(stale, "b/note.md")).toBeNull();
  });

  it("prefers ready domain title", () => {
    rememberTitles([{ id: "inbox/a.md", title: "Stale" }]);
    const mapped = mapDomainToBreadcrumbs({
      domain: domain(),
      routeItemId: "inbox/a.md",
      onCopyRouteId: () => {},
      idCopyFeedback: "copied",
    });
    expect(mapped?.title).toBe("Title");
    expect(mapped?.idCopyFeedback).toBe("copied");
  });
});

describe("mapDomainToActions", () => {
  it("returns null off item route", () => {
    expect(mapDomainToActions({ domain: null, routeItemId: null })).toBeNull();
  });

  it("returns disabled shell when domain is not published yet", () => {
    const actions = mapDomainToActions({
      domain: null,
      routeItemId: "inbox/a.md",
    });
    expect(actions?.ready).toBe(false);
    expect(actions?.mode).toBe("view");
  });

  it("keeps ready false until formReady", () => {
    const actions = mapDomainToActions({
      domain: domain({ formReady: false }),
      routeItemId: "inbox/a.md",
    });
    expect(actions?.ready).toBe(false);
  });

  it("sets ready when status ready and formReady", () => {
    const actions = mapDomainToActions({
      domain: domain({ formReady: true }),
      routeItemId: "inbox/a.md",
    });
    expect(actions?.ready).toBe(true);
  });
});
