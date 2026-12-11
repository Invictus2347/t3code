import {
  DEFAULT_RUNTIME_MODE,
  PERSISTENT_AGENT_SLUG_PATTERN,
  PERSISTENT_AGENT_TEMPLATES,
  PersistentAgentId,
  PersistentAgentItem,
  PositiveInt,
  type PersistentAgentAnswerItemInput,
  type PersistentAgentAttachThreadInput,
  type PersistentAgentCreateInput,
  type PersistentAgentDeleteItemInput,
  type PersistentAgentDetail,
  type PersistentAgentItemStatus,
  type PersistentAgentManagedProject,
  type PersistentAgentManagedThread,
  PersistentAgentMemoryHistoryEntry,
  type PersistentAgentMutateMemoryInput,
  type PersistentAgentOverview,
  type PersistentAgentReadTopicInput,
  PersistentAgentRecord,
  type PersistentAgentRefInput,
  PersistentAgentRpcError,
  type PersistentAgentsListResult,
  type PersistentAgentTopicContent,
  PersistentAgentTopicSchema,
  type PersistentAgentUpdateInput,
  type PersistentAgentUpsertItemInput,
  type PersistentAgentWriteSoulInput,
  type PersistentAgentWriteTopicInput,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import {
  buildPersistentAgentDelta,
  buildPersistentAgentPreamble,
  type DeliveredAgentContext,
  fingerprintPolicy,
  fingerprintText,
} from "./agentPreamble.ts";
import { applyMemoryMutation, loadedMemoryLines } from "./memoryLines.ts";

const RegistryFile = Schema.Struct({
  version: Schema.Literal(1),
  agents: Schema.Array(PersistentAgentRecord),
});
const ItemsFile = Schema.Struct({
  version: Schema.Literal(1),
  nextNumber: Schema.optionalKey(PositiveInt),
  items: Schema.Array(PersistentAgentItem),
});
const PendingHistoryFile = Schema.Struct({
  expectedMemoryHash: Schema.String,
  entry: PersistentAgentMemoryHistoryEntry,
});
const decodeRegistry = Schema.decodeUnknownEffect(Schema.fromJsonString(RegistryFile));
const encodeRegistry = Schema.encodeEffect(Schema.fromJsonString(RegistryFile));
const decodeItems = Schema.decodeUnknownEffect(Schema.fromJsonString(ItemsFile));
const encodeItems = Schema.encodeEffect(Schema.fromJsonString(ItemsFile));
const decodePendingHistory = Schema.decodeUnknownEffect(Schema.fromJsonString(PendingHistoryFile));
const encodePendingHistory = Schema.encodeEffect(Schema.fromJsonString(PendingHistoryFile));
const isPersistentAgentRpcError = Schema.is(PersistentAgentRpcError);
const encodeHistoryEntry = Schema.encodeEffect(
  Schema.fromJsonString(PersistentAgentMemoryHistoryEntry),
);
const decodeHistoryEntry = Schema.decodeUnknownOption(
  Schema.fromJsonString(PersistentAgentMemoryHistoryEntry),
);
const decodeTopic = Schema.decodeUnknownEffect(PersistentAgentTopicSchema);
const isTopic = Schema.is(PersistentAgentTopicSchema);

const SOUL_FILE = "SOUL.md";
const MEMORY_FILE = "MEMORY.md";
const ITEMS_FILE = "items.json";
const HISTORY_FILE = "memory-history.jsonl";
const PENDING_HISTORY_FILE = "pending-history.json";
const TOPICS_DIR = "memory";
const MAX_TEXT_CHARS = 256_000;
const MAX_SLUG_SUFFIX = 99;
const RECENT_HISTORY = 20;
const MAX_HISTORY_ENTRIES = 200;
const MAX_ITEMS = 500;
const RECENT_CLOSED_ITEMS = 10;
const MAX_MANAGED_THREADS = 50;
const EMPTY_TEXT_HASH = fingerprintText("");
const OPEN_STATUSES = new Set<PersistentAgentItemStatus>([
  "needs_you",
  "working",
  "waiting",
  "planned",
]);

const fail = (reason: PersistentAgentRpcError["reason"]) =>
  Effect.fail(new PersistentAgentRpcError({ reason }));

// The wire error carries only a reason, so the cause is logged here before it is dropped.
const storageFailed = (operation: string) => (cause: unknown) =>
  Effect.logWarning("Persistent agent storage failed.", cause).pipe(
    Effect.annotateLogs({ operation }),
    Effect.andThen(fail("storage-failed")),
  );

const slugify = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");

const isOpen = (status: PersistentAgentItemStatus) => OPEN_STATUSES.has(status);

const unique = <A>(values: ReadonlyArray<A>) => [...new Set(values)];

const soulPreview = (soul: string) => {
  const line = soul
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text.length > 0 && !text.startsWith("#"));
  return line === undefined ? null : line.slice(0, 160);
};

const sessionKey = (threadId: ThreadId, nativeThreadId: string) =>
  `${threadId}\u0000${nativeThreadId}`;

