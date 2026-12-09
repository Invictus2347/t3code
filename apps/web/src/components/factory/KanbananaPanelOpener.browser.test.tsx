import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";

import { render } from "../../../test/render";
import { OPEN_KANBANANA_PANEL_EVENT } from "./kanbananaPanel";
import { KanbananaPanelOpener } from "./KanbananaPanelOpener";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("lead") };

function requestBoard(detail: unknown) {
  window.dispatchEvent(new CustomEvent(OPEN_KANBANANA_PANEL_EVENT, { detail }));
}

describe("KanbananaPanelOpener", () => {
  it("opens the board beside the requesting thread and ignores malformed requests", async () => {
    {
      await using _ = await render(<KanbananaPanelOpener />);
      requestBoard({ threadRef: { environmentId: "env" } });
      requestBoard(null);
      expect(
        selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef),
      ).toBeNull();

      requestBoard({ threadRef });
      expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef)).toBe(
        "kanbanana",
      );
      useRightPanelStore.getState().closeSurface(threadRef, "kanbanana");
    }
    requestBoard({ threadRef });
    expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef)).toBeNull();
  });
});
