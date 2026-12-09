import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  FactoryKanbananaBoard,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
  ServerProvider,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { SquareKanbanIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { useThreadRelationshipShells } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { factoryKanbananaBoard } from "~/state/factory";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { councilChildLabel, type CouncilChildLabel } from "./councilLaunch";

const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const ACTIVE_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);
const FAILED_STATUSES = new Set(["failed", "interrupted", "cancelled", "rolled_back"]);
const CHIP_CLASS =
  "flex min-w-0 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-2 py-0.5 text-xs";
const PRESSABLE_CLASS =
  "transition-colors duration-150 ease-out hover:bg-accent focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:duration-0";

/** Fired for the right panel host, which owns the Kanbanana surface. */
const OPEN_KANBANANA_PANEL_EVENT = "t3:open-kanbanana-panel";

/** Council seats, factory builds and integration threads a lead started, plus the board they feed. */
export function CouncilStrip({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const shells = useThreadRelationshipShells(threadRef);
  const children = shells.flatMap((shell) => {
    if (shell.id === threadRef.threadId) return [];
    const label = councilChildLabel(shell.title);
    return label === null ? [] : [{ shell, label }];
  });
  if (children.length === 0) return null;
  const isFactoryRun = children.some(({ label }) => label.kind !== "council");
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
      {children.map(({ shell, label }) => (
        <CouncilChildChip key={shell.id} threadRef={threadRef} shell={shell} label={label} />
      ))}
      {isFactoryRun ? <KanbananaSummary threadRef={threadRef} /> : null}
    </div>
  );
}

function CouncilChildChip(props: {
  readonly threadRef: ScopedThreadRef;
  readonly shell: OrchestrationV2ThreadShell;
  readonly label: CouncilChildLabel;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(props.threadRef.environmentId) ?? EMPTY_PROVIDERS;
  const entries = deriveProviderInstanceEntries(providers);
  const { shell, label } = props;
  const entry = entries.find((candidate) => candidate.instanceId === shell.providerInstanceId);
  const model = entry?.models.find((candidate) => candidate.slug === shell.modelSelection.model);
  const effort = shell.modelSelection.options?.find((option) =>
    ["effort", "reasoningEffort", "reasoning_effort", "thought_level"].includes(option.id),
  )?.value;
  const status = String(shell.status);
  const tone = ACTIVE_STATUSES.has(status)
    ? "active"
    : FAILED_STATUSES.has(status)
      ? "failed"
      : "done";
  const statusLabel =
    tone === "active" ? gt("working") : tone === "failed" ? gt("stopped") : gt("done");
  const kindLabel =
    label.kind === "build" ? gt("Build") : label.kind === "integrate" ? gt("Integrate") : null;
  return (
    <button
      type="button"
      aria-label={gt("{title}, {status}", { title: shell.title, status: statusLabel })}
      data-kind={label.kind}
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
      {kindLabel !== null ? (
        <span className="shrink-0 text-muted-foreground">{kindLabel}</span>
      ) : null}
      {label.ticket !== null ? (
        <span className="shrink-0 font-mono font-medium tabular-nums">{label.ticket}</span>
      ) : null}
      {label.seat !== null ? (
        <span className="min-w-0 truncate font-medium">{label.seat}</span>
      ) : null}
      <span className="min-w-0 truncate text-muted-foreground">
        {model ? (model.shortName ?? model.name) : shell.modelSelection.model}
        {typeof effort === "string" ? ` · ${effort}` : ""}
      </span>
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

function KanbananaSummary({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const result = useAtomValue(
    factoryKanbananaBoard({ environmentId: threadRef.environmentId, input: {} }),
  );
  const board: FactoryKanbananaBoard | null = AsyncResult.getOrElse(result, () => null);
  const loading = board === null && result._tag === "Initial";
  const open = () =>
    window.dispatchEvent(new CustomEvent(OPEN_KANBANANA_PANEL_EVENT, { detail: { threadRef } }));
  return (
    <>
      {loading ? (
        <span role="status" aria-busy="true" className={cn(CHIP_CLASS, "text-muted-foreground")}>
          {gt("Kanbanana")}
        </span>
      ) : board === null || !board.reachable ? (
        <span
          role="status"
          data-state="offline"
          aria-label={gt("Kanbanana is offline")}
          className={cn(CHIP_CLASS, "text-muted-foreground")}
        >
          <span aria-hidden className="size-[7px] shrink-0 rounded-full bg-muted-foreground/40" />
          {gt("Kanbanana offline")}
        </span>
      ) : (
        <BoardCounts counts={board.counts} />
      )}
      <button
        type="button"
        aria-label={gt("Open Kanbanana panel")}
        className={cn(CHIP_CLASS, PRESSABLE_CLASS, "text-muted-foreground")}
        onClick={open}
      >
        <SquareKanbanIcon aria-hidden className="size-3.5" />
        {gt("Board")}
      </button>
    </>
  );
}

function BoardCounts({ counts }: { readonly counts: FactoryKanbananaBoard["counts"] }) {
  const gt = useGT();
  const buckets = [
    { id: "backlog", label: gt("Backlog"), count: counts.backlog },
    { id: "blocked", label: gt("Blocked"), count: counts.blocked },
    { id: "active", label: gt("Active"), count: counts.active },
    { id: "review", label: gt("Review"), count: counts.review },
    { id: "done", label: gt("Done"), count: counts.done },
  ];
  return (
    <span
      role="group"
      aria-label={gt("Kanbanana tickets by status")}
      className={cn(CHIP_CLASS, "flex-wrap gap-0")}
    >
      {buckets.map((bucket, index) => (
        <span key={bucket.id} data-bucket={bucket.id} className="flex items-center gap-1">
          {index > 0 ? (
            <span aria-hidden className="px-1 text-muted-foreground">
              ·
            </span>
          ) : null}
          <span className="text-muted-foreground">{bucket.label}</span>
          <span
            className={cn(
              "font-mono tabular-nums",
              bucket.id === "blocked" && bucket.count > 0 ? "text-destructive-foreground" : "",
            )}
          >
            {bucket.count}
          </span>
        </span>
      ))}
    </span>
  );
}
