import {
  OrchestratorMcpFailure,
  PersistentAgentId,
  PersistentAgentItem,
  PersistentAgentItemStatus,
  PersistentAgentOverview,
  PersistentAgentTopicSchema,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as PersistentAgentService from "../../../agents/PersistentAgentService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  PersistentAgentService.PersistentAgentService,
];

const agentId = Schema.optional(PersistentAgentId);

const AgentOverviewTool = Tool.make("t3_agent_overview", {
  description:
    "Status of a persistent agent's projects: open items, threads and child workers (status, branch, pending approvals), and scheduled tasks. Omit `agentId` in the agent's own chat.",
  parameters: Schema.Struct({ agentId }),
  success: PersistentAgentOverview,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Read persistent agent overview")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const AgentMemoryResult = Schema.Struct({
  memory: Schema.optional(Schema.String),
  soul: Schema.optional(Schema.String),
  topics: Schema.optional(Schema.Array(Schema.String)),
  topic: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
});

const AgentMemoryTool = Tool.make("t3_agent_memory", {
  description:
    "A persistent agent's durable notes. `read`: MEMORY.md, SOUL.md, topics. `append`/`remove`: MEMORY.md fact lines (`lines` or `text`). `set_soul`: replace SOUL.md with `text`. `list_topics`, `read_topic`, `write_topic` (`topic`, `text`; empty deletes) for longer notes in memory/<topic>.md.",
  parameters: Schema.Struct({
    agentId,
    action: Schema.Literals([
      "read",
      "append",
      "remove",
      "set_soul",
      "list_topics",
      "read_topic",
      "write_topic",
    ]),
    lines: Schema.optional(Schema.Array(Schema.String)),
    text: Schema.optional(Schema.String),
    topic: Schema.optional(PersistentAgentTopicSchema),
  }),
  success: AgentMemoryResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Read or change persistent agent memory")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const AgentItemsResult = Schema.Struct({
  items: Schema.Array(PersistentAgentItem),
  item: Schema.optional(PersistentAgentItem),
});

const AgentItemsTool = Tool.make("t3_agent_items", {
  description:
    "A persistent agent's work items. `list` shows open items (or one `status`). `create` needs `title`. `update`, `answer` and `close` need `itemId` (id or number). `ask` marks an item needs_you with a `question` and short `choices`; without `itemId` it creates one.",
  parameters: Schema.Struct({
    agentId,
    action: Schema.Literals(["list", "create", "update", "ask", "answer", "close"]),
    itemId: Schema.optional(Schema.String),
    title: Schema.optional(Schema.String),
    description: Schema.optional(Schema.String),
    status: Schema.optional(PersistentAgentItemStatus),
    question: Schema.optional(Schema.String),
    choices: Schema.optional(Schema.Array(Schema.String)),
    answer: Schema.optional(Schema.String),
    waitReason: Schema.optional(Schema.String),
    linkedThreadIds: Schema.optional(Schema.Array(ThreadId)),
    linkedPrUrls: Schema.optional(Schema.Array(Schema.String)),
  }),
  success: AgentItemsResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Track persistent agent work items")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const AgentManagerToolkit = Toolkit.make(AgentOverviewTool, AgentMemoryTool, AgentItemsTool);
