import { useAtom, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  PERSISTENT_AGENT_TOPIC_PATTERN,
  type PersistentAgentDetail,
  type PersistentAgentId,
  type PersistentAgentItem,
  type PersistentAgentItemStatus,
  type PersistentAgentManagedThread,
  type PersistentAgentOverview,
  type PersistentAgentSummary,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  Columns3Icon,
  FactoryIcon,
  PencilIcon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import { usePrimarySettings } from "~/hooks/useSettings";
import { cn, newMessageId } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  type AgentHomeTab,
  OPEN_AGENT_HOME_PANEL_EVENT,
  agentCommands,
  agentHomePreferredTabAtom,
  agentsGetAtom,
  agentsListAtom,
  agentsOverviewAtom,
  agentsReadTopicAtom,
  openEditAgentDialog,
} from "~/state/agents";
import { useThreadShell } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatDateTimeTimestamp, formatUpcomingTimestamp } from "~/timestampFormat";
import { DEFAULT_INTERACTION_MODE } from "~/types";
import { openCouncilLaunchDialog } from "../council/councilLaunch";
import { openFactoryHandoffDialog } from "../factory/factoryHandoff";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { AgentSprite, agentSpriteActivity, resolveAgentSprite } from "./AgentSprite";
import { AGENT_ACCENT_STYLES, findAgentForThread } from "./agentTemplates";

const EMPTY_AGENTS: ReadonlyArray<PersistentAgentSummary> = [];
const ACTIVE_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);
const FAILED_STATUSES = new Set(["failed", "interrupted", "cancelled", "rolled_back"]);
const TABS: ReadonlyArray<AgentHomeTab> = ["needs-you", "work", "schedules", "memory"];
const PILL_CLASS =
  "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs";
const PRESSABLE_CLASS =
  "transition-colors duration-150 ease-out hover:bg-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 motion-reduce:duration-0";
const SECTION_HEADING_CLASS = "text-xs font-medium text-muted-foreground";
const SOUL_FILE = "SOUL.md";
const MEMORY_FILE = "MEMORY.md";

function isThreadRef(value: unknown): value is ScopedThreadRef {
  if (typeof value !== "object" || value === null) return false;
  const ref = value as Record<string, unknown>;
  return typeof ref.environmentId === "string" && typeof ref.threadId === "string";
}

/** Opens Agent Home beside the thread whose agent strip asked for it. */
export function AgentHomePanelOpener() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds a window listener for the agent strip's open request while mounted
  useEffect(() => {
    const onOpen = (event: Event) => {
      const threadRef = (event as CustomEvent<{ threadRef?: unknown } | null>).detail?.threadRef;
      if (!isThreadRef(threadRef)) return;
      useRightPanelStore.getState().open(threadRef, "agent-home");
    };
    window.addEventListener(OPEN_AGENT_HOME_PANEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_AGENT_HOME_PANEL_EVENT, onOpen);
  }, []);
  return null;
}

/** A persistent agent's home beside its chat: decisions, work, schedules and memory. */
export function AgentHomePanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const result = useAtomValue(
    agentsListAtom({ environmentId: threadRef.environmentId, input: {} }),
  );
  const agents = AsyncResult.getOrElse(result, () => null)?.agents ?? EMPTY_AGENTS;
  const summary = findAgentForThread(agents, threadRef.threadId);
  return (
    <section
      aria-label={gt`Agent Home`}
      className="flex h-full min-h-0 min-w-0 flex-col bg-background text-foreground"
    >
      {summary !== null ? (
        <AgentHome key={summary.agent.id} threadRef={threadRef} summary={summary} />
      ) : result._tag === "Initial" ? (
        <p role="status" aria-busy="true" className="px-3 py-3 text-xs text-muted-foreground">
          <T>Loading agent…</T>
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-1 px-3 py-3 text-sm">
          <p className="font-medium">
            <T>Not an agent chat</T>
          </p>
          <p className="text-xs text-muted-foreground">
            <T>
              Agent Home shows a persistent agent's decisions, work, schedules and memory. Open it
              from a chat that belongs to an agent.
            </T>
          </p>
        </div>
      )}
    </section>
  );
}

/** Sent to the agent's chat, not shown as UI copy: the agent reads it as the user's decision. */
function decisionMessage(item: PersistentAgentItem, reply: string): string {
  return ["Decision on #", String(item.number), " (", item.title, "): ", reply].join("");
}

type JumpTo = (threadId: PersistentAgentManagedThread["id"]) => void;

