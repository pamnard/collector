import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { translate } from "@collector/shared";
import { expect, it, vi } from "vitest";
import type { AlertsApi } from "../components/alerts/alert-store";
import { I18nProvider } from "../i18n";
import { setActiveLocale } from "../i18n/active-locale";
import { useItemImportFlow } from "./useItemImportFlow";

vi.mock("../services/collector-client", () => ({
  getCollectorService: () => ({
    extract: { discoverExtractCandidates: async () => [] },
  }),
}));

it("reports nothing to import in the active locale", async () => {
  const upsert = vi.fn();
  const { result } = renderHook(
    () =>
      useItemImportFlow({
        itemId: "item-1",
        alerts: { upsert } as unknown as AlertsApi,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <I18nProvider locale="ru">{children}</I18nProvider>
      ),
    },
  );
  await act(() => result.current.handleImport());
  setActiveLocale("en");
  expect(upsert.mock.calls[0]?.[1].message).toBe(
    translate("ru", "item.actions.nothingToImport"),
  );
});
