import type {
  EnvironmentId,
  FactoryKanbananaBoard,
  FactoryKanbananaIssueSummary,
} from "@t3tools/contracts";

import { councilChildLabel } from "../council/councilLaunch";

/** Fired by the council strip's Board button; the root host opens the panel for its thread. */
export const OPEN_KANBANANA_PANEL_EVENT = "t3:open-kanbanana-panel";

export const KANBANANA_FILTERS = ["all", "active", "blocked", "done"] as const;
export type KanbananaFilter = (typeof KANBANANA_FILTERS)[number];

/** Review sits under Active: both are tickets someone is working on. */
export function matchesKanbananaFilter(
  issue: FactoryKanbananaIssueSummary,
  filter: KanbananaFilter,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "active":
      return issue.bucket === "active" || issue.bucket === "review";
    case "blocked":
      return issue.bucket === "blocked";
    case "done":
      return issue.bucket === "done";
  }
}

export type KanbananaPanelState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "empty" }
  | { readonly kind: "populated"; readonly board: FactoryKanbananaBoard };

/**
 * An unreachable board reads as an error: the panel never shows the server's reason. A failed
 * refresh is an error too, even though the query still holds the last board: stale rows would
 * read as live.
 */
export function kanbananaPanelState(
  board: FactoryKanbananaBoard | null,
  failed: boolean,
): KanbananaPanelState {
  if (failed) return { kind: "error" };
  if (board === null) return { kind: "loading" };
  if (!board.reachable) return { kind: "error" };
  if (board.issues.length === 0) return { kind: "empty" };
  return { kind: "populated", board };
}

export interface ThreadTitleShell {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly title: string;
}

/**
 * The thread building a ticket, named "Build · <KAN-n> · <seat> · …" by the factory. The ticket
 * PM thread wins over its seats because it owns the ticket's whole run.
 */
export function findBuildThread<T extends ThreadTitleShell>(
  shells: ReadonlyArray<T>,
  environmentId: EnvironmentId,
  identifier: string,
): T | null {
  let fallback: T | null = null;
  for (const shell of shells) {
    if (shell.environmentId !== environmentId) continue;
    const label = councilChildLabel(shell.title);
    if (label?.kind !== "build" || label.ticket !== identifier) continue;
    if (label.seat === "ticket-pm") return shell;
    fallback ??= shell;
  }
  return fallback;
}

const AGENT_ROLES = ["critic", "builder", "verifier"] as const;
export type KanbananaAgentRole = (typeof AGENT_ROLES)[number];

export interface KanbananaDiscussion {
  readonly issue: FactoryKanbananaIssueSummary;
  readonly comment: NonNullable<FactoryKanbananaIssueSummary["latestComment"]>;
  readonly role: KanbananaAgentRole | null;
}

function agentRole(authorName: string): KanbananaAgentRole | null {
  const name = authorName.toLowerCase();
  return AGENT_ROLES.find((role) => name.includes(role)) ?? null;
}

/** The newest comment by a critic, builder or verifier seat, else the newest comment at all. */
export function latestDiscussion(
  issues: ReadonlyArray<FactoryKanbananaIssueSummary>,
): KanbananaDiscussion | null {
  let newestAgent: KanbananaDiscussion | null = null;
  let newestAny: KanbananaDiscussion | null = null;
  for (const issue of issues) {
    const comment = issue.latestComment;
    if (comment === null) continue;
    const candidate = { issue, comment, role: agentRole(comment.authorName) };
    if (newestAny === null || comment.createdAt > newestAny.comment.createdAt) {
      newestAny = candidate;
    }
    if (
      candidate.role !== null &&
      (newestAgent === null || comment.createdAt > newestAgent.comment.createdAt)
    ) {
      newestAgent = candidate;
    }
  }
  return newestAgent ?? newestAny;
}
