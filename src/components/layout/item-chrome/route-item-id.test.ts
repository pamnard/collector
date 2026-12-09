import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { routeItemIdFromPathname } from "./route-item-id.ts";

describe("routeItemIdFromPathname", () => {
  it("extracts id under /item/", () => {
    assert.equal(routeItemIdFromPathname("/item/Inbox/a.md"), "Inbox/a.md");
  });

  it("decodes URI components", () => {
    assert.equal(
      routeItemIdFromPathname("/item/Inbox/%D0%B0.md"),
      "Inbox/а.md",
    );
  });

  it("returns null off item routes", () => {
    assert.equal(routeItemIdFromPathname("/"), null);
    assert.equal(routeItemIdFromPathname("/item/"), null);
    assert.equal(routeItemIdFromPathname("/settings"), null);
  });

  it("does not throw on broken percent-encoding", () => {
    assert.equal(
      routeItemIdFromPathname("/item/Inbox/%E0%A4%A"),
      "Inbox/%E0%A4%A",
    );
  });
});
