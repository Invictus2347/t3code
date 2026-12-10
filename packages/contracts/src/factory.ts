import * as Schema from "effect/Schema";

export const FactoryKanbananaHealth = Schema.Struct({
  reachable: Schema.Boolean,
  version: Schema.NullOr(Schema.String),
  lastSyncId: Schema.NullOr(Schema.Number),
  error: Schema.optionalKey(Schema.String),
});
export type FactoryKanbananaHealth = typeof FactoryKanbananaHealth.Type;

export const FactoryKanbananaBucket = Schema.Literals([
  "backlog",
  "blocked",
  "active",
  "review",
  "done",
]);
export type FactoryKanbananaBucket = typeof FactoryKanbananaBucket.Type;

export const FactoryKanbananaIssueSummary = Schema.Struct({
  id: Schema.String,
  identifier: Schema.String,
  title: Schema.String,
  stateName: Schema.String,
  stateType: Schema.String,
  bucket: FactoryKanbananaBucket,
  blockerIdentifiers: Schema.Array(Schema.String),
  assigneeName: Schema.NullOr(Schema.String),
  latestComment: Schema.NullOr(
    Schema.Struct({
      authorName: Schema.String,
      body: Schema.String,
      createdAt: Schema.String,
    }),
  ),
});
export type FactoryKanbananaIssueSummary = typeof FactoryKanbananaIssueSummary.Type;

export const FactoryKanbananaBoardInput = Schema.Struct({
  project: Schema.optionalKey(Schema.String),
});
export type FactoryKanbananaBoardInput = typeof FactoryKanbananaBoardInput.Type;

export const FactoryKanbananaBoard = Schema.Struct({
  reachable: Schema.Boolean,
  teamName: Schema.NullOr(Schema.String),
  counts: Schema.Struct({
    backlog: Schema.Number,
    blocked: Schema.Number,
    active: Schema.Number,
    review: Schema.Number,
    done: Schema.Number,
  }),
  issues: Schema.Array(FactoryKanbananaIssueSummary),
  error: Schema.optionalKey(Schema.String),
});
export type FactoryKanbananaBoard = typeof FactoryKanbananaBoard.Type;

// One path segment under the sessions root; "." and ".." would escape or alias it.
export const FACTORY_SESSION_ID_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

export const FactoryReadHandoffDraftInput = Schema.Struct({
  sessionId: Schema.String.check(Schema.isPattern(FACTORY_SESSION_ID_PATTERN)),
});
export type FactoryReadHandoffDraftInput = typeof FactoryReadHandoffDraftInput.Type;

export const FactoryHandoffDraftTicket = Schema.Struct({
  draftKey: Schema.String,
  title: Schema.String,
  team: Schema.String,
  projectType: Schema.optionalKey(Schema.String),
  repo: Schema.String,
  branch: Schema.String,
  draftPath: Schema.optionalKey(Schema.String),
  owns: Schema.Array(Schema.String),
  blockedBy: Schema.Array(Schema.String),
  eligible: Schema.Boolean,
});
export type FactoryHandoffDraftTicket = typeof FactoryHandoffDraftTicket.Type;

export const FactoryHandoffDraft = Schema.Struct({
  schemaVersion: Schema.Number,
  session: Schema.String,
  createdAt: Schema.String,
  kanbananaUrl: Schema.optionalKey(Schema.String),
  kanbananaProjectName: Schema.optionalKey(Schema.String),
  kitTag: Schema.optionalKey(Schema.String),
  lockedDensity: Schema.optionalKey(Schema.String),
  lineupPath: Schema.optionalKey(Schema.String),
  specPath: Schema.optionalKey(Schema.String),
  designMdPath: Schema.optionalKey(Schema.String),
  tasteTokensPath: Schema.optionalKey(Schema.String),
  tickets: Schema.Array(FactoryHandoffDraftTicket),
});
export type FactoryHandoffDraft = typeof FactoryHandoffDraft.Type;

// Crosses the wire: only a fixed reason, never a cause, which would carry host paths.
export class FactoryHandoffDraftError extends Schema.TaggedError<FactoryHandoffDraftError>()(
  "FactoryHandoffDraftError",
  {
    reason: Schema.Literals(["invalid-session-id", "unreadable", "invalid-draft"]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "invalid-session-id":
        return "The session id is not a single safe path segment.";
      case "unreadable":
        return "The session's handoff draft could not be read.";
      case "invalid-draft":
        return "The session's handoff draft is not valid.";
    }
  }
}
