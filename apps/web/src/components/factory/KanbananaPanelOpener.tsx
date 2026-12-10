import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { useRightPanelStore } from "~/rightPanelStore";
import { OPEN_KANBANANA_PANEL_EVENT } from "./kanbananaPanel";

function isThreadRef(value: unknown): value is ScopedThreadRef {
  if (typeof value !== "object" || value === null) return false;
  const ref = value as Record<string, unknown>;
  return typeof ref.environmentId === "string" && typeof ref.threadId === "string";
}

/** Opens the Kanbanana surface beside the thread whose council strip asked for it. */
export function KanbananaPanelOpener() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds a window listener for the strip's open request while mounted
  useEffect(() => {
    const onOpen = (event: Event) => {
      const threadRef = (event as CustomEvent<{ threadRef?: unknown } | null>).detail?.threadRef;
      if (!isThreadRef(threadRef)) return;
      useRightPanelStore.getState().open(threadRef, "kanbanana");
    };
    window.addEventListener(OPEN_KANBANANA_PANEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_KANBANANA_PANEL_EVENT, onOpen);
  }, []);
  return null;
}
