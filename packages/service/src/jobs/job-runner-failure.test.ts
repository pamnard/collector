import { describe, expect, it } from "vitest";
import { permanentFailureSummary } from "@collector/shared";

describe("permanentFailureSummary", () => {
  it("names failed remote image localize for itemDerivedRefresh", () => {
    expect(
      permanentFailureSummary(
        "itemDerivedRefresh",
        "localizeRemoteDisplayAssets: failed to download markdown image from https://cdn.example/x.png: 404",
      ),
    ).toBe("Failed to download image in note");
    expect(
      permanentFailureSummary(
        "itemDerivedRefresh",
        "ENAMETOOLONG: name too long, open '/vault/media/…'",
      ),
    ).toBe("Failed to download image in note");
    expect(
      permanentFailureSummary(
        "itemDerivedRefresh",
        "ENAMETOOLONG: name too long",
        "ru",
      ),
    ).toBe("Не удалось скачать картинку в заметке");
  });

  it("uses a human summary for other itemDerivedRefresh failures", () => {
    expect(
      permanentFailureSummary("itemDerivedRefresh", "index sync failed"),
    ).toBe("Failed to update note assets");
  });

  it("names itemExtractAuto without the raw job-type id", () => {
    expect(permanentFailureSummary("itemExtractAuto", "extract failed")).toBe(
      "Failed to import from link in note",
    );
  });

  it("keeps the generic template for unknown job types", () => {
    expect(permanentFailureSummary("__test_noop", "boom")).toBe(
      "Job “__test_noop” failed",
    );
  });
});
