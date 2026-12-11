import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  OrchestrationV2ThreadShell,
  PersistentAgentSummary,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, part, plural, useGT } from "gt-react";
import { useState } from "react";

import { cn, newThreadId } from "~/lib/utils";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import {
  agentCommands,
  agentsListAtom,
  openEditAgentDialog,
  requestOpenAgentHomePanel,
} from "~/state/agents";
import { useThreadRelationshipShells, useThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "~/types";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  AGENT_ACCENT_STYLES,
  collectAgentChildWorkers,
  findAgentForThread,
} from "./agentTemplates";

const EMPTY_AGENTS: ReadonlyArray<PersistentAgentSummary> = [];
const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const ACTIVE_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);
const FAILED_STATUSES = new Set(["failed", "interrupted", "cancelled", "rolled_back"]);
const CHIP_CLASS =
  "flex min-w-0 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-2 py-0.5 text-xs";
const PRESSABLE_CLASS =
  "transition-colors duration-150 ease-out hover:bg-accent focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:duration-0";

/** The persistent agent behind this chat, its workers, and the ways into its home. */
export function AgentManagerStrip({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const result = useAtomValue(
    agentsListAtom({ environmentId: threadRef.environmentId, input: {} }),
  );
  const agents = AsyncResult.getOrElse(result, () => null)?.agents ?? EMPTY_AGENTS;
  const summary = findAgentForThread(agents, threadRef.threadId);
  if (summary === null) return null;
  return <AgentStrip threadRef={threadRef} summary={summary} />;
}

function AgentStrip(props: {
  readonly threadRef: ScopedThreadRef;
  readonly summary: PersistentAgentSummary;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { threadRef, summary } = props;
  const { agent } = summary;
  const shells = useThreadRelationshipShells(threadRef);
  const shell = useThreadShell(threadRef);
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const attachThread = useAtomCommand(agentCommands.attachThread, { reportFailure: false });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingAttachThreadId, setPendingAttachThreadId] = useState<ThreadId | null>(null);
  const workers = collectAgentChildWorkers(agent, shells);
  const projectCount = agent.projectIds.length;

  const startChat = async () => {
    const projectId = agent.primaryProjectId ?? agent.projectIds[0] ?? shell?.projectId ?? null;
    const modelSelection = agent.defaultModelSelection ?? shell?.modelSelection ?? null;
    if (creating) return;
    if (pendingAttachThreadId === null && (projectId === null || modelSelection === null)) return;
    setCreating(true);
    setError(null);
    let threadId = pendingAttachThreadId;
    if (threadId === null) {
      threadId = newThreadId();
      const created = await createThread({
        environmentId: threadRef.environmentId,
        input: {
          threadId,
          projectId: projectId!,
          title: agent.name,
          modelSelection: modelSelection!,
          runtimeMode: agent.runtimeMode,
          interactionMode: shell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
        },
      });
      if (created._tag === "Failure") {
        setError(gt`Could not start a new chat.`);
        setCreating(false);
        return;
      }
    }
    const attached = await attachThread({
      environmentId: threadRef.environmentId,
      input: { agentId: agent.id, threadId },
    });
    setCreating(false);
    if (attached._tag === "Failure") {
      setPendingAttachThreadId(threadId);
      setError(gt`The chat started but could not be attached to the agent.`);
      return;
    }
    setPendingAttachThreadId(null);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(threadRef.environmentId, threadId)),
    });
  };

  return (
    <div
      role="group"
      aria-label={gt`Agent ${{ name: agent.name }}`}
      className="flex min-w-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5"
    >
      <span className="flex min-w-0 max-w-full items-center gap-1.5 text-xs">
        <span
          aria-hidden
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-md leading-none",
            AGENT_ACCENT_STYLES[agent.avatar.accent].tile,
          )}
        >
          {agent.avatar.emoji}
        </span>
        <span className="min-w-0 truncate font-medium">{agent.name}</span>
        {projectCount > 0 ? (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {gt`${plural(
              { count: projectCount },
              {
                one: part`${{ count: projectCount }} project`,
                other: part`${{ count: projectCount }} projects`,
              },
            )}`}
          </span>
        ) : null}
        {agent.paused ? (
          <Badge variant="warning" size="sm">
            {gt`Paused`}
          </Badge>
        ) : null}
      </span>
      {workers.map((worker) => (
        <WorkerChip key={worker.id} threadRef={threadRef} shell={worker} />
      ))}
      <span className="ms-auto flex min-w-0 max-w-full flex-wrap items-center gap-1">
        {summary.needsYouCount > 0 ? (
          <Button
            size="xs"
            variant="warning-outline"
            onClick={() => requestOpenAgentHomePanel(threadRef, "needs-you")}
          >
            <span className="tabular-nums">{gt`${{ count: summary.needsYouCount }} needs you`}</span>
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="ghost"
          onClick={() => requestOpenAgentHomePanel(threadRef, "work")}
        >
          {gt`Agent Home`}
        </Button>
        <Button size="xs" variant="ghost" disabled={creating} onClick={() => void startChat()}>
          {creating ? gt`Starting…` : gt`New chat`}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            openEditAgentDialog({ environmentId: threadRef.environmentId, agentId: agent.id })
          }
        >
          {gt`Edit`}
        </Button>
      </span>
      {error !== null ? (
        <div
          role="alert"
          className="flex w-full flex-wrap items-center gap-2 text-xs text-destructive-foreground"
        >
          <span>{error}</span>
          {pendingAttachThreadId !== null ? (
            <Button
              size="xs"
              variant="outline"
              disabled={creating}
              onClick={() => void startChat()}
            >
              <T>Retry attach</T>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function WorkerChip(props: {
  readonly threadRef: ScopedThreadRef;
  readonly shell: OrchestrationV2ThreadShell;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(props.threadRef.environmentId) ?? EMPTY_PROVIDERS;
  const entries = deriveProviderInstanceEntries(providers);
  const { shell } = props;
  const entry = entries.find((candidate) => candidate.instanceId === shell.providerInstanceId);
  const model = entry?.models.find((candidate) => candidate.slug === shell.modelSelection.model);
  const status = String(shell.status);
  const tone = ACTIVE_STATUSES.has(status)
    ? "active"
    : FAILED_STATUSES.has(status)
      ? "failed"
      : "done";
  const statusLabel = tone === "active" ? gt`working` : tone === "failed" ? gt`stopped` : gt`done`;
  const branch = shell.branch;
  return (
    <button
      type="button"
      data-worker={shell.id}
      aria-label={gt`${{ title: shell.title }}, ${{ status: statusLabel }}`}
      className={cn(CHIP_CLASS, PRESSABLE_CLASS)}
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(props.threadRef.environmentId, shell.id)),
        })
      }
    >
      {entry ? (
        <ProviderInstanceIcon
          driverKind={entry.driverKind}
          displayName={entry.displayName}
          accentColor={entry.accentColor}
          size="compact"
        />
      ) : null}
      <span className="min-w-0 truncate text-muted-foreground">
        {model ? (model.shortName ?? model.name) : shell.modelSelection.model}
      </span>
      {branch !== null ? (
        <span className="min-w-0 truncate font-mono text-muted-foreground">{branch}</span>
      ) : null}
      <span
        aria-hidden
        data-tone={tone}
        className={cn(
          "size-[7px] shrink-0 rounded-full",
          tone === "active" ? "bg-warning" : tone === "failed" ? "bg-destructive" : "bg-success",
        )}
      />
    </button>
  );
}
