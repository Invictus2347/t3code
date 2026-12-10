import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  FactoryKanbananaBoard,
  FactoryKanbananaBucket,
  FactoryKanbananaIssueSummary,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useQuietThreadShells } from "~/state/entities";
import { factoryKanbananaBoard } from "~/state/factory";
import { useEnvironmentQuery } from "~/state/query";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import {
  findBuildThread,
  KANBANANA_FILTERS,
  type KanbananaFilter,
  kanbananaPanelState,
  latestDiscussion,
  matchesKanbananaFilter,
} from "./kanbananaPanel";

const KANBANANA_HOST = "127.0.0.1:4477";
const PILL_CLASS =
  "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs";
/** Inset so the ring stays inside rows that touch the panel edge. */
const PRESSABLE_CLASS =
  "transition-colors duration-150 ease-out hover:bg-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 motion-reduce:duration-0";
const SKELETON_ROWS = [0, 1, 2, 3, 4];

type JumpToThread = (identifier: string) => (() => void) | null;

/** A slim view of the factory's Kanbanana board beside the lead thread. */
export function KanbananaRightPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigate = useNavigate();
  const shells = useQuietThreadShells();
  const query = useEnvironmentQuery(
    factoryKanbananaBoard({ environmentId: threadRef.environmentId, input: {} }),
  );
  const [filter, setFilter] = useState<KanbananaFilter>("all");
  const state = kanbananaPanelState(query.data, query.error !== null);

  const jumpTo: JumpToThread = (identifier) => {
    const shell = findBuildThread(shells, threadRef.environmentId, identifier);
    if (shell === null) return null;
    return () =>
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(shell.environmentId, shell.id)),
      });
  };

  return (
    <section
      aria-label={gt("Kanbanana board")}
      className="flex h-full min-h-0 min-w-0 flex-col bg-background text-foreground"
    >
      <header className="flex min-w-0 items-center gap-2 border-b border-border px-3 py-2">
        <h2 className="shrink-0 text-sm font-semibold">
          <T>Kanbanana</T>
        </h2>
        {state.kind === "populated" && state.board.teamName !== null ? (
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
            {state.board.teamName}
          </span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center">
          {state.kind === "loading" ? null : <StatusPill online={state.kind !== "error"} />}
        </span>
      </header>
      {state.kind === "loading" ? (
        <LoadingRows />
      ) : state.kind === "error" ? (
        <ErrorState retrying={query.isPending} onRetry={query.refresh} />
      ) : state.kind === "empty" ? (
        <EmptyState />
      ) : (
        <Populated board={state.board} filter={filter} onFilter={setFilter} jumpTo={jumpTo} />
      )}
    </section>
  );
}

function StatusPill({ online }: { readonly online: boolean }) {
  const gt = useGT();
  return (
    <span
      role="status"
      data-state={online ? "ready" : "offline"}
      aria-label={
        online ? gt("Kanbanana ready at {host}", { host: KANBANANA_HOST }) : gt("Kanbanana offline")
      }
      className={PILL_CLASS}
    >
      <span
        aria-hidden
        className={cn(
          "size-[7px] shrink-0 rounded-full",
          online ? "bg-success" : "bg-muted-foreground/60",
        )}
      />
      <span>{online ? gt("ready") : gt("offline")}</span>
      {online ? (
        <span className="hidden font-mono tabular-nums text-muted-foreground sm:inline">
          {KANBANANA_HOST}
        </span>
      ) : null}
    </span>
  );
}

function LoadingRows() {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={gt("Loading Kanbanana board")}
      className="flex min-w-0 flex-col gap-2 px-3 py-3"
    >
      <div className="flex gap-2">
        {KANBANANA_FILTERS.map((id) => (
          <div key={id} className="h-5 w-12 rounded-full bg-muted-foreground/15" />
        ))}
      </div>
      {SKELETON_ROWS.map((row) => (
        <div key={row} data-skeleton className="flex min-w-0 items-center gap-2 py-1.75">
          <div className="h-3 w-12 shrink-0 rounded-sm bg-muted-foreground/15" />
          <div className="h-3 min-w-0 flex-1 rounded-sm bg-muted-foreground/15" />
        </div>
      ))}
    </div>
  );
}

function ErrorState(props: { readonly retrying: boolean; readonly onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex min-w-0 flex-col items-start gap-2 px-3 py-3 text-sm motion-reduce:[&_button]:duration-0"
    >
      <p className="font-medium">
        <T>Can't reach Kanbanana</T>
      </p>
      <p className="text-xs text-muted-foreground">
        <T>The board is offline or the request failed. Nothing was changed.</T>
      </p>
      <Button size="xs" variant="outline" disabled={props.retrying} onClick={props.onRetry}>
        {props.retrying ? <T>Retrying…</T> : <T>Retry</T>}
      </Button>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-3 py-3 text-sm">
      <p className="font-medium">
        <T>No tickets yet</T>
      </p>
      <p className="text-xs text-muted-foreground">
        <T>Tickets show up here once a build handoff publishes them.</T>
      </p>
    </div>
  );
}

