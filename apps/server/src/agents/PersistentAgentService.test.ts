import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, ThreadId, type ScheduledTask } from "@t3tools/contracts";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import * as ServerConfig from "../config.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import type { ActiveShellIndexEntry } from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as PersistentAgentService from "./PersistentAgentService.ts";

const base = ServerConfig.layerTest(process.cwd(), { prefix: "t3-agents-" }).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const serviceLayer = PersistentAgentService.layer.pipe(Layer.provideMerge(base));

const agentFile = Effect.fn(function* (slug: string, ...segments: ReadonlyArray<string>) {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return path.join(config.stateDir, "agents", slug, ...segments);
});

const reasonOf = <A, R>(effect: Effect.Effect<A, { readonly reason: string }, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.reason),
  );

const provideWrappedAgents = <A, E, R>(
  fs: FileSystem.FileSystem,
  effect: Effect.Effect<A, E, PersistentAgentService.PersistentAgentService | R>,
) =>
  effect.pipe(
    Effect.provide(
      PersistentAgentService.layer.pipe(Layer.provide(Layer.succeed(FileSystem.FileSystem, fs))),
    ),
  );

describe("PersistentAgentService", () => {
  it.effect("creates agents with unique slugs and their starter files", () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const fileSystem = yield* FileSystem.FileSystem;

      const first = yield* agents.create({ name: "Release Bot!", templateId: "release-shepherd" });
      const second = yield* agents.create({
        name: "release bot",
        soul: "Custom soul",
        projectIds: [ProjectId.make("project-a")],
      });

      assert.strictEqual(first.agent.slug, "release-bot");
      assert.strictEqual(first.agent.avatar.sprite, "spartan");
      assert.strictEqual(second.agent.slug, "release-bot-2");
      assert.strictEqual(second.agent.avatar.sprite, "kevin");
      assert.include(first.soul, "I shepherd releases.");
      assert.strictEqual(second.soul, "Custom soul");
      assert.strictEqual(second.agent.primaryProjectId, "project-a");
      assert.isTrue(second.agent.isolateWorkersInWorktrees);
      assert.isTrue(yield* fileSystem.exists(yield* agentFile("release-bot-2", "items.json")));

      const explicitSprite = yield* agents.create({
        name: "Owl QA",
        avatar: { emoji: "🧪", accent: "violet", sprite: "owl" },
      });
      const reloaded = yield* agents.get({ agentId: explicitSprite.agent.id });
      assert.strictEqual(reloaded.agent.avatar.sprite, "owl");
      yield* agents.delete({ agentId: explicitSprite.agent.id });

      const { agents: listed } = yield* agents.list();
      assert.deepEqual(
        listed.map((summary) => summary.agent.slug),
        ["release-bot", "release-bot-2"],
      );
      assert.strictEqual(listed[1]?.soulPreview, "Custom soul");

      yield* agents.delete({ agentId: first.agent.id });
      assert.isFalse(yield* fileSystem.exists(yield* agentFile("release-bot")));
      assert.strictEqual(yield* reasonOf(agents.get({ agentId: first.agent.id })), "not-found");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("loads a legacy registry.json without sprite fields and without quarantining it", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const agentsDir = path.join(config.stateDir, "agents");
      const legacyAgentDir = path.join(agentsDir, "legacy-pm");
      yield* fileSystem.makeDirectory(legacyAgentDir, { recursive: true });
      yield* fileSystem.writeFileString(path.join(legacyAgentDir, "SOUL.md"), "Legacy soul");
      yield* fileSystem.writeFileString(
        path.join(agentsDir, "registry.json"),
        JSON.stringify({
          version: 1,
          agents: [
            {
              id: "agent-legacy-1",
              slug: "legacy-pm",
              name: "Legacy PM",
              role: "Legacy coordinator",
              avatar: { emoji: "🧭", accent: "blue" },
              projectIds: [],
              primaryProjectId: null,
              defaultModelSelection: null,
              runtimeMode: "full-access",
              isolateWorkersInWorktrees: true,
              paused: false,
              primaryThreadId: null,
              threadIds: [],
              order: 0,
              createdAt: "2026-12-01T00:00:00.000Z",
              updatedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        }),
      );

      yield* Effect.gen(function* () {
        const agents = yield* PersistentAgentService.PersistentAgentService;
        const { agents: listed } = yield* agents.list();
        assert.strictEqual(listed.length, 1);
        assert.deepEqual(listed[0]?.agent.avatar, { emoji: "🧭", accent: "blue" });
        assert.isFalse(yield* fileSystem.exists(path.join(agentsDir, "registry.json.unreadable")));
      }).pipe(Effect.provide(PersistentAgentService.layer));
    }).pipe(Effect.provide(base)),
  );

  it.effect("keeps memory history and topics inside the agent's folder", () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const { agent } = yield* agents.create({ name: "Atlas" });
      const agentId = agent.id;

      yield* agents.mutateMemory({
        agentId,
        mode: "append",
        lines: ["Uses pnpm"],
        author: "agent",
      });
      yield* agents.mutateMemory({ agentId, mode: "append", lines: ["uses PNPM"] });
      const detail = yield* agents.mutateMemory({ agentId, mode: "remove", text: "- uses pnpm" });
      assert.strictEqual(detail.memory, "");
      assert.deepEqual(
        detail.recentMemoryHistory.map(({ author, added, removed }) => ({
          author,
          added,
          removed,
        })),
        [
          { author: "user", added: [], removed: ["- Uses pnpm"] },
          { author: "agent", added: ["- Uses pnpm"], removed: [] },
        ],
      );
      assert.strictEqual(
        yield* reasonOf(agents.mutateMemory({ agentId, mode: "append" })),
        "invalid-input",
      );

      const withTopic = yield* agents.writeTopic({
        agentId,
        topic: "release",
        content: "v2 notes",
      });
      assert.deepEqual(withTopic.topics, ["release"]);
      assert.deepEqual(yield* agents.readTopic({ agentId, topic: "release" }), {
        topic: "release",
        content: "v2 notes",
      });
      assert.strictEqual(
        yield* reasonOf(agents.readTopic({ agentId, topic: "../registry" })),
        "invalid-topic",
      );
      assert.deepEqual(
        (yield* agents.writeTopic({ agentId, topic: "release", content: "  " })).topics,
        [],
      );
      assert.strictEqual(
        yield* reasonOf(agents.readTopic({ agentId, topic: "release" })),
        "not-found",
      );
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("numbers items and finds them by id or number", () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const { agent } = yield* agents.create({ name: "Atlas" });
      const agentId = agent.id;

      yield* agents.upsertItem({ agentId, title: "Plan release" });
      const asked = yield* agents.upsertItem({
        agentId,
        title: "Pick a date",
        status: "needs_you",
        question: "Friday or Monday?",
        choices: ["Friday", "Monday"],
      });
      const second = asked.items[1]!;
      assert.strictEqual(second.number, 2);

      const answered = yield* agents.answerItem({ agentId, itemId: "#2", answer: "Friday" });
      assert.strictEqual(answered.items[1]?.status, "working");
      assert.strictEqual(answered.items[1]?.answer, "Friday");

      const closed = yield* agents.upsertItem({ agentId, itemId: second.id, status: "done" });
      assert.isNotNull(closed.items[1]?.closedAt);
      const reopened = yield* agents.upsertItem({ agentId, itemId: "2", status: "planned" });
      assert.isNull(reopened.items[1]?.closedAt);

      const remaining = yield* agents.deleteItem({ agentId, itemId: "1" });
      assert.deepEqual(
        remaining.items.map((item) => item.number),
        [2],
      );
      assert.strictEqual(yield* reasonOf(agents.deleteItem({ agentId, itemId: "9" })), "not-found");
      assert.strictEqual(
        yield* reasonOf(agents.upsertItem({ agentId, status: "planned" })),
        "invalid-input",
      );
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("delivers the preamble once per native thread, then only changes", () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const fileSystem = yield* FileSystem.FileSystem;
      const threadId = ThreadId.make("thread:agent-chat");
      const session = { threadId, nativeThreadId: "native-1" };

      assert.strictEqual((yield* agents.buildTurnContext(session)).text, "");

      const { agent } = yield* agents.create({ name: "Atlas", soul: "Be brief." });
      yield* agents.attachThread({ agentId: agent.id, threadId });
      assert.strictEqual((yield* agents.findByThreadId(threadId))?.id, agent.id);

      const first = yield* agents.buildTurnContext(session);
      assert.include(first.text, "You are Atlas");
      assert.include(first.text, "Be brief.");
      assert.strictEqual((yield* agents.buildTurnContext(session)).text, "");
      // A new native thread (a resumed or replaced provider session) gets the full preamble again.
      assert.include(
        (yield* agents.buildTurnContext({ threadId, nativeThreadId: "native-2" })).text,
        "You are Atlas",
      );

      yield* agents.mutateMemory({ agentId: agent.id, mode: "append", lines: ["Ships Fridays"] });
      const delta = yield* agents.buildTurnContext(session);
      assert.include(delta.text, "Added:\n- Ships Fridays");
      assert.notInclude(delta.text, "You are Atlas");

      // The turn never reached the provider: the same change is sent again next time.
      yield* delta.rollback;
      assert.include((yield* agents.buildTurnContext(session)).text, "- Ships Fridays");

      yield* fileSystem.writeFileString(yield* agentFile(agent.slug, "SOUL.md"), "Be thorough.");
      assert.include(
        (yield* agents.buildTurnContext(session)).text,
        "Your SOUL.md was updated outside this chat",
      );

      // The registry survives a restart, so the thread still resolves to its agent.
      const restarted = yield* PersistentAgentService.PersistentAgentService.pipe(
        Effect.provide(PersistentAgentService.layer),
      );
      assert.strictEqual((yield* restarted.findByThreadId(threadId))?.id, agent.id);

      yield* agents.delete({ agentId: agent.id });
      assert.isNull(yield* agents.findByThreadId(threadId));
      assert.strictEqual((yield* agents.buildTurnContext(session)).text, "");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("moves a thread between agents", () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const threadId = ThreadId.make("thread:shared");
      const first = yield* agents.create({ name: "First" });
      const second = yield* agents.create({ name: "Second" });

      yield* agents.attachThread({ agentId: first.agent.id, threadId });
      const moved = yield* agents.attachThread({ agentId: second.agent.id, threadId });

      assert.deepEqual(moved.threadIds, [threadId]);
      assert.strictEqual(moved.primaryThreadId, threadId);
      const before = yield* agents.get({ agentId: first.agent.id });
      assert.deepEqual(before.agent.threadIds, []);
      assert.isNull(before.agent.primaryThreadId);
      assert.strictEqual((yield* agents.findByThreadId(threadId))?.id, second.agent.id);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("overview gathers the agent's projects, threads, child workers and tasks", () => {
    const projectId = ProjectId.make("project:managed");
    const chat = ThreadId.make("thread:chat");
    const worker = ThreadId.make("thread:worker");
    const elsewhere = ThreadId.make("thread:elsewhere");
    const shells = [
      { ...McpToolAccessTestkit.liveThreadShell(chat), projectId },
      {
        ...McpToolAccessTestkit.liveThreadShell(worker),
        lineage: { rootThreadId: chat, parentThreadId: chat, relationshipToParent: "subagent" },
        branch: "fix/login",
      },
      McpToolAccessTestkit.liveThreadShell(elsewhere),
    ] as const;
    const entries = shells.map((shell): ActiveShellIndexEntry => ({
      id: shell.id,
      projectId: shell.projectId,
      lineage: shell.lineage,
      settledOverride: null,
      settledAt: null,
      mayBeLive: true,
      hasRemoteTasks: false,
    }));
    const task = (id: string, overrides: Partial<ScheduledTask>) =>
      ({
        id,
        title: id,
        enabled: true,
        nextRunAt: null,
        threadId: null,
        ...overrides,
      }) as ScheduledTask;
    const stores = Layer.mergeAll(
      Layer.mock(ProjectionStore.ProjectionStoreV2)({
        listActiveShellIndex: () => Effect.succeed(entries),
        getShellSnapshot: (options) =>
          Effect.succeed({
            schemaVersion: 1,
            snapshotSequence: 1,
            threads: shells.filter((shell) => options?.threadIds?.includes(shell.id)),
            archivedThreads: [],
          }),
      }),
      Layer.mock(ProjectStore.ProjectStoreV2)({
        list: () =>
          Effect.succeed([
            {
              projectId,
              title: "Managed",
              workspaceRoot: "/work/managed",
              defaultThreadEnvMode: "worktree",
            } as ProjectStore.ProjectRow,
          ]),
      }),
      Layer.mock(ScheduledTaskService.ScheduledTaskService)({
        list: () =>
          Effect.succeed({
            tasks: [
              task("bound-to-project", { projectId }),
              task("bound-to-chat", { projectId: ProjectId.make("other"), threadId: chat }),
              task("unrelated", { projectId: ProjectId.make("other") }),
            ],
          }),
      }),
    );
    return Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const { agent } = yield* agents.create({ name: "Atlas", projectIds: [projectId] });
      yield* agents.attachThread({ agentId: agent.id, threadId: chat });
      yield* agents.upsertItem({ agentId: agent.id, title: "Ship login fix" });

      const overview = yield* agents.overview({ agentId: agent.id });

      assert.deepEqual(overview.projects, [
        {
          id: projectId,
          name: "Managed",
          workspaceRoot: "/work/managed",
          defaultThreadEnvMode: "worktree",
        },
      ]);
      const threads = new Map(overview.managedThreads.map((thread) => [thread.id, thread]));
      assert.deepEqual([...threads.keys()].toSorted(), [chat, worker]);
      assert.isTrue(threads.get(chat)?.isAgentChat);
      assert.isTrue(threads.get(worker)?.isChildWorker);
      assert.strictEqual(threads.get(worker)?.branch, "fix/login");
      assert.deepEqual(
        overview.scheduledTasks.map((summary) => summary.id),
        ["bound-to-project", "bound-to-chat"],
      );
      assert.deepEqual(
        overview.items.map((item) => item.title),
        ["Ship login fix"],
      );
    }).pipe(
      Effect.provide(
        PersistentAgentService.layer.pipe(Layer.provideMerge(Layer.merge(base, stores))),
      ),
    );
  });

  it.effect("protects registry bytes on read failure and failed quarantine", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const agentsRoot = path.join(config.stateDir, "agents");
      const registryPath = path.join(agentsRoot, "registry.json");

      // 1. Non-NotFound read error starts empty, blocks writes, and preserves existing bytes.
      const validBytes = '{"version":1,"agents":[]}';
      yield* fs.makeDirectory(agentsRoot, { recursive: true });
      yield* fs.writeFileString(registryPath, validBytes);
      const readDeniedFs: FileSystem.FileSystem = {
        ...fs,
        readFileString: (file, encoding) =>
          file === registryPath
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "readFileString",
                  pathOrDescriptor: file,
                }),
              )
            : fs.readFileString(file, encoding),
      };
      yield* provideWrappedAgents(
        readDeniedFs,
        Effect.gen(function* () {
          const agents = yield* PersistentAgentService.PersistentAgentService;
          assert.deepEqual((yield* agents.list()).agents, []);
          assert.strictEqual(
            yield* reasonOf(agents.create({ name: "ShouldFail" })),
            "storage-failed",
          );
        }),
      );
      assert.strictEqual(yield* fs.readFileString(registryPath), validBytes);

      // 2. Corrupt registry with failed quarantine rename blocks writes and preserves corrupt bytes.
      const corruptBytes = "{not-valid-json";
      yield* fs.writeFileString(registryPath, corruptBytes);
      const renameDeniedFs: FileSystem.FileSystem = {
        ...fs,
        rename: (from, to) =>
          from === registryPath
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "rename",
                  pathOrDescriptor: from,
                }),
              )
            : fs.rename(from, to),
      };
      yield* provideWrappedAgents(
        renameDeniedFs,
        Effect.gen(function* () {
          const agents = yield* PersistentAgentService.PersistentAgentService;
          assert.deepEqual((yield* agents.list()).agents, []);
          assert.strictEqual(
            yield* reasonOf(agents.create({ name: "AlsoBlocked" })),
            "storage-failed",
          );
        }),
      );
      assert.strictEqual(yield* fs.readFileString(registryPath), corruptBytes);
    }).pipe(Effect.provide(base)),
  );

  it.effect("rejects symlinked leaf topic, memory directory, and agents root", () =>
    Effect.gen(function* () {
      if (!symlinksSupported) return;
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const outsideDir = path.join(config.stateDir, "outside");
      const outsideSentinel = path.join(outsideDir, "secret.txt");
      yield* fs.makeDirectory(outsideDir, { recursive: true });
      yield* fs.writeFileString(outsideSentinel, "TOP_SECRET");

      yield* Effect.gen(function* () {
        const agents = yield* PersistentAgentService.PersistentAgentService;
        const { agent } = yield* agents.create({ name: "Atlas" });
        const memoryDir = yield* agentFile(agent.slug, "memory");

        // (a) Symlinked leaf topic.
        yield* fs.makeDirectory(memoryDir, { recursive: true });
        yield* fs.symlink(outsideSentinel, path.join(memoryDir, "leak.md"));
        assert.strictEqual(
          yield* reasonOf(agents.readTopic({ agentId: agent.id, topic: "leak" })),
          "invalid-topic",
        );
        assert.strictEqual(
          yield* reasonOf(
            agents.writeTopic({ agentId: agent.id, topic: "leak", content: "overwrite" }),
          ),
          "invalid-topic",
        );
        assert.strictEqual(yield* fs.readFileString(outsideSentinel), "TOP_SECRET");

        // (b) Symlinked memory directory.
        const second = yield* agents.create({ name: "Hermes" });
        const secondMemoryDir = yield* agentFile(second.agent.slug, "memory");
        yield* fs.symlink(outsideDir, secondMemoryDir);
        assert.strictEqual(
          yield* reasonOf(agents.readTopic({ agentId: second.agent.id, topic: "secret" })),
          "invalid-topic",
        );
        assert.strictEqual(
          yield* reasonOf(
            agents.writeTopic({ agentId: second.agent.id, topic: "new-note", content: "pwned" }),
          ),
          "invalid-topic",
        );
        assert.isFalse(yield* fs.exists(path.join(outsideDir, "new-note.md")));
        assert.strictEqual(yield* fs.readFileString(outsideSentinel), "TOP_SECRET");
      }).pipe(Effect.provide(PersistentAgentService.layer));

      // (c) Symlinked agents root directory.
      const agentsRoot = path.join(config.stateDir, "agents");
      yield* fs.remove(agentsRoot, { recursive: true, force: true });
      yield* fs.symlink(outsideDir, agentsRoot);
      yield* Effect.gen(function* () {
        const agents = yield* PersistentAgentService.PersistentAgentService;
        assert.deepEqual((yield* agents.list()).agents, []);
        assert.strictEqual(
          yield* reasonOf(agents.create({ name: "BlockedRoot" })),
          "storage-failed",
        );
      }).pipe(Effect.provide(PersistentAgentService.layer));
      assert.isFalse(yield* fs.exists(path.join(outsideDir, "registry.json")));
      assert.strictEqual(yield* fs.readFileString(outsideSentinel), "TOP_SECRET");
    }).pipe(Effect.provide(base)),
  );

  it.effect("delivers policy deltas when paused or isolation changes on same native thread", () =>
    Effect.gen(function* () {
      const agents = yield* PersistentAgentService.PersistentAgentService;
      const threadId = ThreadId.make("thread:policy-chat");
      const session = { threadId, nativeThreadId: "native-1" };
      const { agent } = yield* agents.create({ name: "Atlas" });
      yield* agents.attachThread({ agentId: agent.id, threadId });

      const first = yield* agents.buildTurnContext(session);
      assert.include(first.text, "Status: active.");
      assert.strictEqual((yield* agents.buildTurnContext(session)).text, "");

      yield* agents.update({ agentId: agent.id, paused: true });
      const pausedDelta = yield* agents.buildTurnContext(session);
      assert.include(pausedDelta.text, "Your agent settings were updated");
      assert.include(pausedDelta.text, "Status: PAUSED.");

      yield* agents.update({ agentId: agent.id, isolateWorkersInWorktrees: false });
      const isolationDelta = yield* agents.buildTurnContext(session);
      assert.include(isolationDelta.text, "Worker worktree isolation: OFF.");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect(
    "caps history at 200 entries, repairs failed appends on retry, preserves monotonic numbers, and enforces 500 open-item cap",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        let failHistoryRename = false;
        const wrappedFs: FileSystem.FileSystem = {
          ...fs,
          rename: (from, to) =>
            failHistoryRename && path.basename(to) === "memory-history.jsonl"
              ? Effect.fail(
                  PlatformError.systemError({
                    _tag: "PermissionDenied",
                    module: "FileSystem",
                    method: "rename",
                    pathOrDescriptor: to,
                  }),
                )
              : fs.rename(from, to),
        };

        yield* provideWrappedAgents(
          wrappedFs,
          Effect.gen(function* () {
            const agents = yield* PersistentAgentService.PersistentAgentService;
            const { agent } = yield* agents.create({ name: "Atlas" });

            // Seed 205 history entries via mutations and verify journal line retention is capped at 200.
            for (let index = 1; index <= 205; index++) {
              yield* agents.mutateMemory({
                agentId: agent.id,
                mode: "append",
                lines: [`Fact ${index}`],
              });
            }
            const historyRaw = yield* fs.readFileString(
              yield* agentFile(agent.slug, "memory-history.jsonl"),
            );
            const historyLines = historyRaw.trim().split("\n").filter(Boolean);
            assert.isAtMost(historyLines.length, 200);

            // Simulate a failed history append after MEMORY.md updated, then retry identical call.
            failHistoryRename = true;
            assert.strictEqual(
              yield* reasonOf(
                agents.mutateMemory({ agentId: agent.id, mode: "append", lines: ["Retry fact"] }),
              ),
              "storage-failed",
            );
            failHistoryRename = false;
            const repaired = yield* agents.mutateMemory({
              agentId: agent.id,
              mode: "append",
              lines: ["Retry fact"],
            });
            const retryEntries = repaired.recentMemoryHistory.filter((entry) =>
              entry.added.includes("- Retry fact"),
            );
            assert.lengthOf(retryEntries, 1);

            // Monotonic item numbers: create #1, #2 -> delete #2 -> next create is #3.
            yield* agents.upsertItem({ agentId: agent.id, title: "One" });
            const two = yield* agents.upsertItem({ agentId: agent.id, title: "Two" });
            const secondId = two.items.find((item) => item.number === 2)!.id;
            yield* agents.deleteItem({ agentId: agent.id, itemId: secondId });
            const three = yield* agents.upsertItem({ agentId: agent.id, title: "Three" });
            assert.isDefined(
              three.items.find((item) => item.number === 3 && item.title === "Three"),
            );
            assert.strictEqual(
              yield* reasonOf(agents.answerItem({ agentId: agent.id, itemId: "#2", answer: "No" })),
              "not-found",
            );

            // 500 open-item cap: fill up to 500 open items, assert 501st rejects, closing one frees slot.
            const currentCount = three.items.length;
            for (let number = currentCount + 1; number <= 500; number++) {
              yield* agents.upsertItem({ agentId: agent.id, title: `Open ${number}` });
            }
            assert.strictEqual(
              yield* reasonOf(agents.upsertItem({ agentId: agent.id, title: "Open 501st" })),
              "invalid-input",
            );
            yield* agents.upsertItem({ agentId: agent.id, itemId: "#1", status: "done" });
            const afterEvict = yield* agents.upsertItem({
              agentId: agent.id,
              title: "Open after close",
            });
            assert.lengthOf(afterEvict.items, 500);
            assert.isUndefined(afterEvict.items.find((item) => item.number === 1));
          }),
        );
      }).pipe(Effect.provide(base)),
  );

  it.effect("caches unchanged agent files on turn context and invalidates on atomic replace", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      let fileReads = 0;
      const countingFs: FileSystem.FileSystem = {
        ...fs,
        readFileString: (file, encoding) => {
          const baseName = path.basename(file);
          if (baseName === "SOUL.md" || baseName === "MEMORY.md" || baseName === "release.md") {
            fileReads += 1;
          }
          return fs.readFileString(file, encoding);
        },
      };

      yield* provideWrappedAgents(
        countingFs,
        Effect.gen(function* () {
          const agents = yield* PersistentAgentService.PersistentAgentService;
          const threadId = ThreadId.make("thread:cache-chat");
          const session = { threadId, nativeThreadId: "native-cache" };
          const { agent } = yield* agents.create({ name: "Atlas", soul: "Initial soul" });
          yield* agents.writeTopic({ agentId: agent.id, topic: "release", content: "v1" });
          yield* agents.attachThread({ agentId: agent.id, threadId });

          fileReads = 0;
          const first = yield* agents.buildTurnContext(session);
          assert.include(first.text, "Initial soul");
          assert.isAbove(fileReads, 0);

          fileReads = 0;
          const second = yield* agents.buildTurnContext(session);
          assert.strictEqual(second.text, "");
          assert.strictEqual(fileReads, 0);

          // Atomic replace outside the service allocates a new inode/size and must invalidate cache.
          const soulPath = yield* agentFile(agent.slug, "SOUL.md");
          const tempSoulPath = `${soulPath}.external.tmp`;
          yield* fs.writeFileString(tempSoulPath, "Externally replaced soul content");
          yield* fs.rename(tempSoulPath, soulPath);

          const third = yield* agents.buildTurnContext(session);
          assert.include(third.text, "Your SOUL.md was updated outside this chat");
          assert.include(third.text, "Externally replaced soul content");
        }),
      );
    }).pipe(Effect.provide(base)),
  );
});
