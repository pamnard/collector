import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AlertBusProvider } from "../alerts/AlertBusProvider";
import { ExternalAnchor } from "./ExternalAnchor";

const openUrl = vi.fn(async (_url: string) => undefined);
const writeText = vi.fn(async (_text: string) => undefined);

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (url: string) => openUrl(url),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: (text: string) => writeText(text),
}));

describe("ExternalAnchor", () => {
  beforeEach(() => {
    openUrl.mockClear();
    writeText.mockClear();
  });

  it("opens on left click and middle click", () => {
    render(
      <AlertBusProvider>
        <ExternalAnchor href="https://example.com/x">link</ExternalAnchor>
      </AlertBusProvider>,
    );
    const link = screen.getByRole("link", { name: "link" });
    fireEvent.click(link);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/x");

    openUrl.mockClear();
    fireEvent(
      link,
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    expect(openUrl).toHaveBeenCalledWith("https://example.com/x");
  });
});
