import {
  OrchestratorMcpFailure,
  type PersistentAgentDetail,
  type PersistentAgentId,
  type PersistentAgentItem,
  type PersistentAgentItemStatus,
  type PersistentAgentRpcError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as PersistentAgentService from "../../../agents/PersistentAgentService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { AgentManagerToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

// The agent error's message is fixed per reason and carries no paths.
const toMcpFailure = (error: PersistentAgentRpcError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "storage-failed" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });

const OPEN: ReadonlySet<PersistentAgentItemStatus> = new Set([
  "needs_you",
  "working",
  "waiting",
  "planned",
]);

/** The named agent, or the one whose chat is calling. */
const resolveAgentId = Effect.fn("mcp.agents.resolveAgentId")(function* (
  agentId: PersistentAgentId | undefined,
) {
  if (agentId !== undefined) return agentId;
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const agents = yield* PersistentAgentService.PersistentAgentService;
  const agent =
    scope.thread === undefined ? null : yield* agents.findByThreadId(scope.thread.threadId);
  if (agent === null) {
    return yield* invalid("Pass agentId: this thread is not a persistent agent's chat.");
  }
  return agent.id;
});

const nonEmpty = (text: string | undefined) => {
  const trimmed = text?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
};

const matchesItem = (item: PersistentAgentItem, itemId: string) => {
  const trimmed = itemId.trim();
  return item.id === trimmed || `#${item.number}` === trimmed || `${item.number}` === trimmed;
};

// Item numbers only grow, so the highest one is the item just created.
const newest = (detail: PersistentAgentDetail) => {
  const highest = Math.max(...detail.items.map((item) => item.number));
  return (item: PersistentAgentItem) => item.number === highest;
};

const itemsResult = (
  detail: PersistentAgentDetail,
  touched?: (item: PersistentAgentItem) => boolean,
) => {
  const item = touched === undefined ? undefined : detail.items.find(touched);
  return {
    items: detail.items.filter((candidate) => OPEN.has(candidate.status)),
    ...(item === undefined ? {} : { item }),
  };
};

