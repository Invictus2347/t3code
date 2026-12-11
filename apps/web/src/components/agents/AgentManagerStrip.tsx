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
import { Columns3Icon, FactoryIcon, PencilIcon, PlusIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { cn, newThreadId } from "~/lib/utils";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { useRightPanelStore } from "~/rightPanelStore";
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
import { openCouncilLaunchDialog } from "../council/councilLaunch";
import { openFactoryHandoffDialog } from "../factory/factoryHandoff";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AgentSprite, agentSpriteActivity, resolveAgentSprite } from "./AgentSprite";
import { agentLiveStatus, collectAgentChildWorkers, findAgentForThread } from "./agentTemplates";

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
  const projectId = agent.primaryProjectId ?? agent.projectIds[0] ?? shell?.projectId ?? null;
  const liveStatus = agentLiveStatus(summary, workers);
  const sprite = resolveAgentSprite(agent.avatar);
  const activity = agentSpriteActivity(liveStatus);

  const startChat = async () => {
    const targetProjectId =
      agent.primaryProjectId ?? agent.projectIds[0] ?? shell?.projectId ?? null;
    const modelSelection = agent.defaultModelSelection ?? shell?.modelSelection ?? null;
    if (creating) return;
    if (pendingAttachThreadId === null && (targetProjectId === null || modelSelection === null)) {
      return;
    }
    setCreating(true);
    setError(null);
    let threadId = pendingAttachThreadId;
    if (threadId === null) {
      threadId = newThreadId();
      const created = await createThread({
        environmentId: threadRef.environmentId,
        input: {
          threadId,
          projectId: targetProjectId!,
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
      className="@container/agent-strip flex w-full min-w-0 flex-col items-center gap-1 border-b border-border bg-background/80 px-3 py-1.5"
    >
      <div className="grid w-full min-w-0 grid-cols-1 items-center gap-x-2 gap-y-1 @[560px]/agent-strip:grid-cols-[minmax(9rem,1fr)_fit-content(14rem)_minmax(9rem,1fr)]">
        <div className="order-2 flex min-w-0 flex-wrap items-center justify-center gap-1.5 empty:hidden @[560px]/agent-strip:order-1 @[560px]/agent-strip:justify-start @[560px]/agent-strip:empty:flex">
          {summary.needsYouCount > 0 ? (
            <Button
              size="xs"
              variant="warning-outline"
              onClick={() => requestOpenAgentHomePanel(threadRef, "needs-you")}
            >
              <span className="tabular-nums">{gt`${{ count: summary.needsYouCount }} needs you`}</span>
            </Button>
          ) : null}
          {agent.paused ? (
            <Badge variant="warning" size="sm">
              {gt`Paused`}
            </Badge>
          ) : null}
          {projectCount > 0 ? (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {gt`${plural(
                { count: projectCount },
                {
                  one: part`${{ count: projectCount }} project`,
                  other: part`${{ count: projectCount }} projects`,
                },
              )}`}
            </span>
          ) : null}
        </div>
        <div className="order-1 flex max-w-full min-w-0 justify-center @[560px]/agent-strip:order-2">
          <button
            type="button"
            aria-label={gt`Agent Home`}
            className={cn(
              "flex max-w-full min-w-0 cursor-pointer flex-col items-center rounded-xl px-2 py-0.5 outline-none",
              PRESSABLE_CLASS,
            )}
            onClick={() => requestOpenAgentHomePanel(threadRef, "work")}
          >
            <AgentSprite sprite={sprite} size={32} activity={activity} className="-mb-1" />
            <span className="inline-flex max-w-full min-w-0 items-center rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-semibold text-foreground shadow-xs">
              <span className="min-w-0 truncate">{agent.name}</span>
            </span>
          </button>
        </div>
        <div className="order-3 flex min-w-0 items-center justify-center gap-0.5 @[560px]/agent-strip:justify-end">
          <SharedTooltipTrigger
            label={gt`Kanbanana`}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Kanbanana`}
                onClick={() => useRightPanelStore.getState().open(threadRef, "kanbanana")}
              />
            }
          >
            <Columns3Icon aria-hidden className="size-3.5" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={gt`Factory`}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Factory`}
                onClick={() => openFactoryHandoffDialog({ threadRef })}
              />
            }
          >
            <FactoryIcon aria-hidden className="size-3.5" />
          </SharedTooltipTrigger>
          {projectId !== null ? (
            <SharedTooltipTrigger
              label={gt`Council`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Council`}
                  onClick={() =>
                    openCouncilLaunchDialog({ environmentId: threadRef.environmentId, projectId })
                  }
                />
              }
            >
              <UsersIcon aria-hidden className="size-3.5" />
            </SharedTooltipTrigger>
          ) : null}
          <SharedTooltipTrigger
            label={creating ? gt`Starting…` : gt`New chat`}
            disabled={creating}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={creating ? gt`Starting…` : gt`New chat`}
                disabled={creating}
                onClick={() => void startChat()}
              />
            }
          >
            <PlusIcon aria-hidden className="size-3.5" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={gt`Edit`}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Edit`}
                onClick={() =>
                  openEditAgentDialog({ environmentId: threadRef.environmentId, agentId: agent.id })
                }
              />
            }
          >
            <PencilIcon aria-hidden className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      </div>
      {workers.length > 0 ? (
        <div className="flex max-w-full min-w-0 flex-wrap items-center justify-center gap-1">
          {workers.map((worker) => (
            <WorkerChip key={worker.id} threadRef={threadRef} shell={worker} />
          ))}
        </div>
      ) : null}
      {error !== null ? (
        <div
          role="alert"
          className="flex w-full flex-wrap items-center justify-center gap-2 text-xs text-destructive-foreground"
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
