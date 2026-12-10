import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const factoryKanbananaBoard = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:factory:kanbanana-board",
  tag: WS_METHODS.factoryKanbananaBoard,
  staleTimeMs: 15_000,
  idleTtlMs: 5 * 60_000,
  refreshIntervalMs: 30_000,
});

// Reads one session's handoff draft from the server; nothing here writes it.
export const factoryReadHandoffDraft = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:factory:read-handoff-draft",
  tag: WS_METHODS.factoryReadHandoffDraft,
  staleTimeMs: 15_000,
  idleTtlMs: 5 * 60_000,
});
