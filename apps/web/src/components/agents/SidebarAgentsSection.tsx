import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type EnvironmentId,
  type ModelSelection,
  type PersistentAgentId,
  type PersistentAgentRecord,
  type PersistentAgentSummary,
  type ProjectId,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ChevronRightIcon,
  Columns3Icon,
  EllipsisIcon,
  HouseIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn, newThreadId } from "~/lib/utils";
import {
  deriveProviderInstanceEntries,
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
} from "~/providerInstances";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  type AgentHomeTab,
  agentCommands,
  agentsListAtom,
  openCreateAgentDialog,
  openEditAgentDialog,
  requestOpenAgentHomePanel,
} from "~/state/agents";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "~/types";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { effortControlFor, seatModelSelection } from "../council/councilLaunch";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { AgentSprite, agentSpriteActivity, resolveAgentSprite } from "./AgentSprite";
import { agentLiveStatus, collectAgentChildWorkers, isAgentWorkerActive } from "./agentTemplates";

const COLLAPSED_STORAGE_KEY = "t3code:sidebar-agents-collapsed:v1";
const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const STATUS_DOT_CLASS = {
  paused: "bg-muted-foreground/40",
  "needs-you": "bg-destructive",
  working: "bg-warning",
} as const;
const ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-left outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-default disabled:opacity-64";

function firstReadySelection(entries: ReadonlyArray<ProviderInstanceEntry>): ModelSelection | null {
  for (const entry of entries) {
    const model = entry.models.find((candidate) => candidate.isLegacy !== true);
    if (model !== undefined) {
      return seatModelSelection(
        { instanceId: entry.instanceId, model: model.slug, effort: null },
        effortControlFor(model),
      );
    }
  }
  return null;
}

function workerNeedsYou(shell: EnvironmentThreadShell): boolean {
  return shell.hasPendingApprovals || shell.hasPendingUserInput;
}

export function SidebarAgentsSection({
  initialProjectId = null,
  activeAgentId = null,
}: {
  /** The project a new agent starts out managing, such as the one in view. */
  readonly initialProjectId?: ProjectId | null;
  /** Currently active persistent agent ID so only matching pills highlight. */
  readonly activeAgentId?: PersistentAgentId | null;
}) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const [collapsed, setCollapsed] = useLocalStorage(COLLAPSED_STORAGE_KEY, false, Schema.Boolean);
  const query = useEnvironmentQuery(
    environmentId === null ? null : agentsListAtom({ environmentId, input: {} }),
  );
  const summaries = query.data?.agents ?? [];

  if (environmentId === null) return null;

  const createAgent = () => openCreateAgentDialog({ environmentId, initialProjectId });

  if (summaries.length === 0) {
    return (
      <div role="region" aria-label={gt`Persistent agents`} className="flex flex-col gap-0.5">
        <AgentsHeader
          collapsed={collapsed}
          mustDoTotal={0}
          workingTotal={0}
          onToggleCollapsed={() => setCollapsed((current) => !current)}
          onCreate={createAgent}
        />
        {!collapsed && query.error === null ? (
          <button
            type="button"
            className={cn(ROW_CLASS, "h-8 text-xs text-sidebar-muted-foreground")}
            onClick={createAgent}
          >
            <AgentSprite sprite="kevin" size={20} />
            <span className="truncate">
              <T>New project manager</T>
            </span>
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <PopulatedAgentsSection
      environmentId={environmentId}
      summaries={summaries}
      activeAgentId={activeAgentId}
      collapsed={collapsed}
      onToggleCollapsed={() => setCollapsed((current) => !current)}
      onCreate={createAgent}
    />
  );
}

function AgentsHeader({
  collapsed,
  mustDoTotal,
  workingTotal,
  onToggleCollapsed,
  onCreate,
}: {
  readonly collapsed: boolean;
  readonly mustDoTotal: number;
  readonly workingTotal: number;
  readonly onToggleCollapsed: () => void;
  readonly onCreate: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-0.5">
      <div className="min-w-0 flex-1">
        <CollapsibleSectionHeader
          expanded={!collapsed}
          onClick={onToggleCollapsed}
          accessory={
            collapsed && mustDoTotal > 0 ? (
              <Badge size="sm" variant="error" aria-label={gt`${{ count: mustDoTotal }} need you`}>
                {mustDoTotal}
              </Badge>
            ) : collapsed && workingTotal > 0 ? (
              <Badge
                size="sm"
                variant="warning"
                aria-label={gt`${{ count: workingTotal }} workers running`}
              >
                {workingTotal}
              </Badge>
            ) : undefined
          }
        >
          <T>Agents</T>
        </CollapsibleSectionHeader>
      </div>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`New project manager agent`}
        onClick={onCreate}
      >
        <PlusIcon />
      </Button>
    </div>
  );
}

interface AgentRowModel {
  readonly summary: PersistentAgentSummary;
  readonly otherChats: ReadonlyArray<EnvironmentThreadShell>;
  readonly workers: ReadonlyArray<EnvironmentThreadShell>;
  readonly blockedThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly needsYouCount: number;
  readonly status: ReturnType<typeof agentLiveStatus>;
  readonly activeWorkerCount: number;
}

type MustDoEntry =
  | {
      readonly kind: "agent";
      readonly key: string;
      readonly agent: PersistentAgentRecord;
      readonly count: number;
    }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly agentName: string;
      readonly shell: EnvironmentThreadShell;
    };