export class PersistentAgentService extends Context.Service<
  PersistentAgentService,
  {
    readonly list: () => Effect.Effect<PersistentAgentsListResult, PersistentAgentRpcError>;
    readonly get: (
      input: PersistentAgentRefInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    readonly create: (
      input: PersistentAgentCreateInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    readonly update: (
      input: PersistentAgentUpdateInput,
    ) => Effect.Effect<PersistentAgentRecord, PersistentAgentRpcError>;
    readonly delete: (
      input: PersistentAgentRefInput,
    ) => Effect.Effect<void, PersistentAgentRpcError>;
    /** Binds a thread to one agent, moving it off any other. */
    readonly attachThread: (
      input: PersistentAgentAttachThreadInput,
    ) => Effect.Effect<PersistentAgentRecord, PersistentAgentRpcError>;
    readonly writeSoul: (
      input: PersistentAgentWriteSoulInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    readonly mutateMemory: (
      input: PersistentAgentMutateMemoryInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    readonly readTopic: (
      input: PersistentAgentReadTopicInput,
    ) => Effect.Effect<PersistentAgentTopicContent, PersistentAgentRpcError>;
    /** Empty content deletes the topic. */
    readonly writeTopic: (
      input: PersistentAgentWriteTopicInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    /** `itemId` matches an item's id or its number (`3` or `#3`); without it, creates one. */
    readonly upsertItem: (
      input: PersistentAgentUpsertItemInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    readonly answerItem: (
      input: PersistentAgentAnswerItemInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    readonly deleteItem: (
      input: PersistentAgentDeleteItemInput,
    ) => Effect.Effect<PersistentAgentDetail, PersistentAgentRpcError>;
    readonly overview: (
      input: PersistentAgentRefInput,
    ) => Effect.Effect<PersistentAgentOverview, PersistentAgentRpcError>;
    /** In memory only; MCP calls resolve their calling thread's agent with it. */
    readonly findByThreadId: (threadId: ThreadId) => Effect.Effect<PersistentAgentRecord | null>;
    /**
     * The agent context a turn in this thread should carry: the full preamble the first time a
     * native thread sees it, then only what changed. `rollback` forgets the delivery when the
     * turn never reached the provider. Threads without an agent cost no disk reads.
     */
    readonly buildTurnContext: (input: {
      readonly threadId: ThreadId;
      readonly nativeThreadId: string;
    }) => Effect.Effect<{ readonly text: string; readonly rollback: Effect.Effect<void> }>;
  }
>()("t3/agents/PersistentAgentService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const projections = yield* Effect.serviceOption(ProjectionStore.ProjectionStoreV2);
  const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  const scheduledTasks = yield* Effect.serviceOption(ScheduledTaskService.ScheduledTaskService);

  const agentsRoot = path.join(config.stateDir, "agents");
  const registryPath = path.join(agentsRoot, "registry.json");

  const inside = (root: string, target: string) => {
    const relative = path.relative(root, target);
    return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
  };
  const lstatOptional = (target: string) =>
    fileSystem.lstat(target).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound" ? Effect.succeedNone : Effect.fail(error),
      }),
    );
  const assertNoSymlinkSubpath = Effect.fn("PersistentAgentService.assertNoSymlinkSubpath")(
    function* (target: string, reason: PersistentAgentRpcError["reason"] = "storage-failed") {
      if (target !== agentsRoot && !inside(agentsRoot, target)) {
        return yield* fail(reason);
      }
      const relative = path.relative(agentsRoot, target);
      const segments = relative === "" ? [] : relative.split(path.sep).filter(Boolean);
      let cursor = agentsRoot;
      let deepestExisting: string | null = null;
      for (const segment of [null, ...segments] as const) {
        if (segment !== null) cursor = path.join(cursor, segment);
        const info = yield* lstatOptional(cursor).pipe(Effect.catch(storageFailed("lstat-path")));
        if (Option.isNone(info)) break;
        if (info.value.type === "SymbolicLink") return yield* fail(reason);
        deepestExisting = cursor;
      }
      if (deepestExisting !== null) {
        const realRoot = yield* fileSystem
          .realPath(agentsRoot)
          .pipe(Effect.catch(storageFailed("realpath-root")));
        const realDeepest = yield* fileSystem
          .realPath(deepestExisting)
          .pipe(Effect.catch(storageFailed("realpath-target")));
        if (realDeepest !== realRoot && !inside(realRoot, realDeepest)) {
          return yield* fail(reason);
        }
      }
    },
  );
  const agentDir = (slug: string) => {
    const dir = path.join(agentsRoot, slug);
    return PERSISTENT_AGENT_SLUG_PATTERN.test(slug) && inside(agentsRoot, dir)
      ? Effect.succeed(dir)
      : fail("invalid-input");
  };
  const topicPath = Effect.fn("PersistentAgentService.topicPath")(function* (
    slug: string,
    topic: string,
  ) {
    const valid = yield* decodeTopic(topic).pipe(
      Effect.catchTags({ SchemaError: () => fail("invalid-topic") }),
    );
    const dir = path.join(yield* agentDir(slug), TOPICS_DIR);
    const file = path.join(dir, `${valid}.md`);
    return inside(dir, file) ? file : yield* fail("invalid-topic");
  });

  const newId = random.uuidV4();
  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const writeAtomic = Effect.fn("PersistentAgentService.writeAtomic")(function* (
    target: string,
    content: string,
    reason: PersistentAgentRpcError["reason"] = "storage-failed",
  ) {
    yield* assertNoSymlinkSubpath(target, reason);
    const temporary = `${target}.${yield* newId}.tmp`;
    yield* fileSystem.makeDirectory(path.dirname(target), { recursive: true }).pipe(
      Effect.andThen(assertNoSymlinkSubpath(target, reason)),
      Effect.andThen(fileSystem.writeFileString(temporary, content)),
      Effect.andThen(fileSystem.rename(temporary, target)),
      Effect.catch((cause) =>
        fileSystem
          .remove(temporary, { force: true })
          .pipe(Effect.ignore, Effect.andThen(storageFailed("write")(cause))),
      ),
    );
  });

  const readOptional = (file: string) =>
    fileSystem.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound" ? Effect.succeedNone : Effect.fail(error),
      }),
    );
  const readOptionalSafe = (
    file: string,
    reason: PersistentAgentRpcError["reason"] = "storage-failed",
  ) =>
    assertNoSymlinkSubpath(file, reason).pipe(
      Effect.andThen(readOptional(file).pipe(Effect.catch(storageFailed("read")))),
    );
  const readText = (file: string, reason: PersistentAgentRpcError["reason"] = "storage-failed") =>
    readOptionalSafe(file, reason).pipe(Effect.map(Option.getOrElse(() => "")));

  let registryWriteBlocked = false;

  // Registry: loaded once and kept in memory, so thread lookups never touch disk.
  const loadRegistry = Effect.gen(function* () {
    const symlinkError = yield* assertNoSymlinkSubpath(registryPath).pipe(
      Effect.flip,
      Effect.option,
    );
    if (Option.isSome(symlinkError)) {
      registryWriteBlocked = true;
      yield* Effect.logWarning("Persistent agent registry path is unsafe; writes disabled.");
      return [] as ReadonlyArray<PersistentAgentRecord>;
    }
    const readResult = yield* readOptional(registryPath).pipe(Effect.result);
    if (readResult._tag === "Failure") {
      registryWriteBlocked = true;
      yield* Effect.logWarning(
        "Persistent agent registry could not be read; writes disabled.",
        readResult.failure,
      );
      return [] as ReadonlyArray<PersistentAgentRecord>;
    }
    if (Option.isNone(readResult.success)) return [] as ReadonlyArray<PersistentAgentRecord>;
    return yield* decodeRegistry(readResult.success.value).pipe(
      Effect.map((registry) => registry.agents),
      Effect.catch((cause) => {
        // Quarantine an unreadable registry before allowing writes; a failed quarantine locks writes.
        return Effect.gen(function* () {
          const stamp = `${DateTime.toEpochMillis(yield* DateTime.now)}-${(yield* newId).slice(0, 8)}`;
          const backup = `${registryPath}.unreadable.${stamp}`;
          yield* Effect.logWarning("Persistent agent registry is unreadable; quarantining.", cause);
          const renamed = yield* fileSystem.rename(registryPath, backup).pipe(Effect.result);
          if (renamed._tag === "Failure") {
            registryWriteBlocked = true;
            yield* Effect.logWarning(
              "Persistent agent registry quarantine failed; writes disabled.",
              renamed.failure,
            );
          }
          return [] as ReadonlyArray<PersistentAgentRecord>;
        });
      }),
    );
  });

  let records: ReadonlyArray<PersistentAgentRecord> = yield* loadRegistry;
  const threadToAgentId = new Map<ThreadId, PersistentAgentId>();
  const reindex = () => {
    threadToAgentId.clear();
    for (const record of records) {
      for (const threadId of record.threadIds) threadToAgentId.set(threadId, record.id);
    }
  };
  reindex();

  const deliveredBySession = new Map<string, DeliveredAgentContext>();
  const forgetThreads = (threadIds: ReadonlyArray<ThreadId>) => {
    for (const key of deliveredBySession.keys()) {
      if (threadIds.some((threadId) => key.startsWith(`${threadId}\u0000`))) {
        deliveredBySession.delete(key);
      }
    }
  };

  const registryLock = yield* Semaphore.make(1);
  const agentLocks = new Map<PersistentAgentId, Semaphore.Semaphore>();
  const withAgentLock = (agentId: PersistentAgentId) => {
    let lock = agentLocks.get(agentId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      agentLocks.set(agentId, lock);
    }
    return lock.withPermits(1);
  };

  const fileCache = new Map<
    string,
    { readonly statKey: string; readonly content: string; readonly hash: string }
  >();
  const clearDirCache = (dir: string) => {
    const prefix = `${dir}${path.sep}`;
    for (const key of fileCache.keys()) {
      if (key.startsWith(prefix)) fileCache.delete(key);
    }
  };
  const statKeyOf = (info: FileSystem.File.Info) => {
    const mtimeMs = Option.match(info.mtime, {
      onNone: () => 0,
      onSome: (date) => date.getTime(),
    });
    return `${info.dev}:${Option.getOrElse(info.ino, () => -1)}:${mtimeMs}:${info.size}`;
  };
  const readCachedText = Effect.fn("PersistentAgentService.readCachedText")(function* (
    file: string,
    reason: PersistentAgentRpcError["reason"] = "storage-failed",
  ) {
    yield* assertNoSymlinkSubpath(file, reason);
    const info = yield* lstatOptional(file).pipe(Effect.catch(storageFailed("lstat-cache")));
    if (Option.isNone(info)) {
      fileCache.delete(file);
      return { content: "", hash: EMPTY_TEXT_HASH };
    }
    if (info.value.type === "SymbolicLink") return yield* fail(reason);
    const statKey = statKeyOf(info.value);
    const cached = fileCache.get(file);
    if (cached !== undefined && cached.statKey === statKey) {
      return { content: cached.content, hash: cached.hash };
    }
    const content = yield* fileSystem
      .readFileString(file)
      .pipe(Effect.catch(storageFailed("read")));
    const entry = { statKey, content, hash: fingerprintText(content) };
    fileCache.set(file, entry);
    return { content: entry.content, hash: entry.hash };
  });

  const saveRegistry = Effect.fn("PersistentAgentService.saveRegistry")(function* (
    next: ReadonlyArray<PersistentAgentRecord>,
  ) {
    if (registryWriteBlocked) return yield* fail("storage-failed");
    const encoded = yield* encodeRegistry({ version: 1, agents: next }).pipe(
      Effect.catch(storageFailed("encode-registry")),
    );
    yield* writeAtomic(registryPath, `${encoded}\n`);
    records = next;
    reindex();
  });

  const requireAgent = (agentId: PersistentAgentId) => {
    const record = records.find((candidate) => candidate.id === agentId);
    return record === undefined ? fail("not-found") : Effect.succeed(record);
  };

  interface ItemsState {
    readonly items: ReadonlyArray<PersistentAgentItem>;
    readonly nextNumber: number;
  }

  const maxItemNumber = (items: ReadonlyArray<PersistentAgentItem>) =>
    items.reduce((max, item) => Math.max(max, item.number), 0);

  const readItemsState = Effect.fn("PersistentAgentService.readItemsState")(function* (
    dir: string,
  ): Effect.fn.Return<ItemsState, PersistentAgentRpcError> {
    const text = yield* readOptionalSafe(path.join(dir, ITEMS_FILE)).pipe(
      Effect.catch(storageFailed("read-items")),
    );
    if (Option.isNone(text)) return { items: [], nextNumber: 1 };
    return yield* decodeItems(text.value).pipe(
      Effect.map((file) => ({
        items: file.items,
        nextNumber: Math.max(file.nextNumber ?? 1, maxItemNumber(file.items) + 1),
      })),
      Effect.catch(storageFailed("decode-items")),
    );
  });
  const readItems = (dir: string) => Effect.map(readItemsState(dir), (state) => state.items);
  const writeItemsState = Effect.fn("PersistentAgentService.writeItemsState")(function* (
    dir: string,
    state: ItemsState,
  ) {
    const encoded = yield* encodeItems({
      version: 1,
      nextNumber: Math.max(state.nextNumber, maxItemNumber(state.items) + 1),
      items: state.items,
    }).pipe(Effect.catch(storageFailed("encode-items")));
    yield* writeAtomic(path.join(dir, ITEMS_FILE), `${encoded}\n`);
  });

  const listTopics = Effect.fn("PersistentAgentService.listTopics")(function* (dir: string) {
    const topicsDir = path.join(dir, TOPICS_DIR);
    yield* assertNoSymlinkSubpath(topicsDir);
    const names = yield* fileSystem.readDirectory(topicsDir).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed([] as ReadonlyArray<string>)
            : storageFailed("list-topics")(error),
      }),
    );
    return names
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -".md".length))
      .filter(isTopic)
      .toSorted();
  });

  const readHistoryEntries = Effect.fn("PersistentAgentService.readHistoryEntries")(function* (
    dir: string,
  ) {
    const text = yield* readText(path.join(dir, HISTORY_FILE));
    return text
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .flatMap((line) => Option.toArray(decodeHistoryEntry(line)));
  });

  const writeHistoryEntries = Effect.fn("PersistentAgentService.writeHistoryEntries")(function* (
    dir: string,
    entries: ReadonlyArray<PersistentAgentMemoryHistoryEntry>,
  ) {
    const kept = entries.slice(-MAX_HISTORY_ENTRIES);
    const lines = yield* Effect.forEach(kept, (entry) =>
      encodeHistoryEntry(entry).pipe(Effect.catch(storageFailed("encode-history"))),
    );
    yield* writeAtomic(
      path.join(dir, HISTORY_FILE),
      lines.length === 0 ? "" : `${lines.join("\n")}\n`,
    );
  });

  const flushPendingHistory = Effect.fn("PersistentAgentService.flushPendingHistory")(function* (
    dir: string,
    currentMemory?: string,
  ) {
    const pendingPath = path.join(dir, PENDING_HISTORY_FILE);
    const raw = yield* readOptionalSafe(pendingPath);
    if (Option.isNone(raw)) return;
    const pending = yield* decodePendingHistory(raw.value).pipe(
      Effect.catch(storageFailed("decode-pending-history")),
    );
    const memory = currentMemory ?? (yield* readText(path.join(dir, MEMORY_FILE)));
    if (fingerprintText(memory) === pending.expectedMemoryHash) {
      const existing = yield* readHistoryEntries(dir);
      yield* writeHistoryEntries(dir, [...existing, pending.entry]);
    }
    yield* assertNoSymlinkSubpath(pendingPath);
    yield* fileSystem
      .remove(pendingPath, { force: true })
      .pipe(Effect.catch(storageFailed("remove-pending-history")));
  });

  const readHistory = Effect.fn("PersistentAgentService.readHistory")(function* (dir: string) {
    yield* flushPendingHistory(dir);
    const entries = yield* readHistoryEntries(dir);
    return entries.slice(-RECENT_HISTORY).toReversed();
  });

  const detailOf = Effect.fn("PersistentAgentService.detailOf")(function* (
    agent: PersistentAgentRecord,
  ) {
    const dir = yield* agentDir(agent.slug);
    return {
      agent,
      soul: yield* readText(path.join(dir, SOUL_FILE)),
      memory: yield* readText(path.join(dir, MEMORY_FILE)),
      topics: yield* listTopics(dir),
      items: yield* readItems(dir),
      recentMemoryHistory: yield* readHistory(dir),
    } satisfies PersistentAgentDetail;
  });

  const tooLong = (text: string | undefined) => text !== undefined && text.length > MAX_TEXT_CHARS;

  /** Runs `change` on the agent's files under its lock, then returns fresh detail. */
  const changeAgentFiles = Effect.fn("PersistentAgentService.changeAgentFiles")(
    function* <E>(
      agentId: PersistentAgentId,
      change: (agent: PersistentAgentRecord, dir: string) => Effect.Effect<void, E>,
    ) {
      const agent = yield* requireAgent(agentId);
      const dir = yield* agentDir(agent.slug);
      yield* change(agent, dir);
      return yield* detailOf(agent);
    },
    (effect, agentId) => withAgentLock(agentId)(effect),
  );

  const list = Effect.fn("PersistentAgentService.list")(function* () {
    const ordered = records.toSorted(
      (left, right) => left.order - right.order || left.createdAt.localeCompare(right.createdAt),
    );
    const agents = yield* Effect.forEach(ordered, (agent) =>
      Effect.gen(function* () {
        const dir = yield* agentDir(agent.slug);
        const items = yield* readItems(dir);
        const soul = yield* readText(path.join(dir, SOUL_FILE));
        const memory = yield* readText(path.join(dir, MEMORY_FILE));
        return {
          agent,
          needsYouCount: items.filter((item) => item.status === "needs_you").length,
          workingItemCount: items.filter((item) => item.status === "working").length,
          openItemCount: items.filter((item) => isOpen(item.status)).length,
          memoryLineCount: loadedMemoryLines(memory, Number.MAX_SAFE_INTEGER).lines.filter(
            (line) => line.trim().length > 0,
          ).length,
          topicCount: (yield* listTopics(dir)).length,
          soulPreview: soulPreview(soul),
        };
      }),
    );
    return { agents };
  });

  const get = Effect.fn("PersistentAgentService.get")(function* (input: PersistentAgentRefInput) {
    return yield* detailOf(yield* requireAgent(input.agentId));
  });

  const create = Effect.fn("PersistentAgentService.create")(function* (
    input: PersistentAgentCreateInput,
  ) {
    if (tooLong(input.soul)) return yield* fail("invalid-input");
    const template =
      PERSISTENT_AGENT_TEMPLATES.find((candidate) => candidate.id === input.templateId) ??
      PERSISTENT_AGENT_TEMPLATES[0]!;
    return yield* Effect.gen(function* () {
      const base = slugify(input.name) || "agent";
      const taken = new Set(records.map((record) => record.slug));
      let slug: string | undefined;
      for (let suffix = 1; suffix <= MAX_SLUG_SUFFIX && slug === undefined; suffix++) {
        const candidate = suffix === 1 ? base : `${base}-${suffix}`;
        if (taken.has(candidate)) continue;
        const exists = yield* fileSystem
          .exists(yield* agentDir(candidate))
          .pipe(Effect.catch(storageFailed("slug-exists")));
        if (!exists) slug = candidate;
      }
      if (slug === undefined) return yield* fail("slug-taken");
      const dir = yield* agentDir(slug);
      const timestamp = yield* now;
      const primaryProjectId = input.primaryProjectId ?? input.projectIds?.[0] ?? null;
      const record: PersistentAgentRecord = {
        id: PersistentAgentId.make(`agent-${yield* newId}`),
        slug,
        name: input.name,
        role: input.role ?? template.defaultRole,
        avatar: input.avatar ?? {
          emoji: template.emoji,
          accent: template.accent,
          sprite: template.sprite,
        },
        projectIds: unique([
          ...(input.projectIds ?? []),
          ...(primaryProjectId === null ? [] : [primaryProjectId]),
        ]),
        primaryProjectId,
        defaultModelSelection: input.defaultModelSelection ?? null,
        runtimeMode: input.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        isolateWorkersInWorktrees: input.isolateWorkersInWorktrees ?? true,
        paused: false,
        primaryThreadId: null,
        threadIds: [],
        order: records.reduce((max, agent) => Math.max(max, agent.order + 1), 0),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      yield* writeAtomic(path.join(dir, SOUL_FILE), input.soul ?? template.starterSoul);
      yield* writeAtomic(path.join(dir, MEMORY_FILE), "");
      yield* writeItemsState(dir, { items: [], nextNumber: 1 });
      yield* saveRegistry([...records, record]).pipe(
        Effect.tapError(() => fileSystem.remove(dir, { recursive: true }).pipe(Effect.ignore)),
      );
      return yield* detailOf(record);
    }).pipe(registryLock.withPermits(1));
  });

  const update = Effect.fn("PersistentAgentService.update")(function* (
    input: PersistentAgentUpdateInput,
  ) {
    return yield* Effect.gen(function* () {
      const current = yield* requireAgent(input.agentId);
      const { agentId: _agentId, ...changes } = input;
      const projectIds = changes.projectIds ?? current.projectIds;
      const requestedPrimary =
        changes.primaryProjectId === undefined
          ? current.primaryProjectId
          : changes.primaryProjectId;
      const primaryProjectId =
        changes.primaryProjectId === undefined &&
        requestedPrimary !== null &&
        !projectIds.includes(requestedPrimary)
          ? (projectIds[0] ?? null)
          : requestedPrimary;
      const next: PersistentAgentRecord = {
        ...current,
        ...changes,
        projectIds: unique([
          ...projectIds,
          ...(primaryProjectId === null ? [] : [primaryProjectId]),
        ]),
        primaryProjectId,
        updatedAt: yield* now,
      };
      yield* saveRegistry(records.map((record) => (record.id === next.id ? next : record)));
      return next;
    }).pipe(registryLock.withPermits(1));
  });

  const remove = Effect.fn("PersistentAgentService.delete")(function* (
    input: PersistentAgentRefInput,
  ) {
    yield* Effect.gen(function* () {
      const agent = yield* requireAgent(input.agentId);
      const dir = yield* agentDir(agent.slug);
      yield* assertNoSymlinkSubpath(dir);
      yield* saveRegistry(records.filter((record) => record.id !== agent.id));
      forgetThreads(agent.threadIds);
      clearDirCache(dir);
      yield* fileSystem
        .remove(dir, { recursive: true, force: true })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Persistent agent files could not be removed.", cause),
          ),
        );
      agentLocks.delete(agent.id);
    }).pipe(withAgentLock(input.agentId), registryLock.withPermits(1));
  });

  const attachThread = Effect.fn("PersistentAgentService.attachThread")(function* (
    input: PersistentAgentAttachThreadInput,
  ) {
    return yield* Effect.gen(function* () {
      const agent = yield* requireAgent(input.agentId);
      const timestamp = yield* now;
      const next = records.map((record): PersistentAgentRecord => {
        if (record.id === agent.id) {
          return {
            ...record,
            threadIds: unique([...record.threadIds, input.threadId]),
            primaryThreadId:
              input.setPrimary === true || record.primaryThreadId === null
                ? input.threadId
                : record.primaryThreadId,
            updatedAt: timestamp,
          };
        }
        if (!record.threadIds.includes(input.threadId)) return record;
        return {
          ...record,
          threadIds: record.threadIds.filter((threadId) => threadId !== input.threadId),
          primaryThreadId:
            record.primaryThreadId === input.threadId ? null : record.primaryThreadId,
          updatedAt: timestamp,
        };
      });
      if (threadToAgentId.get(input.threadId) !== agent.id) forgetThreads([input.threadId]);
      yield* saveRegistry(next);
      return yield* requireAgent(agent.id);
    }).pipe(registryLock.withPermits(1));
  });

  const writeSoul = Effect.fn("PersistentAgentService.writeSoul")(function* (
    input: PersistentAgentWriteSoulInput,
  ) {
    if (tooLong(input.soul)) return yield* fail("invalid-input");
    return yield* changeAgentFiles(input.agentId, (_agent, dir) =>
      writeAtomic(path.join(dir, SOUL_FILE), input.soul),
    );
  });

  const mutateMemory = Effect.fn("PersistentAgentService.mutateMemory")(function* (
    input: PersistentAgentMutateMemoryInput,
  ) {
    const given = [...(input.lines ?? []), input.text ?? ""].some((line) => line.trim() !== "");
    if (input.mode !== "replace" && !given) return yield* fail("invalid-input");
    return yield* changeAgentFiles(input.agentId, (_agent, dir) =>
      Effect.gen(function* () {
        const memoryPath = path.join(dir, MEMORY_FILE);
        const current = yield* readText(memoryPath);
        yield* flushPendingHistory(dir, current);
        const { next, added, removed } = applyMemoryMutation(current, {
          mode: input.mode,
          ...(input.lines === undefined ? {} : { lines: input.lines }),
          ...(input.text === undefined ? {} : { text: input.text }),
        });
        if (next.length > MAX_TEXT_CHARS) return yield* fail("invalid-input");
        if (next === current) return;
        if (added.length + removed.length > 0) {
          const encodedPending = yield* encodePendingHistory({
            expectedMemoryHash: fingerprintText(next),
            entry: {
              timestamp: yield* now,
              author: input.author ?? "user",
              added,
              removed,
            },
          }).pipe(Effect.catch(storageFailed("encode-pending-history")));
          yield* writeAtomic(path.join(dir, PENDING_HISTORY_FILE), `${encodedPending}\n`);
        }
        yield* writeAtomic(memoryPath, next);
        if (added.length + removed.length === 0) return;
        yield* flushPendingHistory(dir, next);
      }),
    );
  });

  const readTopic = Effect.fn("PersistentAgentService.readTopic")(function* (
    input: PersistentAgentReadTopicInput,
  ) {
    const agent = yield* requireAgent(input.agentId);
    const file = yield* topicPath(agent.slug, input.topic);
    const content = yield* readOptionalSafe(file, "invalid-topic").pipe(
      Effect.catchIf(
        (error): error is Exclude<typeof error, PersistentAgentRpcError> =>
          !isPersistentAgentRpcError(error),
        storageFailed("read-topic"),
      ),
    );
    return Option.isNone(content)
      ? yield* fail("not-found")
      : { topic: input.topic, content: content.value };
  });

  const writeTopic = Effect.fn("PersistentAgentService.writeTopic")(function* (
    input: PersistentAgentWriteTopicInput,
  ) {
    if (tooLong(input.content)) return yield* fail("invalid-input");
    return yield* changeAgentFiles(input.agentId, (agent, _dir) =>
      Effect.gen(function* () {
        const file = yield* topicPath(agent.slug, input.topic);
        if (input.content.trim().length > 0) {
          return yield* writeAtomic(file, input.content, "invalid-topic");
        }
        yield* assertNoSymlinkSubpath(file, "invalid-topic");
        yield* fileSystem
          .remove(file, { force: true })
          .pipe(Effect.catch(storageFailed("remove-topic")));
      }),
    );
  });

  const findItemIndex = (items: ReadonlyArray<PersistentAgentItem>, itemId: string) => {
    const trimmed = itemId.trim();
    const number = /^#?\d+$/.test(trimmed) ? Number(trimmed.replace("#", "")) : undefined;
    return items.findIndex((item) => item.id === trimmed || item.number === number);
  };

  const withStatus = (
    item: PersistentAgentItem,
    status: PersistentAgentItemStatus,
    timestamp: string,
  ): PersistentAgentItem => ({
    ...item,
    status,
    closedAt: isOpen(status) ? null : (item.closedAt ?? timestamp),
  });

  // Closed items beyond `limit` go first, oldest first; open work is never dropped.
  const pruneClosedItems = (items: ReadonlyArray<PersistentAgentItem>, limit: number) => {
    const excess = items.length - limit;
    if (excess <= 0) return items;
    const drop = new Set(
      items
        .filter((item) => !isOpen(item.status))
        .toSorted((left, right) => (left.closedAt ?? "").localeCompare(right.closedAt ?? ""))
        .slice(0, excess)
        .map((item) => item.id),
    );
    return items.filter((item) => !drop.has(item.id));
  };

  const changeItems = (
    agentId: PersistentAgentId,
    change: (
      state: ItemsState,
      timestamp: string,
    ) => Effect.Effect<ItemsState, PersistentAgentRpcError>,
  ) =>
    changeAgentFiles(agentId, (_agent, dir) =>
      Effect.gen(function* () {
        const state = yield* readItemsState(dir);
        const next = yield* change(state, yield* now);
        yield* writeItemsState(dir, next);
      }),
    );

  const upsertItem = Effect.fn("PersistentAgentService.upsertItem")(function* (
    input: PersistentAgentUpsertItemInput,
  ) {
    const { agentId, itemId, ...fields } = input;
    return yield* changeItems(agentId, (state, timestamp) =>
      Effect.gen(function* () {
        if (itemId !== undefined) {
          const index = findItemIndex(state.items, itemId);
          if (index < 0) return yield* fail("not-found");
          const current = state.items[index]!;
          const changed: PersistentAgentItem = { ...current, ...fields, updatedAt: timestamp };
          const next = withStatus(changed, changed.status, timestamp);
          return {
            items: state.items.map((item, position) => (position === index ? next : item)),
            nextNumber: state.nextNumber,
          };
        }
        if (fields.title === undefined) return yield* fail("invalid-input");
        const baseItems =
          state.items.length >= MAX_ITEMS
            ? pruneClosedItems(state.items, MAX_ITEMS - 1)
            : state.items;
        if (baseItems.length >= MAX_ITEMS) return yield* fail("invalid-input");
        const created: PersistentAgentItem = {
          id: `item-${yield* newId}`,
          number: state.nextNumber,
          title: fields.title,
          description: fields.description ?? null,
          status: fields.status ?? "planned",
          question: fields.question ?? null,
          choices: fields.choices ?? [],
          answer: fields.answer ?? null,
          waitReason: fields.waitReason ?? null,
          linkedThreadIds: fields.linkedThreadIds ?? [],
          linkedPrUrls: fields.linkedPrUrls ?? [],
          createdAt: timestamp,
          updatedAt: timestamp,
          closedAt: null,
        };
        return {
          items: [...baseItems, withStatus(created, created.status, timestamp)],
          nextNumber: state.nextNumber + 1,
        };
      }),
    );
  });

  const answerItem = Effect.fn("PersistentAgentService.answerItem")(function* (
    input: PersistentAgentAnswerItemInput,
  ) {
    return yield* changeItems(input.agentId, (state, timestamp) => {
      const index = findItemIndex(state.items, input.itemId);
      if (index < 0) return fail("not-found");
      const answered = { ...state.items[index]!, answer: input.answer, updatedAt: timestamp };
      const next = withStatus(answered, input.nextStatus ?? "working", timestamp);
      return Effect.succeed({
        items: state.items.map((item, position) => (position === index ? next : item)),
        nextNumber: state.nextNumber,
      });
    });
  });

  const deleteItem = Effect.fn("PersistentAgentService.deleteItem")(function* (
    input: PersistentAgentDeleteItemInput,
  ) {
    return yield* changeItems(input.agentId, (state) => {
      const index = findItemIndex(state.items, input.itemId);
      return index < 0
        ? fail("not-found")
        : Effect.succeed({
            items: state.items.filter((_item, position) => position !== index),
            nextNumber: state.nextNumber,
          });
    });
  });

  const managedProjects = Effect.fn("PersistentAgentService.managedProjects")(function* (
    projectIds: ReadonlyArray<ProjectId>,
  ) {
    if (Option.isNone(projects) || projectIds.length === 0) return [];
    const rows = yield* projects.value
      .list({ projectIds })
      .pipe(Effect.catch(storageFailed("list-projects")));
    return rows.map((row): PersistentAgentManagedProject => ({
      id: row.projectId,
      name: row.title,
      workspaceRoot: row.workspaceRoot,
      defaultThreadEnvMode: row.defaultThreadEnvMode,
    }));
  });

  const managedThreads = Effect.fn("PersistentAgentService.managedThreads")(function* (
    agent: PersistentAgentRecord,
  ) {
    if (Option.isNone(projections)) return [];
    const store = projections.value;
    const own = new Set(agent.threadIds);
    const projectIds = new Set(agent.projectIds);
    const index = yield* store
      .listActiveShellIndex()
      .pipe(Effect.catch(storageFailed("list-threads")));
    const wanted = new Set(
      index
        .filter(
          (entry) =>
            own.has(entry.id) ||
            projectIds.has(entry.projectId) ||
            (entry.lineage.parentThreadId !== null && own.has(entry.lineage.parentThreadId)),
        )
        .map((entry) => entry.id),
    );
    if (wanted.size === 0) return [];
    const snapshot = yield* store
      .getShellSnapshot({ location: "active", threadIds: [...wanted] })
      .pipe(Effect.catch(storageFailed("read-threads")));
    return snapshot.threads
      .filter((thread) => wanted.has(thread.id))
      .toSorted(
        (left, right) =>
          DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
      )
      .slice(0, MAX_MANAGED_THREADS)
      .map((thread): PersistentAgentManagedThread => {
        const parentThreadId = thread.lineage.parentThreadId;
        return {
          id: thread.id,
          projectId: thread.projectId,
          title: thread.title,
          status: thread.status,
          branch: thread.branch,
          worktreePath: thread.worktreePath,
          model: thread.modelSelection.model,
          parentThreadId,
          isAgentChat: own.has(thread.id),
          isChildWorker: parentThreadId !== null && own.has(parentThreadId),
          hasPendingApproval: thread.pendingRuntimeRequest !== null,
          updatedAt: DateTime.formatIso(thread.updatedAt),
        };
      });
  });

  const overview = Effect.fn("PersistentAgentService.overview")(function* (
    input: PersistentAgentRefInput,
  ) {
    const agent = yield* requireAgent(input.agentId);
    const dir = yield* agentDir(agent.slug);
    const items = yield* readItems(dir);
    const closed = items
      .filter((item) => !isOpen(item.status))
      .toSorted((left, right) => (right.closedAt ?? "").localeCompare(left.closedAt ?? ""))
      .slice(0, RECENT_CLOSED_ITEMS);
    const tasks = Option.isNone(scheduledTasks)
      ? []
      : (yield* scheduledTasks.value
          .list()
          .pipe(Effect.catch(storageFailed("list-scheduled-tasks")))).tasks;
    return {
      agent,
      projects: yield* managedProjects(agent.projectIds),
      managedThreads: yield* managedThreads(agent),
      items: [...items.filter((item) => isOpen(item.status)), ...closed],
      scheduledTasks: tasks
        .filter(
          (task) =>
            agent.projectIds.includes(task.projectId) ||
            (task.threadId !== null && agent.threadIds.includes(task.threadId)),
        )
        .map((task) => ({
          id: task.id,
          name: task.title,
          enabled: task.enabled,
          nextRunAt: task.nextRunAt,
        })),
    } satisfies PersistentAgentOverview;
  });

  const findByThreadId = (threadId: ThreadId) =>
    Effect.sync(() => {
      const agentId = threadToAgentId.get(threadId);
      return agentId === undefined
        ? null
        : (records.find((record) => record.id === agentId) ?? null);
    });

  const noContext = { text: "", rollback: Effect.void };

  const buildTurnContext = Effect.fn("PersistentAgentService.buildTurnContext")(function* (input: {
    readonly threadId: ThreadId;
    readonly nativeThreadId: string;
  }) {
    const agentId = threadToAgentId.get(input.threadId);
    if (agentId === undefined) return noContext;
    return yield* Effect.gen(function* () {
      const agent = yield* requireAgent(agentId);
      const dir = yield* agentDir(agent.slug);
      const soul = yield* readCachedText(path.join(dir, SOUL_FILE));
      const memory = yield* readCachedText(path.join(dir, MEMORY_FILE));
      const topics = yield* listTopics(dir);
      const topicHashes = new Map<string, string>();
      for (const topic of topics) {
        const cachedTopic = yield* readCachedText(
          yield* topicPath(agent.slug, topic),
          "invalid-topic",
        );
        topicHashes.set(topic, cachedTopic.hash);
      }
      const current: DeliveredAgentContext = {
        policyHash: fingerprintPolicy(agent),
        soulHash: soul.hash,
        memoryText: memory.content,
        topicHashes,
      };
      const key = sessionKey(input.threadId, input.nativeThreadId);
      const previous = deliveredBySession.get(key);
      if (previous === undefined) {
        const items = yield* readItems(dir);
        const text = buildPersistentAgentPreamble({
          agent,
          projects: yield* managedProjects(agent.projectIds),
          soul: soul.content,
          memory: memory.content,
          topics,
          openItems: items.filter((item) => isOpen(item.status)),
        });
        deliveredBySession.set(key, current);
        return {
          text,
          rollback: Effect.sync(() => {
            deliveredBySession.delete(key);
          }),
        };
      }
      const projectsList =
        previous.policyHash === current.policyHash ? [] : yield* managedProjects(agent.projectIds);
      const delta = buildPersistentAgentDelta({
        previous,
        current: { ...current, soul: soul.content, agent, projects: projectsList },
      });
      if (delta === null) return noContext;
      deliveredBySession.set(key, current);
      return {
        text: delta,
        rollback: Effect.sync(() => {
          deliveredBySession.set(key, previous);
        }),
      };
    }).pipe(
      // A turn still runs without its agent context; the next turn retries the preamble.
      Effect.catch((error) =>
        Effect.logWarning("Persistent agent context was not built.", error).pipe(
          Effect.as(noContext),
        ),
      ),
    );
  });

  return PersistentAgentService.of({
    list,
    get,
    create,
    update,
    delete: remove,
    attachThread,
    writeSoul,
    mutateMemory,
    readTopic,
    writeTopic,
    upsertItem,
    answerItem,
    deleteItem,
    overview,
    findByThreadId,
    buildTurnContext,
  });
});

export const layer = Layer.effect(PersistentAgentService, make);
