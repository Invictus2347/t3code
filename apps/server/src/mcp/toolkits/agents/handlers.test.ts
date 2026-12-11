import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type { Tool } from "effect/ai";

import * as PersistentAgentService from "../../../agents/PersistentAgentService.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as AgentHandlers from "./handlers.ts";
import { AgentManagerToolkit } from "./tools.ts";

const chat = ThreadId.make("thread:agent-chat");
const stranger = ThreadId.make("thread:stranger");

const scopeFor = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:agents"),
  requestNamespace: `provider-session:${threadId}`,
  thread: {
    threadId,
    providerSessionId: `provider-session:${threadId}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
});

const agentsLayer = PersistentAgentService.layer.pipe(
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-agent-tools-" }).pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

/** Calls one tool as `threadId`, returning the result or the declared failure. */
const callWithScope =
  (scope: McpInvocationContext.McpInvocationScope) =>
  <Name extends keyof typeof AgentManagerToolkit.tools>(
    name: Name,
    params: Tool.Parameters<(typeof AgentManagerToolkit.tools)[Name]>,
  ) =>
    Effect.gen(function* () {
      const toolkit = yield* AgentManagerToolkit.pipe(
        Effect.provide(McpToolAccess.HandlersLayer.layer(AgentHandlers.layer)),
      );
      const results = yield* toolkit
        .handle(name, params as never)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.orDie);
      return results.at(-1)?.result as Record<string, unknown>;
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
          McpToolAccessTestkit.liveThreadsLayer,
        ),
      ),
    );

const callAs = (threadId: ThreadId) => callWithScope(scopeFor(threadId));

it.effect("an agent's chat manages its own memory and items without naming itself", () =>
  Effect.gen(function* () {
    const agents = yield* PersistentAgentService.PersistentAgentService;
    const { agent } = yield* agents.create({ name: "Atlas" });
    yield* agents.attachThread({ agentId: agent.id, threadId: chat });
    const call = callAs(chat);

    const appended = yield* call("t3_agent_memory", {
      action: "append",
      lines: ["Deploys on Fridays"],
    });
    assert.strictEqual(appended.memory, "- Deploys on Fridays\n");
    const read = yield* call("t3_agent_memory", { action: "read" });
    assert.include(read.soul as string, "project manager");
    assert.deepEqual(read.topics, []);
    const history = (yield* agents.get({ agentId: agent.id })).recentMemoryHistory;
    assert.strictEqual(history[0]?.author, "agent");

    const asked = yield* call("t3_agent_items", {
      action: "ask",
      question: "Ship on Friday?",
      choices: ["Yes", "No"],
    });
    assert.deepInclude(asked.item as object, {
      number: 1,
      status: "needs_you",
      title: "Ship on Friday?",
      question: "Ship on Friday?",
      choices: ["Yes", "No"],
    });
    const answered = yield* call("t3_agent_items", {
      action: "answer",
      itemId: "#1",
      answer: "Yes",
    });
    assert.deepInclude(answered.item as object, { status: "working", answer: "Yes" });
    const closed = yield* call("t3_agent_items", { action: "close", itemId: "1" });
    assert.deepInclude(closed.item as object, { status: "done" });
    assert.deepEqual(closed.items, []);
    const done = yield* call("t3_agent_items", { action: "list", status: "done" });
    assert.lengthOf(done.items as ReadonlyArray<unknown>, 1);

    const overview = yield* call("t3_agent_overview", {});
    assert.deepInclude(overview.agent as object, { id: agent.id });
  }).pipe(Effect.provide(agentsLayer)),
);

it.effect(
  "a thread outside any agent must name one, and gets the request's own mistakes back",
  () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const { agent } = yield* agents.create({ name: "Atlas" });
      const call = callAs(stranger);

      const unnamed = yield* call("t3_agent_overview", {});
      assert.deepInclude(unnamed, {
        _tag: "OrchestratorMcpFailure",
        code: "invalid_request",
        message: "Pass agentId: this thread is not a persistent agent's chat.",
      });

      const missingTitle = yield* call("t3_agent_items", { agentId: agent.id, action: "create" });
      assert.deepInclude(missingTitle, {
        code: "invalid_request",
        message: "`create` needs `title`.",
      });

      const missingItem = yield* call("t3_agent_items", {
        agentId: agent.id,
        action: "close",
        itemId: "7",
      });
      assert.deepInclude(missingItem, {
        code: "invalid_request",
        message: "The agent or item was not found.",
      });

      const named = yield* call("t3_agent_memory", {
        agentId: agent.id,
        action: "write_topic",
        topic: "release",
        text: "v2 ships Friday",
      });
      assert.deepEqual(named, { topic: "release", topics: ["release"] });
    }).pipe(Effect.provide(agentsLayer)),
);

it.effect("rejects write_topic with omitted text without deleting the existing topic", () =>
  Effect.gen(function* () {
    const agents = yield* PersistentAgentService.PersistentAgentService;
    const { agent } = yield* agents.create({ name: "Atlas" });
    yield* agents.attachThread({ agentId: agent.id, threadId: chat });
    yield* agents.writeTopic({ agentId: agent.id, topic: "release", content: "v2 ships Friday" });
    const call = callAs(chat);

    const omittedText = yield* call("t3_agent_memory", {
      action: "write_topic",
      topic: "release",
    });
    assert.deepInclude(omittedText, {
      code: "invalid_request",
      message: '`write_topic` needs `text` (pass "" to delete).',
    });

    const stillPresent = yield* call("t3_agent_memory", {
      action: "read_topic",
      topic: "release",
    });
    assert.deepEqual(stillPresent, { topic: "release", content: "v2 ships Friday" });
  }).pipe(Effect.provide(agentsLayer)),
);

it.effect(
  "denies t3_agent_overview without orchestration capability and refuses outside-client mutations",
  () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const { agent } = yield* agents.create({ name: "Atlas" });
      yield* agents.attachThread({ agentId: agent.id, threadId: chat });

      const missingCapScope: McpInvocationContext.McpInvocationScope = {
        ...scopeFor(chat),
        capabilities: new Set(["worktree"]),
      };
      const deniedOverview = yield* callWithScope(missingCapScope)("t3_agent_overview", {});
      assert.deepInclude(deniedOverview, { code: "capability_denied" });

      const outsideClientScope: McpInvocationContext.McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:agents"),
        requestNamespace: "client:external",
        thread: undefined,
        client: { sessionId: "external-1", label: "External MCP", access: "full-access" },
        capabilities: new Set(["orchestration"]),
        issuedAt: 0,
      };
      const callOutside = callWithScope(outsideClientScope);
      const deniedMemory = yield* callOutside("t3_agent_memory", {
        agentId: agent.id,
        action: "append",
        lines: ["Outside write"],
      });
      assert.deepInclude(deniedMemory, { code: "thread_credential_required" });

      const deniedItems = yield* callOutside("t3_agent_items", {
        agentId: agent.id,
        action: "create",
        title: "Outside item",
      });
      assert.deepInclude(deniedItems, { code: "thread_credential_required" });
    }).pipe(Effect.provide(agentsLayer)),
);