const handlers = {
  t3_agent_overview: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      if (!scope.capabilities.has("orchestration")) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "This credential cannot read threads.",
        });
      }
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const agentId = yield* resolveAgentId(input.agentId);
      return yield* agents.overview({ agentId }).pipe(Effect.mapError(toMcpFailure));
    }),
  ),
  t3_agent_memory: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const agentId = yield* resolveAgentId(input.agentId);
      const mapped = Effect.mapError(toMcpFailure);
      switch (input.action) {
        case "read": {
          const detail = yield* agents.get({ agentId }).pipe(mapped);
          return { memory: detail.memory, soul: detail.soul, topics: detail.topics };
        }
        case "list_topics":
          return { topics: (yield* agents.get({ agentId }).pipe(mapped)).topics };
        case "append":
        case "remove": {
          if (
            (input.lines ?? []).every((line) => nonEmpty(line) === undefined) &&
            !nonEmpty(input.text)
          ) {
            return yield* invalid(`\`${input.action}\` needs \`lines\` or \`text\`.`);
          }
          const detail = yield* agents
            .mutateMemory({
              agentId,
              mode: input.action,
              author: "agent",
              ...(input.lines === undefined ? {} : { lines: input.lines }),
              ...(input.text === undefined ? {} : { text: input.text }),
            })
            .pipe(mapped);
          return { memory: detail.memory };
        }
        case "set_soul": {
          if (nonEmpty(input.text) === undefined) {
            return yield* invalid("`set_soul` needs the whole new SOUL.md as `text`.");
          }
          const detail = yield* agents.writeSoul({ agentId, soul: input.text ?? "" }).pipe(mapped);
          return { soul: detail.soul };
        }
        case "read_topic": {
          if (input.topic === undefined) return yield* invalid("`read_topic` needs `topic`.");
          return yield* agents.readTopic({ agentId, topic: input.topic }).pipe(mapped);
        }
        case "write_topic": {
          if (input.topic === undefined) return yield* invalid("`write_topic` needs `topic`.");
          if (input.text === undefined) {
            return yield* invalid('`write_topic` needs `text` (pass "" to delete).');
          }
          const detail = yield* agents
            .writeTopic({ agentId, topic: input.topic, content: input.text })
            .pipe(mapped);
          return { topic: input.topic, topics: detail.topics };
        }
      }
    }),
  ),
  t3_agent_items: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const agentId = yield* resolveAgentId(input.agentId);
      const mapped = Effect.mapError(toMcpFailure);
      const fields = {
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.choices === undefined ? {} : { choices: input.choices }),
        ...(input.waitReason === undefined ? {} : { waitReason: input.waitReason }),
        ...(input.linkedThreadIds === undefined ? {} : { linkedThreadIds: input.linkedThreadIds }),
        ...(input.linkedPrUrls === undefined ? {} : { linkedPrUrls: input.linkedPrUrls }),
      };
      const title = nonEmpty(input.title);
      const question = nonEmpty(input.question);
      const itemId = nonEmpty(input.itemId);
      const touchedBy = (id: string) => (item: PersistentAgentItem) => matchesItem(item, id);
      switch (input.action) {
        case "list": {
          const { items } = yield* agents.get({ agentId }).pipe(mapped);
          const status = input.status;
          return {
            items: items.filter((item) =>
              status === undefined ? OPEN.has(item.status) : item.status === status,
            ),
          };
        }
        case "create": {
          if (title === undefined) return yield* invalid("`create` needs `title`.");
          const detail = yield* agents
            .upsertItem({
              agentId,
              title,
              ...fields,
              ...(input.status === undefined ? {} : { status: input.status }),
              ...(question === undefined ? {} : { question }),
            })
            .pipe(mapped);
          return itemsResult(detail, newest(detail));
        }
        case "update": {
          if (itemId === undefined) return yield* invalid("`update` needs `itemId`.");
          const detail = yield* agents
            .upsertItem({
              agentId,
              itemId,
              ...fields,
              ...(title === undefined ? {} : { title }),
              ...(input.status === undefined ? {} : { status: input.status }),
              ...(input.question === undefined ? {} : { question: input.question }),
              ...(input.answer === undefined ? {} : { answer: input.answer }),
            })
            .pipe(mapped);
          return itemsResult(detail, touchedBy(itemId));
        }
        case "ask": {
          if (question === undefined && title === undefined) {
            return yield* invalid("`ask` needs `question` or `title`.");
          }
          const asked = {
            agentId,
            ...fields,
            status: "needs_you" as const,
            question: question ?? title ?? null,
          };
          const detail = yield* agents
            .upsertItem(
              itemId === undefined
                ? { ...asked, title: title ?? question ?? "" }
                : { ...asked, itemId, ...(title === undefined ? {} : { title }) },
            )
            .pipe(mapped);
          return itemsResult(detail, itemId === undefined ? newest(detail) : touchedBy(itemId));
        }
        case "answer": {
          const answer = nonEmpty(input.answer);
          if (itemId === undefined || answer === undefined) {
            return yield* invalid("`answer` needs `itemId` and `answer`.");
          }
          const detail = yield* agents
            .answerItem({
              agentId,
              itemId,
              answer,
              ...(input.status === "done" || input.status === "working"
                ? { nextStatus: input.status }
                : {}),
            })
            .pipe(mapped);
          return itemsResult(detail, touchedBy(itemId));
        }
        case "close": {
          if (itemId === undefined) return yield* invalid("`close` needs `itemId`.");
          const detail = yield* agents
            .upsertItem({
              agentId,
              itemId,
              ...fields,
              status: input.status === "canceled" ? "canceled" : "done",
            })
            .pipe(mapped);
          return itemsResult(detail, touchedBy(itemId));
        }
      }
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof AgentManagerToolkit.tools>;

export const layer = McpToolAccess.toLayer(AgentManagerToolkit, handlers);
