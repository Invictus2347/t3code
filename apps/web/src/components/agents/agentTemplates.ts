import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  PersistentAgentAccent,
  PersistentAgentRecord,
  PersistentAgentSummary,
  ThreadId,
} from "@t3tools/contracts";

export const AGENT_AVATAR_EMOJIS = [
  "🧭",
  "🚢",
  "🐞",
  "🧪",
  "✨",
  "🤖",
  "🦉",
  "⚡",
  "🛠️",
  "📋",
] as const;

export const AGENT_ACCENT_STYLES: Record<
  PersistentAgentAccent,
  { readonly tile: string; readonly badge: string; readonly ring: string }
> = {
  slate: { tile: "bg-muted text-foreground", badge: "bg-muted text-foreground", ring: "ring-ring" },
  blue: {
    tile: "bg-primary/15 text-primary",
    badge: "bg-primary/15 text-primary",
    ring: "ring-primary",
  },
  emerald: {
    tile: "bg-success/15 text-success",
    badge: "bg-success/15 text-success",
    ring: "ring-success",
  },
  amber: {
    tile: "bg-warning/15 text-warning",
    badge: "bg-warning/15 text-warning",
    ring: "ring-warning",
  },
  violet: {
    tile: "bg-accent text-accent-foreground",
    badge: "bg-accent text-accent-foreground",
    ring: "ring-accent-foreground",
  },
  rose: {
    tile: "bg-destructive/15 text-destructive",
    badge: "bg-destructive/15 text-destructive",
    ring: "ring-destructive",
  },
};

function agentThreadIds(agent: PersistentAgentRecord): ReadonlySet<ThreadId> {
  const ids = new Set(agent.threadIds);
  if (agent.primaryThreadId !== null) ids.add(agent.primaryThreadId);
  return ids;
}

export function findAgentForThread(
  summaries: ReadonlyArray<PersistentAgentSummary>,
  threadId: ThreadId,
): PersistentAgentSummary | null {
  return summaries.find((summary) => agentThreadIds(summary.agent).has(threadId)) ?? null;
}

export function collectAgentOwnedThreadKeys(
  environmentId: EnvironmentId,
  summaries: ReadonlyArray<PersistentAgentSummary>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const summary of summaries) {
    for (const threadId of agentThreadIds(summary.agent)) {
      keys.add(scopedThreadKey(scopeThreadRef(environmentId, threadId)));
    }
  }
  return keys;
}

/** Workers an agent's chats spawned: any live thread whose parent is one of those chats. */
export function collectAgentChildWorkers<
  S extends Pick<OrchestrationV2ThreadShell, "lineage"> & { readonly deletedAt: unknown },
>(agent: PersistentAgentRecord, shells: ReadonlyArray<S>): ReadonlyArray<S> {
  const chats = agentThreadIds(agent);
  return shells.filter(
    (shell) =>
      shell.deletedAt === null &&
      shell.lineage.parentThreadId !== null &&
      chats.has(shell.lineage.parentThreadId),
  );
}

const ACTIVE_WORKER_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

export function isAgentWorkerActive(worker: Pick<OrchestrationV2ThreadShell, "status">): boolean {
  return ACTIVE_WORKER_STATUSES.has(worker.status);
}

export function agentLiveStatus(
  summary: PersistentAgentSummary,
  workers: ReadonlyArray<Pick<OrchestrationV2ThreadShell, "status">>,
): "paused" | "needs-you" | "working" | "idle" {
  if (summary.agent.paused) return "paused";
  if (summary.needsYouCount > 0) return "needs-you";
  if (summary.workingItemCount > 0 || workers.some(isAgentWorkerActive)) return "working";
  return "idle";
}
