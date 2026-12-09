import type { FactoryHandoffDraft, ScopedThreadRef } from "@t3tools/contracts";
import { FACTORY_SESSION_ID_PATTERN } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { ProviderInstanceEntry } from "~/providerInstances";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  type CouncilSeat,
  seatUnavailableReason,
  type SeatUnavailableReason,
} from "../council/councilLaunch";

export interface FactoryHandoffTarget {
  /** The lead thread that receives the confirmation. */
  readonly threadRef: ScopedThreadRef;
  readonly sessionId?: string;
}

/** The command palette closes as it runs, so the root renders the dialog. */
export const factoryHandoffTargetAtom = Atom.make<FactoryHandoffTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("factory:handoff-target"),
);

export function openFactoryHandoffDialog(target: FactoryHandoffTarget): void {
  appAtomRegistry.set(factoryHandoffTargetAtom, target);
}

export function closeFactoryHandoffDialog(): void {
  appAtomRegistry.set(factoryHandoffTargetAtom, null);
}

export function isFactorySessionId(value: string): boolean {
  return FACTORY_SESSION_ID_PATTERN.test(value);
}

/** Lead threads carry their session id in the title or first message, as `S-<date>-<slug>`. */
export function sessionIdFromText(text: string): string | null {
  return /\bS-\d{8}-[A-Za-z0-9._-]+/.exec(text)?.[0] ?? null;
}

export type FactorySeatRole = "pm" | "builder" | "critic" | "verifier" | "integration";

export interface FactoryLineupSeat {
  readonly role: FactorySeatRole;
  readonly seat: CouncilSeat;
}

/**
 * The frozen build lineup (build-lineup-a3): ticket PM on the tool-using tier, builder and
 * integration on the frontier tier, critic on the frontier alternate, verifier on the fast tier.
 * The draft names its lineup file but the server does not read it, so the dialog checks these
 * seats against the live catalog and never swaps one.
 */
export const FACTORY_BUILD_LINEUP: ReadonlyArray<FactoryLineupSeat> = [
  {
    role: "pm",
    seat: { instanceId: "antigravity", model: "gemini-pro-orchestrator-neon", effort: "high" },
  },
  {
    role: "builder",
    seat: { instanceId: "claudeAgent", model: "claude-opus-5-5", effort: "medium" },
  },
  {
    role: "critic",
    seat: { instanceId: "claudeAgent", model: "claude-fable-5-2", effort: "medium" },
  },
  {
    role: "verifier",
    seat: { instanceId: "codex-lean", model: "gpt-6.2-astra", effort: "medium" },
  },
  {
    role: "integration",
    seat: { instanceId: "claudeAgent", model: "claude-opus-5-5", effort: "medium" },
  },
];

export interface UnavailableLineupSeat extends FactoryLineupSeat {
  readonly reason: SeatUnavailableReason;
}

export function unavailableLineupSeats(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  lineup: ReadonlyArray<FactoryLineupSeat> = FACTORY_BUILD_LINEUP,
): ReadonlyArray<UnavailableLineupSeat> {
  return lineup.flatMap((entry) => {
    const reason = seatUnavailableReason(entries, entry.seat);
    return reason === null ? [] : [{ ...entry, reason }];
  });
}

const FACTORY_GITHUB_OWNER = "Invictus2347";

/** Each draft repo becomes a private repository of the same name under the factory's owner. */
export function githubTargets(draft: FactoryHandoffDraft): ReadonlyArray<string> {
  const names = draft.tickets.map(
    (ticket) => ticket.repo.split(/[\\/]/).findLast((part) => part.length > 0) ?? ticket.repo,
  );
  return [...new Set(names)].map((name) => `${FACTORY_GITHUB_OWNER}/${name}`);
}

/** Draft keys and blocker references name ticket folders: one safe segment, nothing else. */
const DRAFT_KEY_PATTERN = /^[A-Za-z0-9._-]+$/;

export type HandoffDraftProblem = "session-mismatch" | "unsafe-ticket-key" | "no-tickets";

/**
 * Why a loaded draft cannot be confirmed, or null. The draft file is untrusted: it must name the
 * session that was asked for, and every key the confirmation repeats must be a plain slug.
 */
export function handoffDraftProblem(
  draft: FactoryHandoffDraft,
  requestedSessionId: string,
): HandoffDraftProblem | null {
  if (!isFactorySessionId(requestedSessionId) || draft.session !== requestedSessionId) {
    return "session-mismatch";
  }
  const unsafe = draft.tickets.some(
    (ticket) =>
      !DRAFT_KEY_PATTERN.test(ticket.draftKey) ||
      ticket.blockedBy.some((key) => !DRAFT_KEY_PATTERN.test(key)),
  );
  if (unsafe) return "unsafe-ticket-key";
  if (draft.tickets.length === 0) return "no-tickets";
  return null;
}

/**
 * The lead's handoff step waits for this explicit yes before it publishes anything. Built only from
 * the requested session id, a count and validated keys; null when the draft fails validation.
 */
export function handoffConfirmationMessage(
  requestedSessionId: string,
  draft: FactoryHandoffDraft,
): string | null {
  if (handoffDraftProblem(draft, requestedSessionId) !== null) return null;
  const eligible = draft.tickets
    .filter((ticket) => ticket.eligible)
    .map((ticket) => ticket.draftKey);
  return [
    `$wayfinder-council workflow=handoff session=${requestedSessionId} confirm=yes`,
    "",
    `Confirmed: publish ${draft.tickets.length} draft tickets to Kanbanana and launch the eligible ones (${eligible.join(", ") || "none"}).`,
  ].join("\n");
}