function AgentHome(props: {
  readonly threadRef: ScopedThreadRef;
  readonly summary: PersistentAgentSummary;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { threadRef, summary } = props;
  const { agent } = summary;
  const environmentId = threadRef.environmentId;
  const detailQuery = useEnvironmentQuery(
    agentsGetAtom({ environmentId, input: { agentId: agent.id } }),
  );
  const overviewQuery = useEnvironmentQuery(
    agentsOverviewAtom({ environmentId, input: { agentId: agent.id } }),
  );
  const [tab, setTab] = useAtom(agentHomePreferredTabAtom);
  const tabBaseId = useId();
  const detail = detailQuery.data;
  const overview = overviewQuery.data;
  const projectId = agent.primaryProjectId ?? agent.projectIds[0] ?? null;
  const hasActiveWorker = (overview?.managedThreads ?? []).some(
    (thread) => thread.isChildWorker && ACTIVE_STATUSES.has(thread.status),
  );
  const status = agent.paused
    ? "paused"
    : summary.needsYouCount > 0
      ? "needs-you"
      : summary.workingItemCount > 0 || hasActiveWorker
        ? "working"
        : "idle";
  const statusLabel = {
    paused: gt`Paused`,
    "needs-you": gt`Waiting on you`,
    working: gt`Working`,
    idle: gt`Ready`,
  }[status];
  const jumpTo: JumpTo = (threadId) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  const needsYou = (detail?.items ?? []).filter((item) => item.status === "needs_you");
  const approvals = (overview?.managedThreads ?? []).filter((thread) => thread.hasPendingApproval);
  const labels: Record<AgentHomeTab, string> = {
    "needs-you": gt`Needs you`,
    work: gt`Work`,
    schedules: gt`Schedules`,
    memory: gt`Memory`,
  };
  const counts: Partial<Record<AgentHomeTab, number>> = {
    "needs-you": detail === null ? summary.needsYouCount : needsYou.length + approvals.length,
  };

  return (
    <>
      <header className="flex min-w-0 flex-col items-center gap-2 border-b border-border px-3 py-3 text-center">
        <span
          aria-hidden
          className={cn(
            "flex size-14 shrink-0 items-center justify-center rounded-2xl border border-border/80 shadow-xs",
            AGENT_ACCENT_STYLES[agent.avatar.accent].tile,
          )}
        >
          <AgentSprite
            sprite={resolveAgentSprite(agent.avatar)}
            size={44}
            activity={agentSpriteActivity(status)}
          />
        </span>
        <div className="flex max-w-full min-w-0 flex-col items-center gap-0.5">
          <div className="flex max-w-full min-w-0 items-center justify-center gap-1.5">
            <h2 className="min-w-0 truncate text-sm font-semibold">{agent.name}</h2>
            {agent.paused ? (
              <Badge variant="warning" size="sm">
                {gt`Paused`}
              </Badge>
            ) : null}
          </div>
          <p className="max-w-full truncate text-xs text-muted-foreground">
            {agent.role ? agent.role : statusLabel}
          </p>
        </div>
        <div className="flex max-w-full min-w-0 flex-wrap items-center justify-center gap-1">
          <Button
            size="xs"
            variant="outline"
            onClick={() => useRightPanelStore.getState().open(threadRef, "kanbanana")}
          >
            <Columns3Icon aria-hidden className="size-3.5" />
            {gt`Kanbanana`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => openFactoryHandoffDialog({ threadRef })}
          >
            <FactoryIcon aria-hidden className="size-3.5" />
            {gt`Factory`}
          </Button>
          <Button size="xs" variant="outline" onClick={() => setTab("memory")}>
            <BookOpenIcon aria-hidden className="size-3.5" />
            {gt`Soul`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => openEditAgentDialog({ environmentId, agentId: agent.id })}
          >
            <PencilIcon aria-hidden className="size-3.5" />
            {gt`Edit`}
          </Button>
        </div>
      </header>
      <div
        role="tablist"
        aria-label={gt`Agent Home sections`}
        className="flex min-w-0 flex-wrap gap-2 border-b border-border px-3 py-2"
        onKeyDown={(event) => {
          if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.nativeEvent.isComposing
          )
            return;
          const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
          const current = Array.from(buttons).findIndex((button) => button === event.target);
          const next =
            event.key === "ArrowRight"
              ? (current + 1) % TABS.length
              : event.key === "ArrowLeft"
                ? (current + TABS.length - 1) % TABS.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? TABS.length - 1
                    : -1;
          if (next < 0) return;
          event.preventDefault();
          const nextTab = TABS[next];
          if (nextTab !== undefined) setTab(nextTab);
          buttons[next]?.focus();
        }}
      >
        {TABS.map((id) => {
          const selected = id === tab;
          const count = counts[id];
          return (
            <button
              key={id}
              id={`${tabBaseId}-tab-${id}`}
              type="button"
              role="tab"
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              aria-controls={`${tabBaseId}-panel-${id}`}
              data-tab={id}
              className={cn(
                PILL_CLASS,
                PRESSABLE_CLASS,
                selected ? "bg-secondary text-foreground" : "text-muted-foreground",
              )}
              onClick={() => setTab(id)}
            >
              <span>{labels[id]}</span>
              {count !== undefined && count > 0 ? (
                <span className="font-mono text-warning-foreground tabular-nums">{count}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        id={`${tabBaseId}-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`${tabBaseId}-tab-${tab}`}
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden px-3 py-3"
      >
        {detail === null ? (
          detailQuery.error !== null ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              <T>Could not load this agent. Nothing was changed.</T>
            </p>
          ) : (
            <p role="status" aria-busy="true" className="text-xs text-muted-foreground">
              <T>Loading agent…</T>
            </p>
          )
        ) : tab === "needs-you" ? (
          <NeedsYouTab
            threadRef={threadRef}
            agentId={agent.id}
            primaryThreadId={agent.primaryThreadId}
            runtimeMode={agent.runtimeMode}
            items={needsYou}
            approvals={approvals}
            jumpTo={jumpTo}
          />
        ) : tab === "work" ? (
          <WorkTab
            threadRef={threadRef}
            agentId={agent.id}
            projectId={projectId}
            items={detail.items}
            threads={overview?.managedThreads ?? []}
            jumpTo={jumpTo}
          />
        ) : tab === "schedules" ? (
          <SchedulesTab tasks={overview?.scheduledTasks ?? []} />
        ) : (
          <MemoryTab threadRef={threadRef} detail={detail} />
        )}
      </div>
    </>
  );
}

function NeedsYouTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly agentId: PersistentAgentId;
  readonly primaryThreadId: PersistentAgentSummary["agent"]["primaryThreadId"];
  readonly runtimeMode: PersistentAgentSummary["agent"]["runtimeMode"];
  readonly items: ReadonlyArray<PersistentAgentItem>;
  readonly approvals: ReadonlyArray<PersistentAgentManagedThread>;
  readonly jumpTo: JumpTo;
}) {
  const gt = useGT();
  const { threadRef, agentId } = props;
  const targetThreadId = props.primaryThreadId ?? threadRef.threadId;
  const targetRef = scopeThreadRef(threadRef.environmentId, targetThreadId);
  const targetShell = useThreadShell(targetRef);
  const answerItem = useAtomCommand(agentCommands.answerItem, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [pendingDelivery, setPendingDelivery] = useState<{
    readonly item: PersistentAgentItem;
    readonly reply: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dispatchDecision = async (item: PersistentAgentItem, reply: string) => {
    const sent = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: targetThreadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          attachments: [],
          text: decisionMessage(item, reply),
        },
        runtimeMode: targetShell?.runtimeMode ?? props.runtimeMode,
        interactionMode: targetShell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
        createdAt: new Date().toISOString(),
      },
    });
    if (sent._tag === "Failure") {
      setPendingDelivery({ item, reply });
      setError(gt`Your answer was saved, but the agent could not be woken up.`);
      return;
    }
    setPendingDelivery(null);
    setError(null);
  };

  const answer = async (item: PersistentAgentItem, text: string) => {
    const reply = text.trim();
    if (reply.length === 0 || busyItemId !== null) return;
    setBusyItemId(item.id);
    setPendingDelivery(null);
    setError(null);
    const answered = await answerItem({
      environmentId: threadRef.environmentId,
      input: { agentId, itemId: item.id, answer: reply, nextStatus: "working" },
    });
    if (answered._tag === "Failure") {
      setError(gt`Could not save your answer to #${{ number: item.number }}.`);
      setBusyItemId(null);
      return;
    }
    await dispatchDecision(item, reply);
    setBusyItemId(null);
  };

  const retryDelivery = async () => {
    if (pendingDelivery === null || busyItemId !== null) return;
    setBusyItemId(pendingDelivery.item.id);
    setError(null);
    await dispatchDecision(pendingDelivery.item, pendingDelivery.reply);
    setBusyItemId(null);
  };

  const errorAlert =
    error !== null ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-2 text-xs text-destructive-foreground"
      >
        <span>{error}</span>
        {pendingDelivery !== null ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busyItemId !== null}
            onClick={() => void retryDelivery()}
          >
            <T>Retry send</T>
          </Button>
        ) : null}
      </div>
    ) : null;

  if (props.items.length === 0 && props.approvals.length === 0) {
    return (
      <>
        {errorAlert}
        <p className="text-xs text-muted-foreground">
          <T>Nothing needs you right now.</T>
        </p>
      </>
    );
  }
  return (
    <>
      {errorAlert}
      {props.items.length > 0 ? (
        <ul aria-label={gt`Questions`} className="flex min-w-0 flex-col gap-3">
          {props.items.map((item) => (
            <li key={item.id} className="min-w-0">
              <QuestionCard
                item={item}
                busy={busyItemId === item.id}
                disabled={busyItemId !== null}
                onAnswer={(text) => void answer(item, text)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {props.approvals.length > 0 ? (
        <section aria-label={gt`Waiting for approval`} className="flex min-w-0 flex-col gap-1">
          <h3 className={SECTION_HEADING_CLASS}>
            <T>Waiting for approval</T>
          </h3>
          <ul className="flex min-w-0 flex-col">
            {props.approvals.map((thread) => (
              <li key={thread.id} className="flex min-w-0 items-center gap-2 py-1 text-sm">
                <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={gt`Jump to ${{ title: thread.title }}`}
                  onClick={() => props.jumpTo(thread.id)}
                >
                  <T>Jump</T>
                  <ArrowUpRightIcon aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function QuestionCard(props: {
  readonly item: PersistentAgentItem;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onAnswer: (text: string) => void;
}) {
  const gt = useGT();
  const { item } = props;
  const [reply, setReply] = useState("");
  return (
    <article
      data-item={item.number}
      aria-label={gt`#${{ number: item.number }} ${{ title: item.title }}`}
      className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-card px-3 py-2"
    >
      <div className="flex min-w-0 items-baseline gap-2 text-sm">
        <span className="shrink-0 font-mono text-xs font-medium tabular-nums">#{item.number}</span>
        <span className="min-w-0 flex-1 font-medium break-words">{item.title}</span>
      </div>
      {item.question !== null ? (
        <p className="text-sm break-words text-foreground">{item.question}</p>
      ) : null}
      {item.choices.length > 0 ? (
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {item.choices.map((choice) => (
            <Button
              key={choice}
              size="xs"
              variant="outline"
              disabled={props.disabled}
              onClick={() => props.onAnswer(choice)}
            >
              {choice}
            </Button>
          ))}
        </div>
      ) : null}
      <form
        className="flex min-w-0 items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          props.onAnswer(reply);
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            size="sm"
            value={reply}
            aria-label={gt`Reply to #${{ number: item.number }}`}
            placeholder={gt`Or write your own answer`}
            onChange={(event) => setReply(event.target.value)}
          />
        </div>
        <Button type="submit" size="xs" disabled={props.disabled || reply.trim().length === 0}>
          {props.busy ? gt`Sending…` : gt`Send`}
        </Button>
      </form>
    </article>
  );
}

const WORK_GROUPS: ReadonlyArray<PersistentAgentItemStatus> = [
  "working",
  "waiting",
  "planned",
  "done",
];

function WorkTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly agentId: PersistentAgentId;
  readonly projectId: ProjectId | null;
  readonly items: ReadonlyArray<PersistentAgentItem>;
  readonly threads: ReadonlyArray<PersistentAgentManagedThread>;
  readonly jumpTo: JumpTo;
}) {
  const gt = useGT();
  const { threadRef, agentId, projectId } = props;
  const upsertItem = useAtomCommand(agentCommands.upsertItem, { reportFailure: false });
  const deleteItem = useAtomCommand(agentCommands.deleteItem, { reportFailure: false });
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groupLabels: Partial<Record<PersistentAgentItemStatus, string>> = {
    working: gt`Working`,
    waiting: gt`Waiting`,
    planned: gt`Planned`,
    done: gt`Done`,
  };

  const add = async () => {
    const trimmed = title.trim();
    if (trimmed.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    const result = await upsertItem({
      environmentId: threadRef.environmentId,
      input: {
        agentId,
        title: trimmed,
        description: description.trim().length > 0 ? description.trim() : null,
        status: "planned",
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(gt`Could not add the item.`);
      return;
    }
    setTitle("");
    setDescription("");
  };

  const move = async (item: PersistentAgentItem, status: PersistentAgentItemStatus) => {
    setError(null);
    const result = await upsertItem({
      environmentId: threadRef.environmentId,
      input: { agentId, itemId: item.id, status },
    });
    if (result._tag === "Failure") setError(gt`Could not update #${{ number: item.number }}.`);
  };

  const remove = async (item: PersistentAgentItem) => {
    setError(null);
    const result = await deleteItem({
      environmentId: threadRef.environmentId,
      input: { agentId, itemId: item.id },
    });
    if (result._tag === "Failure") setError(gt`Could not remove #${{ number: item.number }}.`);
  };

  return (
    <>
      <form
        aria-label={gt`Add item`}
        className="flex min-w-0 flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <Input
          size="sm"
          value={title}
          aria-label={gt`New item title`}
          placeholder={gt`+ Add item`}
          onChange={(event) => setTitle(event.target.value)}
        />
        {title.trim().length > 0 ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <Input
                size="sm"
                value={description}
                aria-label={gt`New item description`}
                placeholder={gt`Description (optional)`}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            <Button type="submit" size="xs" disabled={busy}>
              {busy ? gt`Adding…` : gt`Add`}
            </Button>
          </div>
        ) : null}
      </form>
      {error !== null ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {WORK_GROUPS.map((status) => {
        const items = props.items.filter((item) => item.status === status);
        if (items.length === 0) return null;
        return (
          <section
            key={status}
            data-group={status}
            aria-label={groupLabels[status]}
            className="flex min-w-0 flex-col gap-1"
          >
            <h3 className={SECTION_HEADING_CLASS}>
              {groupLabels[status]} <span className="font-mono tabular-nums">{items.length}</span>
            </h3>
            <ul className="flex min-w-0 flex-col">
              {items.map((item) => (
                <li
                  key={item.id}
                  data-item={item.number}
                  className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1 text-sm"
                >
                  <span className="shrink-0 font-mono text-xs font-medium tabular-nums">
                    #{item.number}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  <span className="ms-auto flex shrink-0 items-center gap-0.5">
                    {status !== "working" ? (
                      <Button size="xs" variant="ghost" onClick={() => void move(item, "working")}>
                        {gt`Start`}
                      </Button>
                    ) : null}
                    {status !== "waiting" && status !== "done" ? (
                      <Button size="xs" variant="ghost" onClick={() => void move(item, "waiting")}>
                        {gt`Wait`}
                      </Button>
                    ) : null}
                    {status !== "done" ? (
                      <Button size="xs" variant="ghost" onClick={() => void move(item, "done")}>
                        {gt`Done`}
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="ghost-destructive"
                      aria-label={gt`Remove #${{ number: item.number }}`}
                      onClick={() => void remove(item)}
                    >
                      {gt`Remove`}
                    </Button>
                  </span>
                  {status === "waiting" && item.waitReason !== null ? (
                    <span className="w-full text-xs text-muted-foreground">{item.waitReason}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section aria-label={gt`Threads`} className="flex min-w-0 flex-col gap-1">
        <h3 className={SECTION_HEADING_CLASS}>
          <T>Threads</T>
        </h3>
        {props.threads.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No threads yet.</T>
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col">
            {props.threads.map((thread) => (
              <li key={thread.id} className="min-w-0">
                <ManagedThreadRow thread={thread} onJump={() => props.jumpTo(thread.id)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label={gt`Lanes and pipelines`} className="flex min-w-0 flex-col gap-1.5">
        <h3 className={SECTION_HEADING_CLASS}>
          <T>Lanes and pipelines</T>
        </h3>
        <div className="flex min-w-0 flex-wrap gap-1.5">
          <Button
            size="xs"
            variant="outline"
            onClick={() => useRightPanelStore.getState().open(threadRef, "kanbanana")}
          >
            <Columns3Icon aria-hidden className="size-3.5" />
            {gt`Open Kanbanana board`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => openFactoryHandoffDialog({ threadRef })}
          >
            <FactoryIcon aria-hidden className="size-3.5" />
            {gt`Factory handoff`}
          </Button>
          {projectId !== null ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                openCouncilLaunchDialog({ environmentId: threadRef.environmentId, projectId })
              }
            >
              <UsersIcon aria-hidden className="size-3.5" />
              {gt`Start Council`}
            </Button>
          ) : null}
        </div>
      </section>
    </>
  );
}

function ManagedThreadRow(props: {
  readonly thread: PersistentAgentManagedThread;
  readonly onJump: () => void;
}) {
  const gt = useGT();
  const { thread } = props;
  const tone = ACTIVE_STATUSES.has(thread.status)
    ? "active"
    : FAILED_STATUSES.has(thread.status)
      ? "failed"
      : "done";
  return (
    <button
      type="button"
      data-thread={thread.id}
      aria-label={gt`Jump to ${{ title: thread.title }}`}
      className={cn(
        "flex w-full min-w-0 flex-col gap-0.5 rounded-sm px-1 py-1.5 text-left text-sm",
        PRESSABLE_CLASS,
      )}
      onClick={props.onJump}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{thread.title}</span>
        {thread.isAgentChat ? (
          <Badge variant="info" size="sm">
            {gt`Agent chat`}
          </Badge>
        ) : thread.isChildWorker ? (
          <Badge variant="secondary" size="sm">
            {gt`Worker`}
          </Badge>
        ) : null}
        <span className={cn(PILL_CLASS, "shrink-0 py-0")}>
          <span
            aria-hidden
            data-tone={tone}
            className={cn(
              "size-[7px] shrink-0 rounded-full",
              tone === "active"
                ? "bg-warning"
                : tone === "failed"
                  ? "bg-destructive"
                  : "bg-success",
            )}
          />
          <span>{thread.status}</span>
        </span>
      </span>
      <span className="flex w-full min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{thread.model}</span>
        {thread.branch !== null ? (
          <span className="min-w-0 truncate font-mono">{thread.branch}</span>
        ) : null}
      </span>
    </button>
  );
}

function SchedulesTab(props: { readonly tasks: PersistentAgentOverview["scheduledTasks"] }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [now] = useState(() => Date.now());
  return (
    <>
      {props.tasks.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No scheduled tasks for this agent.</T>
        </p>
      ) : (
        <ul aria-label={gt`Scheduled tasks`} className="flex min-w-0 flex-col">
          {props.tasks.map((task) => (
            <li
              key={task.id}
              data-task={task.id}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5 text-sm"
            >
              <span className="min-w-0 flex-1 truncate">{task.name}</span>
              {task.enabled ? (
                <Badge variant="success" size="sm">
                  {gt`Enabled`}
                </Badge>
              ) : (
                <Badge variant="secondary" size="sm">
                  {gt`Paused`}
                </Badge>
              )}
              <span className="w-full text-xs text-muted-foreground tabular-nums">
                {task.nextRunAt !== null && task.enabled
                  ? gt`Next run ${{
                      when: formatUpcomingTimestamp(
                        task.nextRunAt,
                        timestampFormat,
                        now,
                        undefined,
                        m,
                      ),
                    }}`
                  : gt`Not scheduled to run`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button
          size="xs"
          variant="outline"
          onClick={() => void navigate({ to: "/settings/scheduled-tasks" })}
        >
          <T>Manage scheduled tasks</T>
          <ArrowUpRightIcon aria-hidden />
        </Button>
      </div>
    </>
  );
}

function memoryFacts(memory: string): ReadonlyArray<string> {
  return memory
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- ") && line.length > 2)
    .map((line) => line.slice(2).trim());
}

function isSafeTopic(topic: string): boolean {
  return PERSISTENT_AGENT_TOPIC_PATTERN.test(topic) && !topic.includes("..");
}

function MemoryTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly detail: PersistentAgentDetail;
}) {
  const gt = useGT();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { threadRef, detail } = props;
  const environmentId = threadRef.environmentId;
  const agentId = detail.agent.id;
  const writeSoul = useAtomCommand(agentCommands.writeSoul, { reportFailure: false });
  const mutateMemory = useAtomCommand(agentCommands.mutateMemory, { reportFailure: false });
  const writeTopic = useAtomCommand(agentCommands.writeTopic, { reportFailure: false });
  const [soulDraft, setSoulDraft] = useState<string | null>(null);
  const [fact, setFact] = useState("");
  const [rawMemory, setRawMemory] = useState<string | null>(null);
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [topicDraft, setTopicDraft] = useState<{
    readonly topic: string;
    readonly text: string;
  } | null>(null);
  const [newTopic, setNewTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const topicQuery = useEnvironmentQuery(
    selectedTopic === null
      ? null
      : agentsReadTopicAtom({ environmentId, input: { agentId, topic: selectedTopic } }),
  );
  const facts = memoryFacts(detail.memory);
  const newTopicStem = newTopic.trim().replace(/\.md$/, "");
  const newTopicInvalid = newTopicStem.length > 0 && !isSafeTopic(newTopicStem);
  const activeTopicDraft =
    topicDraft !== null && topicDraft.topic === selectedTopic ? topicDraft.text : null;
  const topicContent = activeTopicDraft ?? topicQuery.data?.content ?? "";

  const run = async (
    command: () => Promise<{ readonly _tag: string }>,
    failure: string,
  ): Promise<boolean> => {
    setBusy(true);
    setError(null);
    const result = await command();
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failure);
      return false;
    }
    return true;
  };

  const saveSoul = async () => {
    if (soulDraft === null) return;
    const saved = await run(
      () => writeSoul({ environmentId, input: { agentId, soul: soulDraft } }),
      gt`Could not save SOUL.md.`,
    );
    if (saved) setSoulDraft(null);
  };

  const remember = async () => {
    const text = fact.trim();
    if (text.length === 0) return;
    const saved = await run(
      () =>
        mutateMemory({
          environmentId,
          input: { agentId, mode: "append", lines: [text], author: "user" },
        }),
      gt`Could not save to MEMORY.md.`,
    );
    if (saved) setFact("");
  };

  const forget = (line: string) =>
    void run(
      () =>
        mutateMemory({
          environmentId,
          input: { agentId, mode: "remove", lines: [line], author: "user" },
        }),
      gt`Could not forget that fact.`,
    );

  const saveRawMemory = async () => {
    if (rawMemory === null) return;
    const saved = await run(
      () =>
        mutateMemory({
          environmentId,
          input: { agentId, mode: "replace", text: rawMemory, author: "user" },
        }),
      gt`Could not save MEMORY.md.`,
    );
    if (saved) setRawMemory(null);
  };

  const saveTopic = async () => {
    if (topicDraft === null || topicDraft.topic !== selectedTopic) return;
    const submitted = topicDraft;
    const saved = await run(
      () =>
        writeTopic({
          environmentId,
          input: { agentId, topic: submitted.topic, content: submitted.text },
        }),
      gt`Could not save the topic.`,
    );
    if (saved) {
      setTopicDraft((current) =>
        current !== null && current.topic === submitted.topic && current.text === submitted.text
          ? null
          : current,
      );
    }
  };

  const createTopic = async () => {
    if (newTopicStem.length === 0 || newTopicInvalid) return;
    if (detail.topics.includes(newTopicStem)) {
      setNewTopic("");
      setTopicDraft(null);
      setSelectedTopic(newTopicStem);
      return;
    }
    const targetTopic = newTopicStem;
    const saved = await run(
      () =>
        writeTopic({
          environmentId,
          input: { agentId, topic: targetTopic, content: `# ${targetTopic}\n` },
        }),
      gt`Could not create the topic.`,
    );
    if (saved) {
      setNewTopic("");
      setTopicDraft(null);
      setSelectedTopic(targetTopic);
    }
  };

  const selectTopic = (topic: string) => {
    setTopicDraft(null);
    setSelectedTopic(topic === selectedTopic ? null : topic);
  };

  return (
    <>
      {error !== null ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <section aria-label={gt`Soul`} className="flex min-w-0 flex-col gap-1.5">
        <h3 className={cn(SECTION_HEADING_CLASS, "font-mono")}>{SOUL_FILE}</h3>
        <Textarea
          value={soulDraft ?? detail.soul}
          aria-label={gt`SOUL.md`}
          rows={6}
          onChange={(event) => setSoulDraft(event.target.value)}
        />
        <div className="flex items-center gap-1.5">
          <Button size="xs" disabled={busy || soulDraft === null} onClick={() => void saveSoul()}>
            <T>Save soul</T>
          </Button>
          {soulDraft !== null ? (
            <Button size="xs" variant="ghost" onClick={() => setSoulDraft(null)}>
              <T>Discard</T>
            </Button>
          ) : null}
        </div>
      </section>

      <section aria-label={gt`Memory`} className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className={cn(SECTION_HEADING_CLASS, "font-mono")}>{MEMORY_FILE}</h3>
          <span className="ms-auto">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setRawMemory(rawMemory === null ? detail.memory : null)}
            >
              {rawMemory === null ? gt`Edit raw` : gt`Cancel`}
            </Button>
          </span>
        </div>
        {rawMemory !== null ? (
          <>
            <Textarea
              value={rawMemory}
              aria-label={gt`MEMORY.md`}
              rows={8}
              onChange={(event) => setRawMemory(event.target.value)}
            />
            <div>
              <Button size="xs" disabled={busy} onClick={() => void saveRawMemory()}>
                <T>Save memory</T>
              </Button>
            </div>
          </>
        ) : (
          <>
            <form
              className="flex min-w-0 items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                void remember();
              }}
            >
              <div className="min-w-0 flex-1">
                <Input
                  size="sm"
                  value={fact}
                  aria-label={gt`New fact to remember`}
                  placeholder={gt`+ Remember`}
                  onChange={(event) => setFact(event.target.value)}
                />
              </div>
              <Button type="submit" size="xs" disabled={busy || fact.trim().length === 0}>
                <T>Remember</T>
              </Button>
            </form>
            {facts.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No facts remembered yet.</T>
              </p>
            ) : (
              <ul aria-label={gt`Remembered facts`} className="flex min-w-0 flex-col">
                {facts.map((line) => (
                  <li key={line} className="flex min-w-0 items-start gap-2 py-0.5 text-sm">
                    <span aria-hidden className="text-muted-foreground">
                      •
                    </span>
                    <span className="min-w-0 flex-1 break-words">{line}</span>
                    <Button
                      size="xs"
                      variant="ghost-destructive"
                      disabled={busy}
                      aria-label={gt`Forget: ${{ fact: line }}`}
                      onClick={() => forget(line)}
                    >
                      <T>Forget</T>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section aria-label={gt`Topics`} className="flex min-w-0 flex-col gap-1.5">
        <h3 className={SECTION_HEADING_CLASS}>
          <T>Topics</T>
        </h3>
        {detail.topics.length > 0 ? (
          <div className="flex min-w-0 flex-wrap gap-1.5">
            {detail.topics.map((topic) => (
              <button
                key={topic}
                type="button"
                aria-pressed={topic === selectedTopic}
                data-topic={topic}
                className={cn(
                  PILL_CLASS,
                  PRESSABLE_CLASS,
                  "font-mono",
                  topic === selectedTopic
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground",
                )}
                onClick={() => selectTopic(topic)}
              >
                {topic}.md
              </button>
            ))}
          </div>
        ) : null}
        {selectedTopic !== null ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            {topicQuery.data === null && activeTopicDraft === null ? (
              <p role="status" className="text-xs text-muted-foreground">
                {topicQuery.error !== null ? gt`Could not read the topic.` : gt`Loading topic…`}
              </p>
            ) : (
              <>
                <Textarea
                  value={topicContent}
                  aria-label={gt`Topic ${{ topic: selectedTopic }}`}
                  rows={8}
                  onChange={(event) =>
                    setTopicDraft(
                      selectedTopic === null
                        ? null
                        : { topic: selectedTopic, text: event.target.value },
                    )
                  }
                />
                <div>
                  <Button
                    size="xs"
                    disabled={busy || activeTopicDraft === null}
                    onClick={() => void saveTopic()}
                  >
                    <T>Save topic</T>
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : null}
        <form
          className="flex min-w-0 flex-col gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            void createTopic();
          }}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <Input
                size="sm"
                value={newTopic}
                aria-label={gt`New topic name`}
                aria-invalid={newTopicInvalid || undefined}
                placeholder={gt`+ New topic`}
                onChange={(event) => setNewTopic(event.target.value)}
              />
            </div>
            <Button
              type="submit"
              size="xs"
              variant="outline"
              disabled={busy || newTopicStem.length === 0 || newTopicInvalid}
            >
              <T>Create</T>
            </Button>
          </div>
          {newTopicInvalid ? (
            <p className="text-xs text-destructive-foreground">
              <T>Use lowercase letters, numbers, dots, dashes or underscores.</T>
            </p>
          ) : null}
        </form>
      </section>

      {detail.recentMemoryHistory.length > 0 ? (
        <section aria-label={gt`Recent memory changes`} className="flex min-w-0 flex-col gap-1">
          <h3 className={SECTION_HEADING_CLASS}>
            <T>Recent memory changes</T>
          </h3>
          <ul className="flex min-w-0 flex-col gap-1.5">
            {detail.recentMemoryHistory.map((entry) => (
              <li
                key={`${entry.timestamp}:${entry.author}`}
                className="flex min-w-0 flex-col gap-0.5 text-xs"
              >
                <span className="text-muted-foreground tabular-nums">
                  {entry.author === "agent" ? gt`Agent` : gt`You`} ·{" "}
                  {formatDateTimeTimestamp(entry.timestamp, timestampFormat)}
                </span>
                {entry.added.map((line) => (
                  <span key={`+${line}`} className="min-w-0 break-words text-success-foreground">
                    + {line}
                  </span>
                ))}
                {entry.removed.map((line) => (
                  <span
                    key={`-${line}`}
                    className="min-w-0 break-words text-destructive-foreground"
                  >
                    − {line}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
