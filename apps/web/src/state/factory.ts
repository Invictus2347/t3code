import { type EnvironmentRpcInput, requestGuarded } from "@t3tools/client-runtime/rpc";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

// The board read is a client-guarded method, so the request checks its scope at the transport.
export const factoryKanbananaBoard = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:factory:kanbanana-board",
  staleTimeMs: 15_000,
  idleTtlMs: 5 * 60_000,
  refreshIntervalMs: 30_000,
  execute: (input: EnvironmentRpcInput<typeof WS_METHODS.factoryKanbananaBoard>) =>
    requestGuarded(WS_METHODS.factoryKanbananaBoard, input),
});

// Reads one session's handoff draft from the server; nothing here writes it.
export const factoryReadHandoffDraft = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:factory:read-handoff-draft",
  staleTimeMs: 15_000,
  idleTtlMs: 5 * 60_000,
  execute: (input: EnvironmentRpcInput<typeof WS_METHODS.factoryReadHandoffDraft>) =>
    requestGuarded(WS_METHODS.factoryReadHandoffDraft, input),
});
