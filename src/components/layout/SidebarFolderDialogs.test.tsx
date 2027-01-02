import { cleanup, render, screen } from "@testing-library/react";
import { translate } from "@collector/shared";
import { afterEach, expect, it } from "vitest";
import { I18nProvider } from "../../i18n";
import { setActiveLocale } from "../../i18n/active-locale";
import {
  SidebarFolderDialogs,
  type SidebarFolderDialogsProps,
} from "./SidebarFolderDialogs";

afterEach(() => {
  cleanup();
  setActiveLocale("en");
});

const noop = () => {};

function renderRu(props: Partial<SidebarFolderDialogsProps>) {
  render(
    <I18nProvider locale="ru">
      <SidebarFolderDialogs
        activeFilter="all"
        tree={[]}
        createFolderOpen={false}
        leafBusy={false}
        leafDialog={null}
        moveSourcePath={null}
        deleteSourcePath={null}
        isDeletingFolder={false}
        onCreateFolderOpenChange={noop}
        onLeafDialogOpenChange={noop}
        onMoveSourcePathChange={noop}
        onDeleteSourcePathChange={noop}
        onConfirmCreateChild={noop}
        onConfirmRename={noop}
        onConfirmMove={noop}
        onConfirmDelete={noop}
        {...props}
      />
    </I18nProvider>,
  );
}

it("shows the rename dialog in the active locale", () => {
  renderRu({ leafDialog: { kind: "rename", path: "notes" } });
  expect(screen.getByText(translate("ru", "folder.dialogs.renameTitle"))).toBeTruthy();
});

it("shows the delete dialog in the active locale", () => {
  renderRu({ deleteSourcePath: "notes" });
  expect(
    screen.getByText(
      translate("ru", "folder.dialogs.deleteDescription", { path: "notes" }),
    ),
  ).toBeTruthy();
});