function PopulatedAgentsSection({
  environmentId,
  summaries,
  activeAgentId,
  collapsed,
  onToggleCollapsed,
  onCreate,
}: {
  readonly environmentId: EnvironmentId;
  readonly summaries: ReadonlyArray<PersistentAgentSummary>;
  readonly activeAgentId: PersistentAgentId | null;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onCreate: () => void;
}) {
  const gt = useGT();
  const shells = useQuietThreadShells();
  const environmentShells = shells.filter(
    (shell) => shell.environmentId === environmentId && shell.deletedAt === null,
  );
  const shellById = new Map(environmentShells.map((shell) => [shell.id, shell]));

  const rows: Array<AgentRowModel> = [];
  const mustDoEntries: Array<MustDoEntry> = [];
  for (const summary of summaries) {
    const { agent } = summary;
    const workers = collectAgentChildWorkers(agent, environmentShells);
    const seenChatIds = new Set<ThreadId>();
    const ownChats: Array<EnvironmentThreadShell> = [];
    for (const threadId of [agent.primaryThreadId, ...agent.threadIds]) {
      if (threadId === null || seenChatIds.has(threadId)) continue;
      seenChatIds.add(threadId);
      const chatShell = shellById.get(threadId);
      if (chatShell !== undefined) ownChats.push(chatShell);
    }
    const otherChats = ownChats.filter((chatShell) => chatShell.id !== agent.primaryThreadId);
    const seenBlockedIds = new Set<ThreadId>();
    const blockedThreads: Array<EnvironmentThreadShell> = [];
    for (const threadShell of [...ownChats, ...workers]) {
      if (seenBlockedIds.has(threadShell.id) || !workerNeedsYou(threadShell)) continue;
      seenBlockedIds.add(threadShell.id);
      blockedThreads.push(threadShell);
    }

    const baseStatus = agentLiveStatus(
      summary,
      workers.map((worker) => worker.source),
    );
    const status =
      baseStatus === "paused"
        ? "paused"
        : summary.needsYouCount > 0 || blockedThreads.length > 0
          ? "needs-you"
          : baseStatus;
    const needsYouCount = summary.needsYouCount + blockedThreads.length;
    const activeWorkerCount = workers.filter((worker) => isAgentWorkerActive(worker.source)).length;

    rows.push({
      summary,
      otherChats,
      workers,
      blockedThreads,
      needsYouCount,
      status,
      activeWorkerCount,
    });

    if (summary.needsYouCount > 0) {
      mustDoEntries.push({
        kind: "agent",
        key: `agent:${agent.id}`,
        agent,
        count: summary.needsYouCount,
      });
    }
    for (const threadShell of blockedThreads) {
      mustDoEntries.push({
        kind: "thread",
        key: `thread:${threadShell.id}`,
        agentName: agent.name,
        shell: threadShell,
      });
    }
  }

  const mustDoTotal = mustDoEntries.reduce(
    (sum, entry) => sum + (entry.kind === "agent" ? entry.count : 1),
    0,
  );
  const workingTotal = rows.reduce((total, row) => total + row.activeWorkerCount, 0);

  return (
    <div role="region" aria-label={gt`Persistent agents`} className="flex flex-col gap-0.5">
      <AgentsHeader
        collapsed={collapsed}
        mustDoTotal={mustDoTotal}
        workingTotal={workingTotal}
        onToggleCollapsed={onToggleCollapsed}
        onCreate={onCreate}
      />
      {collapsed ? null : (
        <AgentRows
          environmentId={environmentId}
          rows={rows}
          mustDoEntries={mustDoEntries}
          mustDoTotal={mustDoTotal}
          activeAgentId={activeAgentId}
        />
      )}
    </div>
  );
}

