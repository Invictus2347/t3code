import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type PersistentAgentId,
  type ProjectId,
  type ScopedThreadRef,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";

export const agentsListAtom = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agents:list",
  tag: WS_METHODS.agentsList,
  staleTimeMs: 10_000,
  idleTtlMs: 5 * 60_000,
  refreshIntervalMs: 30_000,
});

export const agentsGetAtom = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agents:get",
  tag: WS_METHODS.agentsGet,
  staleTimeMs: 10_000,
  idleTtlMs: 5 * 60_000,
});

export const agentsOverviewAtom = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agents:overview",
  tag: WS_METHODS.agentsOverview,
  staleTimeMs: 10_000,
  idleTtlMs: 5 * 60_000,
  refreshIntervalMs: 15_000,
});

export const agentsReadTopicAtom = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agents:read-topic",
  tag: WS_METHODS.agentsReadTopic,
  staleTimeMs: 10_000,
  idleTtlMs: 5 * 60_000,
});

function refreshAgentQueries(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  agentId?: PersistentAgentId,
): void {
  registry.refresh(agentsListAtom({ environmentId, input: {} }));
  if (agentId === undefined) return;
  registry.refresh(agentsGetAtom({ environmentId, input: { agentId } }));
  registry.refresh(agentsOverviewAtom({ environmentId, input: { agentId } }));
}

export function invalidateAgentQueries(
  environmentId: EnvironmentId,
  agentId?: PersistentAgentId,
): void {
  refreshAgentQueries(appAtomRegistry, environmentId, agentId);
}

const refreshAfter = (
  {
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly agentId: PersistentAgentId };
  },
  registry: AtomRegistry.AtomRegistry,
) => Effect.sync(() => refreshAgentQueries(registry, environmentId, input.agentId));

export const agentCommands = {
  create: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:create",
    tag: WS_METHODS.agentsCreate,
    onSuccess: ({ environmentId }, registry, detail) =>
      Effect.sync(() => refreshAgentQueries(registry, environmentId, detail.agent.id)),
  }),
  update: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:update",
    tag: WS_METHODS.agentsUpdate,
    onSuccess: refreshAfter,
  }),
  delete: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:delete",
    tag: WS_METHODS.agentsDelete,
    onSuccess: ({ environmentId }, registry) =>
      Effect.sync(() => refreshAgentQueries(registry, environmentId)),
  }),
  attachThread: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:attach-thread",
    tag: WS_METHODS.agentsAttachThread,
    onSuccess: refreshAfter,
  }),
  writeSoul: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:write-soul",
    tag: WS_METHODS.agentsWriteSoul,
    onSuccess: refreshAfter,
  }),
  mutateMemory: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:mutate-memory",
    tag: WS_METHODS.agentsMutateMemory,
    onSuccess: refreshAfter,
  }),
  writeTopic: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:write-topic",
    tag: WS_METHODS.agentsWriteTopic,
    onSuccess: ({ environmentId, input }, registry) =>
      Effect.sync(() => {
        refreshAgentQueries(registry, environmentId, input.agentId);
        registry.refresh(
          agentsReadTopicAtom({
            environmentId,
            input: { agentId: input.agentId, topic: input.topic },
          }),
        );
      }),
  }),
  upsertItem: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:upsert-item",
    tag: WS_METHODS.agentsUpsertItem,
    onSuccess: refreshAfter,
  }),
  answerItem: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:answer-item",
    tag: WS_METHODS.agentsAnswerItem,
    onSuccess: refreshAfter,
  }),
  deleteItem: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:agents:delete-item",
    tag: WS_METHODS.agentsDeleteItem,
    onSuccess: refreshAfter,
  }),
};

export type AgentDialogState =
  | {
      readonly mode: "create";
      readonly environmentId: EnvironmentId;
      readonly initialProjectId?: ProjectId | null;
    }
  | {
      readonly mode: "edit";
      readonly environmentId: EnvironmentId;
      readonly agentId: PersistentAgentId;
    }
  | null;

/** The command palette and sidebar close as they open it, so the root renders the dialog. */
export const agentDialogStateAtom = Atom.make<AgentDialogState>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("agents:dialog-state"),
);

export function openCreateAgentDialog(input: {
  readonly environmentId: EnvironmentId;
  readonly initialProjectId?: ProjectId | null;
}): void {
  appAtomRegistry.set(agentDialogStateAtom, { mode: "create", ...input });
}

export function openEditAgentDialog(input: {
  readonly environmentId: EnvironmentId;
  readonly agentId: PersistentAgentId;
}): void {
  appAtomRegistry.set(agentDialogStateAtom, { mode: "edit", ...input });
}

export function closeAgentDialog(): void {
  appAtomRegistry.set(agentDialogStateAtom, null);
}

export type AgentHomeTab = "needs-you" | "work" | "schedules" | "memory";

export const OPEN_AGENT_HOME_PANEL_EVENT = "t3:open-agent-home-panel";

export const agentHomePreferredTabAtom = Atom.make<AgentHomeTab>("needs-you").pipe(
  Atom.keepAlive,
  Atom.withLabel("agents:home-tab"),
);

export function requestOpenAgentHomePanel(threadRef: ScopedThreadRef, tab?: AgentHomeTab): void {
  if (tab !== undefined) appAtomRegistry.set(agentHomePreferredTabAtom, tab);
  window.dispatchEvent(new CustomEvent(OPEN_AGENT_HOME_PANEL_EVENT, { detail: { threadRef } }));
}