function Populated(props: {
  readonly board: FactoryKanbananaBoard;
  readonly filter: KanbananaFilter;
  readonly onFilter: (filter: KanbananaFilter) => void;
  readonly jumpTo: JumpToThread;
}) {
  const gt = useGT();
  const { board, filter } = props;
  const labels: Record<KanbananaFilter, string> = {
    all: gt("All"),
    active: gt("Active"),
    blocked: gt("Blocked"),
    done: gt("Done"),
  };
  const visible = board.issues.filter((issue) => matchesKanbananaFilter(issue, filter));
  const discussion = latestDiscussion(board.issues);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        role="group"
        aria-label={gt("Filter tickets")}
        className="flex min-w-0 flex-wrap gap-2 border-b border-border px-3 py-2"
      >
        {KANBANANA_FILTERS.map((id) => {
          const count = board.issues.filter((issue) => matchesKanbananaFilter(issue, id)).length;
          const pressed = id === filter;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={pressed}
              data-filter={id}
              className={cn(
                PILL_CLASS,
                PRESSABLE_CLASS,
                pressed ? "bg-secondary text-foreground" : "text-muted-foreground",
              )}
              onClick={() => props.onFilter(id)}
            >
              <span>{labels[id]}</span>
              <span
                className={cn(
                  "font-mono tabular-nums",
                  id === "blocked" && count > 0 ? "text-destructive-foreground" : "",
                )}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        {visible.length === 0 ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">
            {gt("No {filter} tickets.", { filter: labels[filter].toLowerCase() })}
          </p>
        ) : (
          <ul aria-label={gt("Tickets")} className="flex min-w-0 flex-col py-1">
            {visible.map((issue) => (
              <li key={issue.id} className="min-w-0">
                <TicketRow issue={issue} onOpen={props.jumpTo(issue.identifier)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {discussion !== null ? (
        <DiscussionSnippet
          identifier={discussion.issue.identifier}
          author={discussion.comment.authorName}
          body={discussion.comment.body}
          onOpen={props.jumpTo(discussion.issue.identifier)}
        />
      ) : null}
    </div>
  );
}

function bucketLabel(bucket: FactoryKanbananaBucket, gt: ReturnType<typeof useGT>): string {
  switch (bucket) {
    case "backlog":
      return gt("Backlog");
    case "blocked":
      return gt("Blocked");
    case "active":
      return gt("Active");
    case "review":
      return gt("Review");
    case "done":
      return gt("Done");
  }
}

function TicketRow(props: {
  readonly issue: FactoryKanbananaIssueSummary;
  readonly onOpen: (() => void) | null;
}) {
  const gt = useGT();
  const { issue, onOpen } = props;
  const blocked = issue.blockerIdentifiers.length > 0;
  const content = (
    <>
      <span className="shrink-0 font-mono text-xs font-medium tabular-nums">
        {issue.identifier}
      </span>
      <span className="min-w-0 flex-1 truncate">{issue.title}</span>
      <span
        className={cn(
          "max-w-1/2 shrink-0 truncate text-xs",
          blocked ? "text-destructive-foreground" : "text-muted-foreground",
        )}
      >
        {blocked
          ? gt("Blocked: {keys}", { keys: issue.blockerIdentifiers.join(", ") })
          : bucketLabel(issue.bucket, gt)}
      </span>
    </>
  );
  const rowClass = "flex w-full min-w-0 items-center gap-2 px-3 py-1.75 text-left text-sm";
  if (onOpen === null) {
    return (
      <div data-ticket={issue.identifier} className={rowClass}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-ticket={issue.identifier}
      aria-label={gt("Open build thread for {ticket}: {title}", {
        ticket: issue.identifier,
        title: issue.title,
      })}
      className={cn(rowClass, PRESSABLE_CLASS)}
      onClick={onOpen}
    >
      {content}
    </button>
  );
}

function DiscussionSnippet(props: {
  readonly identifier: string;
  readonly author: string;
  readonly body: string;
  readonly onOpen: (() => void) | null;
}) {
  const gt = useGT();
  return (
    <section
      aria-label={gt("Recent discussion")}
      className="flex min-w-0 flex-col gap-1 border-t border-border bg-card px-3 py-2 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 font-mono font-medium tabular-nums">{props.identifier}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{props.author}</span>
        {props.onOpen !== null ? (
          <button
            type="button"
            aria-label={gt("Open build thread for {ticket}", { ticket: props.identifier })}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-sm px-1 py-0.5",
              PRESSABLE_CLASS,
            )}
            onClick={props.onOpen}
          >
            <T>Open thread</T>
            <ArrowUpRightIcon aria-hidden className="size-3" />
          </button>
        ) : null}
      </div>
      <p className="line-clamp-2 min-w-0 break-words text-foreground">{props.body}</p>
    </section>
  );
}
