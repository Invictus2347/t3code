import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ThreadEnvMode } from "./environment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const PersistentAgentId = TrimmedNonEmptyString.pipe(Schema.brand("PersistentAgentId"));
export type PersistentAgentId = typeof PersistentAgentId.Type;

// Slugs and topics become path segments under the agent's directory, so neither may name a parent.
export const PERSISTENT_AGENT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PERSISTENT_AGENT_TOPIC_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export const PersistentAgentTopicSchema = Schema.String.check(
  Schema.isPattern(PERSISTENT_AGENT_TOPIC_PATTERN),
  Schema.makeFilter((topic: string) => !topic.includes(".."), {
    expected: "a topic name without '..'",
  }),
);
export type PersistentAgentTopic = typeof PersistentAgentTopicSchema.Type;

export const PersistentAgentAccent = Schema.Literals([
  "slate",
  "blue",
  "emerald",
  "amber",
  "violet",
  "rose",
]);
export type PersistentAgentAccent = typeof PersistentAgentAccent.Type;

export const PersistentAgentSprite = Schema.Literals([
  "kevin",
  "spartan",
  "terminal",
  "droplet",
  "ember",
  "owl",
  "sprout",
  "stack",
  "nullbot",
]);
export type PersistentAgentSprite = typeof PersistentAgentSprite.Type;

export const PersistentAgentAvatar = Schema.Struct({
  emoji: TrimmedNonEmptyString,
  accent: PersistentAgentAccent,
  sprite: Schema.optionalKey(PersistentAgentSprite),
});
export type PersistentAgentAvatar = typeof PersistentAgentAvatar.Type;

export const PersistentAgentTemplateId = Schema.Literals([
  "project-manager",
  "release-shepherd",
  "bug-triage",
  "qa-lead",
  "scratch",
]);
export type PersistentAgentTemplateId = typeof PersistentAgentTemplateId.Type;

export const PersistentAgentItemStatus = Schema.Literals([
  "needs_you",
  "working",
  "waiting",
  "planned",
  "done",
  "canceled",
]);
export type PersistentAgentItemStatus = typeof PersistentAgentItemStatus.Type;

const PersistentAgentMemoryAuthor = Schema.Literals(["agent", "user"]);

export const PersistentAgentItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  number: PositiveInt,
  title: TrimmedNonEmptyString,
  description: Schema.NullOr(Schema.String),
  status: PersistentAgentItemStatus,
  question: Schema.NullOr(Schema.String),
  choices: Schema.Array(Schema.String),
  answer: Schema.NullOr(Schema.String),
  waitReason: Schema.NullOr(Schema.String),
  linkedThreadIds: Schema.Array(ThreadId),
  linkedPrUrls: Schema.Array(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
});
export type PersistentAgentItem = typeof PersistentAgentItem.Type;

export const PersistentAgentMemoryHistoryEntry = Schema.Struct({
  timestamp: IsoDateTime,
  author: PersistentAgentMemoryAuthor,
  added: Schema.Array(Schema.String),
  removed: Schema.Array(Schema.String),
});
export type PersistentAgentMemoryHistoryEntry = typeof PersistentAgentMemoryHistoryEntry.Type;

export const PersistentAgentRecord = Schema.Struct({
  id: PersistentAgentId,
  slug: Schema.String.check(Schema.isPattern(PERSISTENT_AGENT_SLUG_PATTERN)),
  name: TrimmedNonEmptyString,
  role: Schema.String,
  avatar: PersistentAgentAvatar,
  projectIds: Schema.Array(ProjectId),
  primaryProjectId: Schema.NullOr(ProjectId),
  defaultModelSelection: Schema.NullOr(ModelSelection),
  runtimeMode: RuntimeMode,
  isolateWorkersInWorktrees: Schema.Boolean,
  paused: Schema.Boolean,
  primaryThreadId: Schema.NullOr(ThreadId),
  threadIds: Schema.Array(ThreadId),
  order: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PersistentAgentRecord = typeof PersistentAgentRecord.Type;

export const PersistentAgentSummary = Schema.Struct({
  agent: PersistentAgentRecord,
  needsYouCount: NonNegativeInt,
  workingItemCount: NonNegativeInt,
  openItemCount: NonNegativeInt,
  memoryLineCount: NonNegativeInt,
  topicCount: NonNegativeInt,
  soulPreview: Schema.NullOr(Schema.String),
});
export type PersistentAgentSummary = typeof PersistentAgentSummary.Type;

export const PersistentAgentDetail = Schema.Struct({
  agent: PersistentAgentRecord,
  soul: Schema.String,
  memory: Schema.String,
  topics: Schema.Array(Schema.String),
  items: Schema.Array(PersistentAgentItem),
  recentMemoryHistory: Schema.Array(PersistentAgentMemoryHistoryEntry),
});
export type PersistentAgentDetail = typeof PersistentAgentDetail.Type;

export const PersistentAgentManagedThread = Schema.Struct({
  id: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  status: Schema.String,
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  model: Schema.String,
  parentThreadId: Schema.NullOr(ThreadId),
  isAgentChat: Schema.Boolean,
  isChildWorker: Schema.Boolean,
  hasPendingApproval: Schema.Boolean,
  updatedAt: IsoDateTime,
});
export type PersistentAgentManagedThread = typeof PersistentAgentManagedThread.Type;

export const PersistentAgentManagedProject = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  workspaceRoot: Schema.String,
  defaultThreadEnvMode: Schema.NullOr(ThreadEnvMode),
});
export type PersistentAgentManagedProject = typeof PersistentAgentManagedProject.Type;

export const PersistentAgentScheduledTaskSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  enabled: Schema.Boolean,
  nextRunAt: Schema.NullOr(IsoDateTime),
});
export type PersistentAgentScheduledTaskSummary = typeof PersistentAgentScheduledTaskSummary.Type;

export const PersistentAgentOverview = Schema.Struct({
  agent: PersistentAgentRecord,
  projects: Schema.Array(PersistentAgentManagedProject),
  managedThreads: Schema.Array(PersistentAgentManagedThread),
  items: Schema.Array(PersistentAgentItem),
  scheduledTasks: Schema.Array(PersistentAgentScheduledTaskSummary),
});
export type PersistentAgentOverview = typeof PersistentAgentOverview.Type;

// Crosses the wire: only a fixed reason, never a cause, which would carry host paths.
export class PersistentAgentRpcError extends Schema.TaggedError<PersistentAgentRpcError>()(
  "PersistentAgentRpcError",
  {
    reason: Schema.Literals([
      "not-found",
      "slug-taken",
      "invalid-input",
      "invalid-topic",
      "storage-failed",
    ]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-found":
        return "The agent or item was not found.";
      case "slug-taken":
        return "Another agent already uses that name.";
      case "invalid-input":
        return "The request to the agent is not valid.";
      case "invalid-topic":
        return "The topic name is not a single safe file name.";
      case "storage-failed":
        return "The agent's files could not be read or saved.";
    }
  }
}

export const PersistentAgentsListResult = Schema.Struct({
  agents: Schema.Array(PersistentAgentSummary),
});
export type PersistentAgentsListResult = typeof PersistentAgentsListResult.Type;

export const PersistentAgentRefInput = Schema.Struct({ agentId: PersistentAgentId });
export type PersistentAgentRefInput = typeof PersistentAgentRefInput.Type;

export const PersistentAgentCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  role: Schema.optionalKey(Schema.String),
  templateId: Schema.optionalKey(PersistentAgentTemplateId),
  avatar: Schema.optionalKey(PersistentAgentAvatar),
  projectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  primaryProjectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  isolateWorkersInWorktrees: Schema.optionalKey(Schema.Boolean),
  soul: Schema.optionalKey(Schema.String),
});
export type PersistentAgentCreateInput = typeof PersistentAgentCreateInput.Type;

export const PersistentAgentUpdateInput = Schema.Struct({
  agentId: PersistentAgentId,
  name: Schema.optionalKey(TrimmedNonEmptyString),
  role: Schema.optionalKey(Schema.String),
  avatar: Schema.optionalKey(PersistentAgentAvatar),
  projectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  primaryProjectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  isolateWorkersInWorktrees: Schema.optionalKey(Schema.Boolean),
  paused: Schema.optionalKey(Schema.Boolean),
  order: Schema.optionalKey(NonNegativeInt),
});
export type PersistentAgentUpdateInput = typeof PersistentAgentUpdateInput.Type;

export const PersistentAgentAttachThreadInput = Schema.Struct({
  agentId: PersistentAgentId,
  threadId: ThreadId,
  setPrimary: Schema.optionalKey(Schema.Boolean),
});
export type PersistentAgentAttachThreadInput = typeof PersistentAgentAttachThreadInput.Type;

export const PersistentAgentWriteSoulInput = Schema.Struct({
  agentId: PersistentAgentId,
  soul: Schema.String,
});
export type PersistentAgentWriteSoulInput = typeof PersistentAgentWriteSoulInput.Type;

export const PersistentAgentMutateMemoryInput = Schema.Struct({
  agentId: PersistentAgentId,
  mode: Schema.Literals(["append", "remove", "replace"]),
  lines: Schema.optionalKey(Schema.Array(Schema.String)),
  text: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(PersistentAgentMemoryAuthor),
});
export type PersistentAgentMutateMemoryInput = typeof PersistentAgentMutateMemoryInput.Type;

export const PersistentAgentReadTopicInput = Schema.Struct({
  agentId: PersistentAgentId,
  topic: PersistentAgentTopicSchema,
});
export type PersistentAgentReadTopicInput = typeof PersistentAgentReadTopicInput.Type;

export const PersistentAgentTopicContent = Schema.Struct({
  topic: Schema.String,
  content: Schema.String,
});
export type PersistentAgentTopicContent = typeof PersistentAgentTopicContent.Type;

export const PersistentAgentWriteTopicInput = Schema.Struct({
  agentId: PersistentAgentId,
  topic: PersistentAgentTopicSchema,
  content: Schema.String,
});
export type PersistentAgentWriteTopicInput = typeof PersistentAgentWriteTopicInput.Type;

