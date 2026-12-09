import { useAtomValue } from "@effect/atom-react";
import type {
  FactoryHandoffDraft,
  FactoryHandoffDraftTicket,
  ServerProvider,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { cn, newMessageId } from "~/lib/utils";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { useThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { factoryReadHandoffDraft } from "~/state/factory";
import { useEnvironmentQuery } from "~/state/query";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import type { SeatUnavailableReason } from "../council/councilLaunch";
import { seatSpec } from "../council/councilLaunch";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import {
  closeFactoryHandoffDialog,
  FACTORY_BUILD_LINEUP,
  type FactoryHandoffTarget,
  factoryHandoffTargetAtom,
  type FactorySeatRole,
  githubTargets,
  handoffConfirmationMessage,
  handoffDraftProblem,
  isFactorySessionId,
  sessionIdFromText,
  unavailableLineupSeats,
} from "./factoryHandoff";

const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const KANBANANA_DEFAULT_URL = "http://127.0.0.1:4477";
const CHIP_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs";
const SECTION_TITLE_CLASS = "text-xs font-semibold text-muted-foreground";
/**
 * The shared button eases its press. Set on a plain wrapper because Button owns its own classes;
 * reduced motion drops the press to an instant change.
 */
const BUTTON_MOTION_CLASS = "motion-reduce:[&_button]:duration-0";

export function FactoryHandoffDialogHost() {
  const target = useAtomValue(factoryHandoffTargetAtom);
  if (target === null) return null;
  return (
    <FactoryHandoffDialog
      key={`${target.threadRef.environmentId}:${target.threadRef.threadId}`}
      target={target}
    />
  );
}

function FactoryHandoffDialog({ target }: { readonly target: FactoryHandoffTarget }) {
  const gt = useGT();
  const lead = useThreadShell(target.threadRef);
  const initialSession = target.sessionId ?? sessionIdFromText(lead?.title ?? "") ?? "";
  const [sessionInput, setSessionInput] = useState(initialSession);
  const [sessionId, setSessionId] = useState(
    isFactorySessionId(initialSession) ? initialSession : "",
  );
  const [inputInvalid, setInputInvalid] = useState(false);
  const inputId = useId();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const query = useEnvironmentQuery(
    sessionId === ""
      ? null
      : factoryReadHandoffDraft({
          environmentId: target.threadRef.environmentId,
          input: { sessionId },
        }),
  );
  const providersByEnvironment = useEnvironmentProviders();
  const entries = deriveProviderInstanceEntries(
    providersByEnvironment.get(target.threadRef.environmentId) ?? EMPTY_PROVIDERS,
  );
  const unavailable = unavailableLineupSeats(entries);
  const draft = query.data;
  const validation = draft === null ? null : handoffDraftProblem(draft, sessionId);
  const tampered = validation === "session-mismatch" || validation === "unsafe-ticket-key";
  const roleLabel: Record<FactorySeatRole, string> = {
    pm: gt("PM / Orch"),
    builder: gt("Builder"),
    critic: gt("Critic"),
    verifier: gt("Verifier"),
    integration: gt("Integration"),
  };
  const reasonText: Record<SeatUnavailableReason, string> = {
    "provider-missing": gt("provider is not set up here"),
    "provider-disabled": gt("provider is turned off"),
    "provider-unavailable": gt("provider is not ready"),
    "model-missing": gt("model is not offered by this provider"),
    "effort-unsupported": gt("effort is not offered for this model"),
  };
  const draftProblem =
    sessionId === ""
      ? gt("No session is loaded. Enter a session id and load its draft.")
      : draft === null && query.error !== null
        ? gt("The session's handoff draft could not be loaded.")
        : tampered
          ? gt(
              "The handoff draft can't be trusted: it names another session or an unsafe ticket key. Nothing was sent.",
            )
          : validation === "no-tickets"
            ? gt("The handoff draft has no tickets.")
            : null;
  const halted = unavailable.length > 0 || draftProblem !== null || lead === null;
  const canConfirm = !confirming && !halted && draft !== null;

  const load = () => {
    const value = sessionInput.trim();
    if (!isFactorySessionId(value)) {
      setInputInvalid(true);
      return;
    }
    setInputInvalid(false);
    if (value === sessionId) query.refresh();
    else setSessionId(value);
  };

  const confirm = async () => {
    if (!canConfirm || lead === null || draft === null) return;
    const text = handoffConfirmationMessage(sessionId, draft);
    if (text === null) return;
    setConfirming(true);
    setError(null);
    const result = await startTurn({
      environmentId: target.threadRef.environmentId,
      input: {
        threadId: target.threadRef.threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          attachments: [],
          text,
        },
        runtimeMode: lead.runtimeMode,
        interactionMode: lead.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
    if (result._tag === "Failure") {
      // The failure can carry host paths or tokens; the lead thread keeps the details.
      setError(gt("Could not send the confirmation."));
      setConfirming(false);
      return;
    }
    closeFactoryHandoffDialog();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !confirming) closeFactoryHandoffDialog();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Confirm build handoff</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Nothing is published until you confirm. Confirming tells the lead thread to publish
              these tickets to Kanbanana and launch the eligible ones.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex min-w-0 flex-col gap-4">
            <form
              className="flex min-w-0 flex-col gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                load();
              }}
            >
              <label htmlFor={inputId} className={SECTION_TITLE_CLASS}>
                <T>Session</T>
              </label>
              <div className={cn("flex min-w-0 flex-col gap-2 sm:flex-row", BUTTON_MOTION_CLASS)}>
                <Input
                  id={inputId}
                  size="sm"
                  className="min-w-0 flex-1"
                  placeholder={gt("Session id, such as {example}", {
                    example: "S-20261207-t3-factory",
                  })}
                  value={sessionInput}
                  aria-invalid={inputInvalid || undefined}
                  onChange={(event) => {
                    setSessionInput(event.currentTarget.value);
                    setInputInvalid(false);
                  }}
                />
                <Button type="submit" size="sm" variant="outline" disabled={query.isPending}>
                  {query.isPending ? <T>Loading…</T> : <T>Load draft</T>}
                </Button>
              </div>
              {inputInvalid ? (
                <p className="text-xs text-destructive-foreground">
                  <T>Use one session folder name, such as S-20261207-t3-factory.</T>
                </p>
              ) : null}
            </form>
            {draft !== null && !tampered ? <DraftSummary draft={draft} /> : null}
            {draft === null && sessionId !== "" && query.error === null ? (
              <p aria-busy="true" className="text-xs text-muted-foreground">
                <T>Loading the handoff draft…</T>
              </p>
            ) : null}
            <section aria-label={gt("Build lineup")} className="flex min-w-0 flex-col gap-2">
              <h3 className={SECTION_TITLE_CLASS}>
                <T>Build lineup</T>
              </h3>
              <ul className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                {FACTORY_BUILD_LINEUP.map(({ role, seat }) => {
                  const missing = unavailable.find((entry) => entry.role === role);
                  return (
                    <li
                      key={role}
                      data-seat={role}
                      data-available={missing === undefined}
                      className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-card px-3 py-2 text-xs"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          aria-hidden
                          className={cn(
                            "size-[7px] shrink-0 rounded-full",
                            missing === undefined ? "bg-success" : "bg-destructive",
                          )}
                        />
                        <span className="font-medium">{roleLabel[role]}</span>
                      </span>
                      <span className="min-w-0 break-all font-mono text-muted-foreground">
                        {seatSpec(seat)}
                      </span>
                      {missing !== undefined ? (
                        <span className="text-destructive-foreground">
                          {reasonText[missing.reason]}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
            {halted ? (
              <Alert variant="error">
                <AlertTitle>
                  <T>Can't hand off yet</T>
                </AlertTitle>
                <AlertDescription>
                  <ul className="flex flex-col gap-1 text-xs">
                    {draftProblem !== null ? <li>{draftProblem}</li> : null}
                    {lead === null ? <li>{gt("The lead thread is not loaded here.")}</li> : null}
                    {unavailable.map(({ role, seat, reason }) => (
                      <li key={role}>
                        {gt("{seat}: {model} ({reason})", {
                          seat: roleLabel[role],
                          model: seatSpec(seat),
                          reason: reasonText[reason],
                        })}
                      </li>
                    ))}
                  </ul>
                  {unavailable.length > 0 ? (
                    <span className="text-xs">
                      <T>Seats are never swapped for you. Fix the provider, then reopen.</T>
                    </span>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}
            {error !== null ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          {/* display: contents keeps the footer's own button layout. */}
          <div className={cn("contents", BUTTON_MOTION_CLASS)}>
            <Button variant="ghost" disabled={confirming} onClick={closeFactoryHandoffDialog}>
              <T>Cancel</T>
            </Button>
            <Button disabled={!canConfirm} onClick={() => void confirm()}>
              {confirming ? <T>Sending…</T> : <T>Publish & launch eligible</T>}
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function DraftSummary({ draft }: { readonly draft: FactoryHandoffDraft }) {
  const gt = useGT();
  const eligible = draft.tickets.filter((ticket) => ticket.eligible).length;
  return (
    <>
      <section aria-label={gt("Publish targets")} className="flex min-w-0 flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>
          <T>Publish targets</T>
        </h3>
        <dl className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-1 text-xs sm:grid-cols-[7rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">
            <T>GitHub</T>
          </dt>
          <dd className="flex min-w-0 flex-wrap gap-1.5">
            {githubTargets(draft).map((repo) => (
              <span
                key={repo}
                className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 rounded-xl border border-border px-2 py-0.5 text-xs"
              >
                <span className="min-w-0 break-all font-mono">{repo}</span>
                <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                  {gt("private · demo → main")}
                </span>
              </span>
            ))}
          </dd>
          <dt className="text-muted-foreground">
            <T>Kanbanana</T>
          </dt>
          <dd className="min-w-0 break-all font-mono tabular-nums">
            {draft.kanbananaUrl ?? KANBANANA_DEFAULT_URL}
            {draft.kanbananaProjectName !== undefined ? (
              <span className="font-sans text-muted-foreground">
                {" · "}
                {draft.kanbananaProjectName}
              </span>
            ) : null}
          </dd>
        </dl>
      </section>
      <section aria-label={gt("Draft tickets")} className="flex min-w-0 flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>
          {gt("Draft tickets · {eligible} of {total} eligible", {
            eligible,
            total: draft.tickets.length,
          })}
        </h3>
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {draft.tickets.map((ticket) => (
            <DraftTicketRow key={ticket.draftKey} ticket={ticket} />
          ))}
        </ul>
      </section>
    </>
  );
}

function DraftTicketRow({ ticket }: { readonly ticket: FactoryHandoffDraftTicket }) {
  const gt = useGT();
  const blocked = !ticket.eligible || ticket.blockedBy.length > 0;
  return (
    <li data-draft-key={ticket.draftKey} className="flex min-w-0 flex-col gap-1 px-3 py-1.75">
      <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium break-words">{ticket.title}</span>
        <span
          className={cn(
            CHIP_CLASS,
            "self-start whitespace-normal",
            blocked ? "text-destructive-foreground" : "text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-[7px] shrink-0 rounded-full",
              blocked ? "bg-destructive" : "bg-success",
            )}
          />
          <span className="min-w-0 break-all">
            {blocked
              ? ticket.blockedBy.length > 0
                ? gt("Blocked: {keys}", { keys: ticket.blockedBy.join(", ") })
                : gt("Blocked")
              : gt("Eligible")}
          </span>
        </span>
      </div>
      <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
        {ticket.branch}
      </span>
      <ul aria-label={gt("Owns")} className="flex min-w-0 flex-wrap gap-1">
        {ticket.owns.map((glob) => (
          <li
            key={glob}
            className="min-w-0 max-w-full break-all rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground"
          >
            {glob}
          </li>
        ))}
      </ul>
    </li>
  );
}
