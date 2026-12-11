import { EnvironmentId, PersistentAgentId, ThreadId, WS_METHODS } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  agentDialogStateAtom,
  agentHomePreferredTabAtom,
  closeAgentDialog,
  invalidateAgentQueries,
  OPEN_AGENT_HOME_PANEL_EVENT,
  openCreateAgentDialog,
  openEditAgentDialog,
  requestOpenAgentHomePanel,
} from "./agents";

// Module-load calls recorded outside vi.fn so per-test mock clearing keeps them.
const families = vi.hoisted(() => ({
  queries: [] as unknown[][],
  commands: [] as unknown[][],
  refreshed: [] as string[],
}));

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: { runtime: "connection" } }));
vi.mock("@t3tools/client-runtime/state/runtime", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    createEnvironmentRpcQueryAtomFamily: (...args: unknown[]) => {
      families.queries.push(args);
      const { label } = args[1] as { label: string };
      return (target: unknown) =>
        Atom.make(0).pipe(Atom.withLabel(`${label}:${JSON.stringify(target)}`));
    },
    createEnvironmentRpcCommand: (...args: unknown[]) => {
      families.commands.push(args);
      return args[1];
    },
  };
});

const environmentId = EnvironmentId.make("env");
const agentId = PersistentAgentId.make("agent-1");

afterEach(() => {
  closeAgentDialog();
  appAtomRegistry.set(agentHomePreferredTabAtom, "needs-you");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("agent queries", () => {
  it("reads list, detail, overview and topics as plain RPC queries", () => {
    expect(families.queries).toEqual([
      [
        connectionAtomRuntime,
        {
          label: "environment-data:agents:list",
          tag: WS_METHODS.agentsList,
          staleTimeMs: 10_000,
          idleTtlMs: 5 * 60_000,
          refreshIntervalMs: 30_000,
        },
      ],
      [
        connectionAtomRuntime,
        {
          label: "environment-data:agents:get",
          tag: WS_METHODS.agentsGet,
          staleTimeMs: 10_000,
          idleTtlMs: 5 * 60_000,
        },
      ],
      [
        connectionAtomRuntime,
        {
          label: "environment-data:agents:overview",
          tag: WS_METHODS.agentsOverview,
          staleTimeMs: 10_000,
          idleTtlMs: 5 * 60_000,
          refreshIntervalMs: 15_000,
        },
      ],
      [
        connectionAtomRuntime,
        {
          label: "environment-data:agents:read-topic",
          tag: WS_METHODS.agentsReadTopic,
          staleTimeMs: 10_000,
          idleTtlMs: 5 * 60_000,
        },
      ],
    ]);
  });

  it("sends every agent write through a guarded command", () => {
    expect(families.commands.map(([, options]) => (options as { tag: string }).tag)).toEqual([
      WS_METHODS.agentsCreate,
      WS_METHODS.agentsUpdate,
      WS_METHODS.agentsDelete,
      WS_METHODS.agentsAttachThread,
      WS_METHODS.agentsWriteSoul,
      WS_METHODS.agentsMutateMemory,
      WS_METHODS.agentsWriteTopic,
      WS_METHODS.agentsUpsertItem,
      WS_METHODS.agentsAnswerItem,
      WS_METHODS.agentsDeleteItem,
    ]);
  });

  it("refreshes the list, and the agent's detail and overview when one is named", () => {
    const refresh = vi.spyOn(appAtomRegistry, "refresh");
    invalidateAgentQueries(environmentId);
    invalidateAgentQueries(environmentId, agentId);
    expect(refresh.mock.calls.map(([atom]) => atom.label?.[0])).toEqual([
      `environment-data:agents:list:{"environmentId":"env","input":{}}`,
      `environment-data:agents:list:{"environmentId":"env","input":{}}`,
      `environment-data:agents:get:{"environmentId":"env","input":{"agentId":"agent-1"}}`,
      `environment-data:agents:overview:{"environmentId":"env","input":{"agentId":"agent-1"}}`,
    ]);
  });
});

describe("agent dialog and home panel", () => {
  it("opens the dialog to create or edit and closes it", () => {
    openCreateAgentDialog({ environmentId, initialProjectId: null });
    expect(appAtomRegistry.get(agentDialogStateAtom)).toEqual({
      mode: "create",
      environmentId,
      initialProjectId: null,
    });
    openEditAgentDialog({ environmentId, agentId });
    expect(appAtomRegistry.get(agentDialogStateAtom)).toEqual({
      mode: "edit",
      environmentId,
      agentId,
    });
    closeAgentDialog();
    expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull();
  });

  it("asks for the home panel with the thread, keeping the tab unless one is named", () => {
    const threadRef = { environmentId, threadId: ThreadId.make("chat-1") };
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    const heard: unknown[] = [];
    target.addEventListener(OPEN_AGENT_HOME_PANEL_EVENT, (event) =>
      heard.push((event as CustomEvent).detail),
    );
    requestOpenAgentHomePanel(threadRef);
    expect(appAtomRegistry.get(agentHomePreferredTabAtom)).toBe("needs-you");
    requestOpenAgentHomePanel(threadRef, "memory");
    expect(appAtomRegistry.get(agentHomePreferredTabAtom)).toBe("memory");
    expect(heard).toEqual([{ threadRef }, { threadRef }]);
  });
});