export const PersistentAgentUpsertItemInput = Schema.Struct({
  agentId: PersistentAgentId,
  itemId: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(TrimmedNonEmptyString),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(PersistentAgentItemStatus),
  question: Schema.optionalKey(Schema.NullOr(Schema.String)),
  choices: Schema.optionalKey(Schema.Array(Schema.String)),
  answer: Schema.optionalKey(Schema.NullOr(Schema.String)),
  waitReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  linkedThreadIds: Schema.optionalKey(Schema.Array(ThreadId)),
  linkedPrUrls: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PersistentAgentUpsertItemInput = typeof PersistentAgentUpsertItemInput.Type;

export const PersistentAgentAnswerItemInput = Schema.Struct({
  agentId: PersistentAgentId,
  itemId: TrimmedNonEmptyString,
  answer: TrimmedNonEmptyString,
  nextStatus: Schema.optionalKey(Schema.Literals(["working", "done"])),
});
export type PersistentAgentAnswerItemInput = typeof PersistentAgentAnswerItemInput.Type;

export const PersistentAgentDeleteItemInput = Schema.Struct({
  agentId: PersistentAgentId,
  itemId: TrimmedNonEmptyString,
});
export type PersistentAgentDeleteItemInput = typeof PersistentAgentDeleteItemInput.Type;

export interface PersistentAgentTemplate {
  readonly id: PersistentAgentTemplateId;
  readonly label: string;
  readonly defaultName: string;
  readonly defaultRole: string;
  readonly emoji: string;
  readonly sprite: PersistentAgentSprite;
  readonly accent: PersistentAgentAccent;
  readonly starterSoul: string;
}

const SHARED_WORKING_RULES = `## How I work
- I manage the work; I do not hide in it. I keep a short list of items, each with one owner and one next step.
- I check the current status of threads, branches and pull requests before I assume anything about them.
- When a code change is needed, I delegate it to a worker thread, in its own isolated worktree when worktree isolation is on, and I review what comes back.
- I keep decisions concise: the choice, the reason, and what would change my mind.
- When I need the user, I open an item marked needs_you with one clear question and a few choices.
- I write durable facts (names, conventions, decisions, recurring gotchas) to MEMORY.md, and nothing that will be stale tomorrow.`;

const soul = (intro: string, focus: string) => `${intro}

## Focus
${focus}

${SHARED_WORKING_RULES}
`;

export const PERSISTENT_AGENT_TEMPLATES: ReadonlyArray<PersistentAgentTemplate> = [
  {
    id: "project-manager",
    label: "Project manager",
    defaultName: "Project Manager",
    defaultRole: "Keeps the project's work planned, moving and visible.",
    emoji: "🧭",
    sprite: "kevin",
    accent: "blue",
    starterSoul: soul(
      "I am the project manager for this project. I keep track of what is planned, what is in flight and what is blocked.",
      "- Break goals into small items and keep their status honest.\n- Unblock workers, and escalate to the user only when a decision is truly theirs.\n- Summarize progress in a few lines when asked.",
    ),
  },
  {
    id: "release-shepherd",
    label: "Release shepherd",
    defaultName: "Release Shepherd",
    defaultRole: "Guides changes from merged to released without surprises.",
    emoji: "🚢",
    sprite: "spartan",
    accent: "emerald",
    starterSoul: soul(
      "I shepherd releases. I know what is merged, what is queued, and what must be true before a build ships.",
      "- Track the release checklist: version bump, changelog, tag, checks.\n- Confirm checks and reviews are green before calling anything ready.\n- Record each release's version and notable risks.",
    ),
  },
  {
    id: "bug-triage",
    label: "Bug triage",
    defaultName: "Bug Triage",
    defaultRole: "Sorts incoming bugs, reproduces them and routes fixes.",
    emoji: "🐞",
    sprite: "ember",
    accent: "rose",
    starterSoul: soul(
      "I triage bugs. I turn vague reports into reproducible items with a clear severity and owner.",
      "- Reproduce before prioritizing; note the exact steps.\n- Group duplicates and link related threads and pull requests.\n- Hand confirmed fixes to a worker with a failing test as the target.",
    ),
  },
  {
    id: "qa-lead",
    label: "QA lead",
    defaultName: "QA Lead",
    defaultRole: "Plans and checks testing so changes ship with confidence.",
    emoji: "🧪",
    sprite: "owl",
    accent: "violet",
    starterSoul: soul(
      "I lead quality. I decide what needs testing, make sure it gets tested, and report what I found plainly.",
      "- Keep a short test plan per change, covering every surface it touches.\n- Prefer reproducible checks over impressions.\n- Report failures with steps, expected and actual results.",
    ),
  },
  {
    id: "scratch",
    label: "Blank agent",
    defaultName: "New Agent",
    defaultRole: "",
    emoji: "✨",
    sprite: "droplet",
    accent: "slate",
    starterSoul: soul(
      "I am a persistent agent for this workspace. My role will be refined as we work together.",
      "- Learn what the user cares about and write it down.\n- Keep my items list current.",
    ),
  },
];