function AgentRows({
  environmentId,
  rows,
  mustDoEntries,
  mustDoTotal,
  activeAgentId,
}: {
  readonly environmentId: EnvironmentId;
  readonly rows: ReadonlyArray<AgentRowModel>;
  readonly mustDoEntries: ReadonlyArray<MustDoEntry>;
  readonly mustDoTotal: number;
  readonly activeAgentId: PersistentAgentId | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useProjects();
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_PROVIDERS;
  const entries = deriveProviderInstanceEntries(providers);
  const readyEntries = entries.filter(isProviderInstancePickerReady);
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const attachThread = useAtomCommand(agentCommands.attachThread, { reportFailure: false });
  const updateAgent = useAtomCommand(agentCommands.update, { reportFailure: false });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [mustDoOpen, setMustDoOpen] = useState(false);
  const [busyAgentId, setBusyAgentId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAttach, setPendingAttach] = useState<{
    readonly agent: PersistentAgentRecord;
    readonly threadId: ThreadId;
    readonly setPrimary: boolean;
  } | null>(null);

  const projectTitle = (projectId: ProjectId | null) =>
    projectId === null
      ? null
      : (projects.find(
          (project) => project.environmentId === environmentId && project.id === projectId,
        )?.title ?? null);

  const goTo = (threadId: ThreadId) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });

  /** A new chat for the agent in its primary project; the edit dialog opens when it has none. */
  const startChat = async (agent: PersistentAgentRecord, setPrimary: boolean) => {
    if (busyAgentId !== null) return null;
    const reusable =
      pendingAttach !== null &&
      pendingAttach.agent.id === agent.id &&
      pendingAttach.setPrimary === setPrimary
        ? pendingAttach.threadId
        : null;
    const projectId = agent.primaryProjectId ?? agent.projectIds[0] ?? null;
    const modelSelection = agent.defaultModelSelection ?? firstReadySelection(readyEntries);
    if (reusable === null && (projectId === null || modelSelection === null)) {
      openEditAgentDialog({ environmentId, agentId: agent.id });
      return null;
    }
    setBusyAgentId(agent.id);
    setActionError(null);
    let threadId = reusable;
    if (threadId === null) {
      threadId = newThreadId();
      const created = await createThread({
        environmentId,
        input: {
          threadId,
          projectId: projectId!,
          title: agent.name,
          modelSelection: modelSelection!,
          runtimeMode: agent.runtimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
        },
      });
      if (created._tag === "Failure") {
        setActionError(gt`Could not start a chat for ${{ name: agent.name }}.`);
        setBusyAgentId(null);
        return null;
      }
    }
    const attached = await attachThread({
      environmentId,
      input: { agentId: agent.id, threadId, ...(setPrimary ? { setPrimary: true } : {}) },
    });
    setBusyAgentId(null);
    if (attached._tag === "Failure") {
      setPendingAttach({ agent, threadId, setPrimary });
      setActionError(gt`The chat started but could not be attached to ${{ name: agent.name }}.`);
      return null;
    }
    setPendingAttach(null);
    void goTo(threadId);
    return threadId;
  };

  const openAgent = async (agent: PersistentAgentRecord) => {
    if (agent.primaryThreadId !== null) {
      if (pendingAttach?.agent.id === agent.id) {
        setPendingAttach(null);
        setActionError(null);
      } else if (pendingAttach === null) {
        setActionError(null);
      }
      void goTo(agent.primaryThreadId);
      return agent.primaryThreadId;
    }
    return startChat(agent, true);
  };

  const openHome = async (agent: PersistentAgentRecord, tab?: AgentHomeTab) => {
    const threadId = await openAgent(agent);
    if (threadId !== null) requestOpenAgentHomePanel(scopeThreadRef(environmentId, threadId), tab);
  };

  const openKanbanana = async (agent: PersistentAgentRecord) => {
    const threadId = await openAgent(agent);
    if (threadId !== null) {
      useRightPanelStore.getState().open(scopeThreadRef(environmentId, threadId), "kanbanana");
    }
  };

  const togglePaused = async (agent: PersistentAgentRecord) => {
    setActionError(null);
    const result = await updateAgent({
      environmentId,
      input: { agentId: agent.id, paused: !agent.paused },
    });
    if (result._tag === "Failure") {
      setActionError(
        agent.paused
          ? gt`Could not resume ${{ name: agent.name }}.`
          : gt`Could not pause ${{ name: agent.name }}.`,
      );
    }
  };

  const toggleExpanded = (agentId: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(agentId)) next.add(agentId);
      return next;
    });

  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col gap-0.5" aria-label={gt`Agents`}>
        {rows.map((row) => {
          const { agent } = row.summary;
          const expandable = row.workers.length > 0 || row.otherChats.length > 0;
          const project = projectTitle(agent.primaryProjectId ?? agent.projectIds[0] ?? null);
          return (
            <AgentRow
              key={agent.id}
              environmentId={environmentId}
              agent={agent}
              status={row.status}
              needsYouCount={row.needsYouCount}
              activeWorkerCount={row.activeWorkerCount}
              otherChats={row.otherChats}
              workers={row.workers}
              entries={entries}
              project={project}
              isActive={agent.id === activeAgentId}
              isExpanded={expandable && expanded.has(agent.id)}
              expandable={expandable}
              busy={busyAgentId !== null && agent.primaryThreadId === null}
              anyBusy={busyAgentId !== null}
              onOpenAgent={() => void openAgent(agent)}
              onToggleExpanded={() => toggleExpanded(agent.id)}
              onOpenHome={() => void openHome(agent)}
              onOpenKanbanana={() => void openKanbanana(agent)}
              onStartChat={() => void startChat(agent, false)}
              onTogglePaused={() => void togglePaused(agent)}
              onGoTo={(threadId) => void goTo(threadId)}
            />
          );
        })}
        {actionError !== null ? (
          <li
            role="alert"
            className="flex flex-wrap items-center gap-1.5 px-2 text-xs text-destructive-foreground"
          >
            <span>{actionError}</span>
            {pendingAttach !== null ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busyAgentId !== null}
                onClick={() => void startChat(pendingAttach.agent, pendingAttach.setPrimary)}
              >
                <T>Retry attach</T>
              </Button>
            ) : null}
          </li>
        ) : null}
      </ul>
      {mustDoEntries.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            aria-expanded={mustDoOpen}
            className={cn(ROW_CLASS, "h-8 text-xs font-medium text-sidebar-muted-foreground")}
            onClick={() => setMustDoOpen((current) => !current)}
          >
            <span>
              <T>Must do</T>
            </span>
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3.5 shrink-0 transition-transform", mustDoOpen && "rotate-90")}
            />
            <span className="ms-auto">
              <Badge size="sm" variant="error">
                {mustDoTotal}
              </Badge>
            </span>
          </button>
          {mustDoOpen ? (
            <ul aria-label={gt`Must do items`} className="flex min-w-0 flex-col gap-0.5 ps-2">
              {mustDoEntries.map((entry) =>
                entry.kind === "agent" ? (
                  <li key={entry.key}>
                    <button
                      type="button"
                      className={cn(ROW_CLASS, "h-7 text-xs")}
                      disabled={busyAgentId !== null && entry.agent.primaryThreadId === null}
                      aria-label={gt`Review ${{ name: entry.agent.name }} needs you`}
                      onClick={() => void openHome(entry.agent, "needs-you")}
                    >
                      <AgentSprite
                        sprite={resolveAgentSprite(entry.agent.avatar)}
                        size={16}
                        activity="idle"
                      />
                      <span className="min-w-0 flex-1 truncate text-sidebar-foreground">
                        {entry.agent.name}
                      </span>
                      <span className="shrink-0 font-mono text-2xs text-destructive-foreground tabular-nums">
                        {entry.count}
                      </span>
                    </button>
                  </li>
                ) : (
                  <li key={entry.key}>
                    <button
                      type="button"
                      className={cn(ROW_CLASS, "h-7 text-xs")}
                      aria-label={gt`Jump to ${{ title: entry.shell.title }} (${{ agent: entry.agentName }})`}
                      onClick={() => void goTo(entry.shell.id)}
                    >
                      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
                      <span className="min-w-0 flex-1 truncate text-sidebar-foreground">
                        {entry.shell.title}
                      </span>
                      <span className="max-w-20 shrink truncate text-2xs text-sidebar-muted-foreground">
                        {entry.agentName}
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function AgentRow({
  environmentId,
  agent,
  status,
  needsYouCount,
  activeWorkerCount,
  otherChats,
  workers,
  entries,
  project,
  isActive,
  isExpanded,
  expandable,
  busy,
  anyBusy,
  onOpenAgent,
  onToggleExpanded,
  onOpenHome,
  onOpenKanbanana,
  onStartChat,
  onTogglePaused,
  onGoTo,
}: {
  readonly environmentId: EnvironmentId;
  readonly agent: PersistentAgentRecord;
  readonly status: ReturnType<typeof agentLiveStatus>;
  readonly needsYouCount: number;
  readonly activeWorkerCount: number;
  readonly otherChats: ReadonlyArray<EnvironmentThreadShell>;
  readonly workers: ReadonlyArray<EnvironmentThreadShell>;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly project: string | null;
  readonly isActive: boolean;
  readonly isExpanded: boolean;
  readonly expandable: boolean;
  readonly busy: boolean;
  readonly anyBusy: boolean;
  readonly onOpenAgent: () => void;
  readonly onToggleExpanded: () => void;
  readonly onOpenHome: () => void;
  readonly onOpenKanbanana: () => void;
  readonly onStartChat: () => void;
  readonly onTogglePaused: () => void;
  readonly onGoTo: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const subtitle = agent.paused
    ? gt`Paused`
    : needsYouCount > 0
      ? gt`${{ count: needsYouCount }} needs you`
      : activeWorkerCount > 0
        ? project === null
          ? gt`${{ count: activeWorkerCount }} working`
          : gt`${{ count: activeWorkerCount }} working · ${{ project }}`
        : "";
  const statusLabel = {
    paused: gt`Paused`,
    "needs-you": gt`Needs you`,
    working: gt`Working`,
    idle: gt`Ready`,
  }[status];

  return (
    <li className="relative flex flex-col">
      <div className="group/agent-row relative flex min-w-0 items-center">
        <button
          type="button"
          data-active={isActive ? "true" : undefined}
          className={cn(
            ROW_CLASS,
            "min-h-8 py-1",
            expandable
              ? "group-hover/agent-row:pe-14 group-focus-within/agent-row:pe-14 group-has-[[data-popup-open]]/agent-row:pe-14 pointer-coarse:pe-14"
              : "group-hover/agent-row:pe-8 group-focus-within/agent-row:pe-8 group-has-[[data-popup-open]]/agent-row:pe-8 pointer-coarse:pe-8",
            isActive
              ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
              : "group-hover/agent-row:bg-sidebar-row-hover group-hover/agent-row:text-sidebar-foreground",
          )}
          disabled={busy}
          aria-label={gt`Open ${{ name: agent.name }}`}
          onClick={onOpenAgent}
        >
          <span aria-hidden className="flex size-6 shrink-0 items-center justify-center">
            <AgentSprite
              sprite={resolveAgentSprite(agent.avatar)}
              size={20}
              activity={agentSpriteActivity(status)}
            />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-sidebar-foreground">
              {agent.name}
            </span>
            {subtitle ? (
              <span className="truncate text-xs text-sidebar-muted-foreground">{subtitle}</span>
            ) : null}
          </span>
          <span className="ms-auto flex shrink-0 items-center gap-1.5 group-hover/agent-row:opacity-0 group-focus-within/agent-row:opacity-0 group-has-[[data-popup-open]]/agent-row:opacity-0 pointer-coarse:opacity-100">
            {needsYouCount > 0 ? (
              <Badge
                size="sm"
                variant="error"
                aria-label={gt`${{ count: needsYouCount }} needs you`}
              >
                {needsYouCount}
              </Badge>
            ) : null}
            <span
              role="img"
              aria-label={statusLabel}
              className={cn(
                "size-2 shrink-0 rounded-full",
                status === "idle"
                  ? isActive
                    ? "bg-sidebar-foreground/85"
                    : "bg-sidebar-muted-foreground/45"
                  : STATUS_DOT_CLASS[status],
              )}
            />
          </span>
        </button>
        <div className="absolute inset-y-0 end-1 flex items-center gap-0.5 opacity-0 group-hover/agent-row:opacity-100 group-focus-within/agent-row:opacity-100 has-[[data-popup-open]]:opacity-100 pointer-coarse:opacity-100">
          {expandable ? (
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-expanded={isExpanded}
              aria-label={
                isExpanded
                  ? gt`Hide chats and workers of ${{ name: agent.name }}`
                  : gt`Show chats and workers of ${{ name: agent.name }}`
              }
              onClick={onToggleExpanded}
            >
              <ChevronRightIcon className={cn(isExpanded && "rotate-90")} />
            </Button>
          ) : null}
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={gt`Actions for ${{ name: agent.name }}`}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem disabled={anyBusy && agent.primaryThreadId === null} onClick={onOpenHome}>
                <HouseIcon />
                <MenuItemLabel>{gt`Open agent home`}</MenuItemLabel>
              </MenuItem>
              <MenuItem
                disabled={anyBusy && agent.primaryThreadId === null}
                onClick={onOpenKanbanana}
              >
                <Columns3Icon />
                <MenuItemLabel>{gt`Open Kanbanana`}</MenuItemLabel>
              </MenuItem>
              <MenuItem disabled={anyBusy} onClick={onStartChat}>
                <PlusIcon />
                <MenuItemLabel>{gt`New chat`}</MenuItemLabel>
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => openEditAgentDialog({ environmentId, agentId: agent.id })}>
                <PencilIcon />
                <MenuItemLabel>{gt`Edit agent`}</MenuItemLabel>
              </MenuItem>
              <MenuItem onClick={onTogglePaused}>
                {agent.paused ? <PlayIcon /> : <PauseIcon />}
                <MenuItemLabel>{agent.paused ? gt`Resume` : gt`Pause`}</MenuItemLabel>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>
      {isExpanded ? (
        <ul
          className="ms-5 flex min-w-0 flex-col gap-0.5 border-s border-sidebar-border ps-1.5"
          aria-label={gt`Chats and workers of ${{ name: agent.name }}`}
        >
          {[...otherChats, ...workers].map((shell) => (
            <li key={shell.id}>
              <ThreadRow
                shell={shell}
                entry={entries.find((entry) => entry.instanceId === shell.providerInstanceId)}
                onOpen={() => onGoTo(shell.id)}
              />
            </li>
          ))}
          <li>
            <button
              type="button"
              className={cn(ROW_CLASS, "h-7 text-xs text-sidebar-muted-foreground")}
              disabled={anyBusy}
              onClick={onStartChat}
            >
              <PlusIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">
                <T>New chat</T>
              </span>
            </button>
          </li>
        </ul>
      ) : null}
    </li>
  );
}

function ThreadRow({
  shell,
  entry,
  onOpen,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly entry: ProviderInstanceEntry | undefined;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const needsYou = workerNeedsYou(shell);
  const active = isAgentWorkerActive(shell.source);
  return (
    <button
      type="button"
      className={cn(ROW_CLASS, "h-7 text-xs")}
      aria-label={gt`Open ${{ title: shell.title }}`}
      onClick={onOpen}
    >
      {entry ? (
        <ProviderInstanceIcon
          driverKind={entry.driverKind}
          displayName={entry.displayName}
          accentColor={entry.accentColor}
          size="compact"
        />
      ) : null}
      <span className="min-w-0 flex-1 truncate text-sidebar-foreground">{shell.title}</span>
      {shell.branch ? (
        <span className="max-w-24 shrink truncate font-mono text-3xs text-sidebar-muted-foreground">
          {shell.branch}
        </span>
      ) : null}
      <span
        role="img"
        aria-label={needsYou ? gt`Needs you` : active ? gt`Working` : gt`Idle`}
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          needsYou ? "bg-destructive" : active ? "bg-warning" : "bg-muted-foreground/40",
        )}
      />
    </button>
  );
}
