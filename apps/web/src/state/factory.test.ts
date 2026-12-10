import { RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import { EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

import { connectionAtomRuntime } from "../connection/runtime";
import "./factory";

// Module-load calls are recorded outside vi.fn so per-test mock clearing keeps them.
const families = vi.hoisted(() => ({ guarded: [] as unknown[][], rpc: [] as unknown[][] }));

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: { runtime: "connection" } }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  createEnvironmentQueryAtomFamily: (...args: unknown[]) => {
    families.guarded.push(args);
    return () => null;
  },
  createEnvironmentRpcQueryAtomFamily: (...args: unknown[]) => {
    families.rpc.push(args);
    return () => null;
  },
}));

it("reads the board and handoff drafts as plain RPC queries on the connection runtime", () => {
  expect(families.guarded).toEqual([]);
  expect(families.rpc).toEqual([
    [
      connectionAtomRuntime,
      {
        label: "environment-data:factory:kanbanana-board",
        tag: WS_METHODS.factoryKanbananaBoard,
        staleTimeMs: 15_000,
        idleTtlMs: 5 * 60_000,
        refreshIntervalMs: 30_000,
      },
    ],
    [
      connectionAtomRuntime,
      {
        label: "environment-data:factory:read-handoff-draft",
        tag: WS_METHODS.factoryReadHandoffDraft,
        staleTimeMs: 15_000,
        idleTtlMs: 5 * 60_000,
      },
    ],
  ]);
});

// Query atoms never provide a permission guard, so the default one must let these reads through.
it.effect.each([WS_METHODS.factoryKanbananaBoard, WS_METHODS.factoryReadHandoffDraft])(
  "lets %s through the default client permission guard",
  (method) =>
    Effect.gen(function* () {
      const guard = yield* RpcPermissionGuard;
      yield* guard.authorize(EnvironmentId.make("local"), method, {});
    }),
);
