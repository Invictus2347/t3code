import {
  FACTORY_SESSION_ID_PATTERN,
  FactoryHandoffDraft,
  FactoryHandoffDraftError,
  type FactoryKanbananaBoard,
  type FactoryKanbananaBoardInput,
  type FactoryKanbananaBucket,
  type FactoryKanbananaHealth,
  type FactoryKanbananaIssueSummary,
  type FactoryReadHandoffDraftInput,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

const HEALTH_TIMEOUT = "1500 millis";
const BOARD_TIMEOUT = "5 seconds";
const DEFAULT_KANBANANA_PORT = 4477;
const COMMENT_BODY_LIMIT = 500;

/** Where Kanbanana and council sessions live; fixed for the server's lifetime. */
export interface FactoryPaths {
  readonly kanbananaDataDir: string;
  /** Overrides the origin derived from Kanbanana's config.json port. */
  readonly kanbananaUrl: string | undefined;
  readonly sessionsRoot: string;
}

class KanbananaRequestError extends Schema.TaggedError<KanbananaRequestError>()(
  "KanbananaRequestError",
  {
    reason: Schema.Literals([
      "token-missing",
      "unreachable",
      "timeout",
      "unauthorized",
      "http-status",
      "invalid-response",
      "unknown-project",
      "invalid-url",
    ]),
    status: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  // Built only from attributes: response bodies and causes can carry the bearer token.
  override get message(): string {
    switch (this.reason) {
      case "token-missing":
        return "No Kanbanana token found; start Kanbanana once so it writes config.json.";
      case "unreachable":
        return "Kanbanana is not reachable.";
      case "timeout":
        return "Kanbanana did not answer in time.";
      case "unauthorized":
        return "Kanbanana rejected the stored token.";
      case "http-status":
        return `Kanbanana answered with HTTP ${this.status ?? "error"}.`;
      case "invalid-response":
        return "Kanbanana returned an unexpected response.";
      case "unknown-project":
        return "No Kanbanana project matches that name.";
      case "invalid-url":
        return "KANBANANA_URL must be a plain loopback http origin.";
    }
  }
}

const StoredConfig = Schema.Struct({
  token: Schema.optionalKey(Schema.Unknown),
  apiToken: Schema.optionalKey(Schema.Unknown),
  port: Schema.optionalKey(Schema.Unknown),
});
const decodeStoredConfig = Schema.decodeUnknownOption(Schema.fromJsonString(StoredConfig));
const decodeHandoffDraft = Schema.decodeEffect(Schema.fromJsonString(FactoryHandoffDraft));

const Archived = { archivedAt: Schema.optionalKey(Schema.NullOr(Schema.String)) };
const Team = Schema.Struct({ id: Schema.String, name: Schema.String, ...Archived });
const State = Schema.Struct({ id: Schema.String, name: Schema.String, type: Schema.String });
const Issue = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  identifier: Schema.String,
  title: Schema.String,
  stateId: Schema.String,
  assigneeId: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(Schema.String),
  labelIds: Schema.Array(Schema.String),
});
const Relation = Schema.Struct({
  issueId: Schema.String,
  relatedIssueId: Schema.String,
  type: Schema.String,
  ...Archived,
});
const Comment = Schema.Struct({
  issueId: Schema.String,
  userId: Schema.NullOr(Schema.String),
  body: Schema.String,
  createdAt: Schema.String,
  ...Archived,
});
const User = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  displayName: Schema.String,
  kind: Schema.optionalKey(Schema.Literals(["human", "agent"])),
});
const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const Health = Schema.Struct({ version: Schema.String, lastSyncId: Schema.Number });

const BUCKET_ORDER: ReadonlyArray<FactoryKanbananaBucket> = [
  "active",
  "review",
  "blocked",
  "backlog",
  "done",
];
const REVIEW_PATTERN = /review/i;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const isPort = (port: number) => Number.isInteger(port) && port > 0 && port <= 65_535;

/** The origin of a plain loopback http URL, or null for anything else. */
function loopbackOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const plain =
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.port !== "" &&
    isPort(Number(url.port)) &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    !raw.includes("?") &&
    !raw.includes("#") &&
    url.pathname === "/";
  return plain ? url.origin : null;
}

const offlineBoard = (error: string): FactoryKanbananaBoard => ({
  reachable: false,
  teamName: null,
  counts: { backlog: 0, blocked: 0, active: 0, review: 0, done: 0 },
  issues: [],
  error,
});

export class FactoryService extends Context.Service<
  FactoryService,
  {
    readonly kanbananaHealth: Effect.Effect<FactoryKanbananaHealth>;
    readonly kanbananaBoard: (
      input: FactoryKanbananaBoardInput,
    ) => Effect.Effect<FactoryKanbananaBoard>;
    readonly readHandoffDraft: (
      input: FactoryReadHandoffDraftInput,
    ) => Effect.Effect<FactoryHandoffDraft | null, FactoryHandoffDraftError>;
  }
>()("t3/factory/FactoryService") {}

const make = Effect.fn("FactoryService.make")(function* (paths: FactoryPaths) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;

  // Read per call: Kanbanana rewrites config.json when its token or port changes.
  const readConfig = fileSystem
    .readFileString(path.join(paths.kanbananaDataDir, "config.json"))
    .pipe(
      Effect.map((text) => Option.getOrUndefined(decodeStoredConfig(text))),
      Effect.orElseSucceed(() => undefined),
    );

  // The bearer token goes wherever this points, so anything but a loopback origin fails closed.
  const configuredOrigin =
    paths.kanbananaUrl === undefined ? undefined : loopbackOrigin(paths.kanbananaUrl);

  const originFor = (config: typeof StoredConfig.Type | undefined) => {
    if (configuredOrigin === null) {
      return Effect.fail(new KanbananaRequestError({ reason: "invalid-url" }));
    }
    if (configuredOrigin !== undefined) return Effect.succeed(configuredOrigin);
    const port =
      typeof config?.port === "number" && isPort(config.port)
        ? config.port
        : DEFAULT_KANBANANA_PORT;
    return Effect.succeed(`http://127.0.0.1:${port}`);
  };

  const getJson = Effect.fn("FactoryService.getJson")(
    function* <S extends Schema.Top>(url: string, schema: S, headers: Record<string, string>) {
      const response = yield* http.get(url, { headers }).pipe(
        // A redirect could carry the token to another origin; never follow one.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.mapError((cause) => new KanbananaRequestError({ reason: "unreachable", cause })),
      );
      if (response.status === 401 || response.status === 403) {
        return yield* new KanbananaRequestError({
          reason: "unauthorized",
          status: response.status,
        });
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* new KanbananaRequestError({ reason: "http-status", status: response.status });
      }
      return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
        Effect.mapError(
          (cause) => new KanbananaRequestError({ reason: "invalid-response", cause }),
        ),
      );
    },
    // Spans would otherwise record the request, including its Authorization header.
    Effect.withTracerEnabled(false),
  );

  const kanbananaHealth = Effect.gen(function* () {
    const origin = yield* originFor(yield* readConfig);
    // Health is public: no token and no agent header, so a probe never acts as anyone.
    const health = yield* getJson(`${origin}/api/v1/health`, Health, {});
    return { reachable: true, version: health.version, lastSyncId: health.lastSyncId };
  }).pipe(
    Effect.timeoutOrElse({
      duration: HEALTH_TIMEOUT,
      orElse: () => Effect.fail(new KanbananaRequestError({ reason: "timeout" })),
    }),
    Effect.catch((error) =>
      Effect.succeed({
        reachable: false,
        version: null,
        lastSyncId: null,
        error: error.message,
      } satisfies FactoryKanbananaHealth),
    ),
    Effect.withSpan("FactoryService.kanbananaHealth"),
  );

  const kanbananaBoard = Effect.fn("FactoryService.kanbananaBoard")(function* (
    input: FactoryKanbananaBoardInput,
  ) {
    return yield* Effect.gen(function* () {
      const config = yield* readConfig;
      const token =
        typeof config?.token === "string" && config.token
          ? config.token
          : typeof config?.apiToken === "string" && config.apiToken
            ? config.apiToken
            : undefined;
      if (token === undefined) {
        return yield* new KanbananaRequestError({ reason: "token-missing" });
      }
      const api = `${yield* originFor(config)}/api/v1`;
      const headers = { authorization: `Bearer ${token}` };
      const rows = yield* Effect.all(
        {
          teams: getJson(`${api}/teams`, Schema.Array(Team), headers),
          states: getJson(`${api}/states`, Schema.Array(State), headers),
          issues: getJson(`${api}/issues?limit=10000`, Schema.Array(Issue), headers),
          relations: getJson(`${api}/relations`, Schema.Array(Relation), headers),
          comments: getJson(`${api}/comments`, Schema.Array(Comment), headers),
          users: getJson(`${api}/users`, Schema.Array(User), headers),
          labels: getJson(`${api}/labels`, Schema.Array(Named), headers),
          projects: getJson(`${api}/projects`, Schema.Array(Named), headers),
        },
        { concurrency: "unbounded" },
      );
      return yield* summarizeBoard(rows, input.project?.trim() || undefined);
    }).pipe(
      Effect.timeoutOrElse({
        duration: BOARD_TIMEOUT,
        orElse: () => Effect.fail(new KanbananaRequestError({ reason: "timeout" })),
      }),
      Effect.catch((error) => Effect.succeed(offlineBoard(error.message))),
    );
  });

  const readHandoffDraft = Effect.fn("FactoryService.readHandoffDraft")(function* (
    input: FactoryReadHandoffDraftInput,
  ) {
    const sessionsRoot = path.resolve(paths.sessionsRoot);
    const draftPath = path.resolve(sessionsRoot, input.sessionId, "handoff-draft.json");
    // The contract already checks the id; this guards callers that skip decoding.
    if (
      !FACTORY_SESSION_ID_PATTERN.test(input.sessionId) ||
      !draftPath.startsWith(sessionsRoot + path.sep)
    ) {
      return yield* new FactoryHandoffDraftError({ reason: "invalid-session-id" });
    }
    // Causes carry host paths, so they stay in server logs and off the wire error.
    const unreadable = (cause: unknown) =>
      Effect.logWarning("Factory handoff draft could not be read", cause).pipe(
        Effect.andThen(Effect.fail(new FactoryHandoffDraftError({ reason: "unreadable" }))),
      );
    const realPathOrNone = (target: string) =>
      fileSystem.realPath(target).pipe(
        Effect.asSome,
        Effect.catchReason("PlatformError", "NotFound", () =>
          Effect.succeed(Option.none<string>()),
        ),
        Effect.catch(unreadable),
      );
    // A symlinked session dir or draft file would otherwise read outside the root.
    const realRoot = yield* realPathOrNone(sessionsRoot);
    if (Option.isNone(realRoot)) return null;
    const realDraft = yield* realPathOrNone(draftPath);
    if (Option.isNone(realDraft)) return null;
    if (!realDraft.value.startsWith(realRoot.value + path.sep)) {
      return yield* new FactoryHandoffDraftError({ reason: "invalid-session-id" });
    }
    const text = yield* fileSystem.readFileString(realDraft.value).pipe(
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
      Effect.catch(unreadable),
    );
    if (Option.isNone(text)) return null;
    return yield* decodeHandoffDraft(text.value).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Factory handoff draft is invalid", cause).pipe(
          Effect.andThen(Effect.fail(new FactoryHandoffDraftError({ reason: "invalid-draft" }))),
        ),
      ),
    );
  });

  return FactoryService.of({ kanbananaHealth, kanbananaBoard, readHandoffDraft });
});

const NOT_STARTED_STATE_TYPES = new Set(["backlog", "unstarted", "triage"]);

// Blocked wins over review so a blocked ticket is never counted as ready to review.
// Canceled and unknown state types have no bucket and are left off the board.
function bucketFor(
  state: typeof State.Type,
  blocked: boolean,
  review: boolean,
): FactoryKanbananaBucket | undefined {
  if (state.type === "completed") return "done";
  const notStarted = NOT_STARTED_STATE_TYPES.has(state.type);
  if (notStarted && blocked) return "blocked";
  if (review && (notStarted || state.type === "started")) return "review";
  if (state.type === "started") return "active";
  return notStarted ? "backlog" : undefined;
}

interface BoardRows {
  readonly teams: ReadonlyArray<typeof Team.Type>;
  readonly states: ReadonlyArray<typeof State.Type>;
  readonly issues: ReadonlyArray<typeof Issue.Type>;
  readonly relations: ReadonlyArray<typeof Relation.Type>;
  readonly comments: ReadonlyArray<typeof Comment.Type>;
  readonly users: ReadonlyArray<typeof User.Type>;
  readonly labels: ReadonlyArray<typeof Named.Type>;
  readonly projects: ReadonlyArray<typeof Named.Type>;
}

function summarizeBoard(rows: BoardRows, project: string | undefined) {
  let issues = rows.issues;
  if (project !== undefined) {
    const wanted = project.toLowerCase();
    const match = rows.projects.find(
      (candidate) => candidate.id === project || candidate.name.toLowerCase() === wanted,
    );
    if (match === undefined) {
      return Effect.fail(new KanbananaRequestError({ reason: "unknown-project" }));
    }
    issues = issues.filter((issue) => issue.projectId === match.id);
  }

  const stateById = new Map(rows.states.map((state) => [state.id, state]));
  const userById = new Map(rows.users.map((user) => [user.id, user]));
  const reviewLabelIds = new Set(
    rows.labels.filter((label) => REVIEW_PATTERN.test(label.name)).map((label) => label.id),
  );
  // Blockers come from every live issue, not only the filtered ones; archived ones are absent.
  const issueById = new Map(rows.issues.map((issue) => [issue.id, issue]));
  const isOpen = (issue: typeof Issue.Type) => {
    const type = stateById.get(issue.stateId)?.type;
    return type !== "completed" && type !== "canceled";
  };
  const blockersByIssueId = new Map<string, Array<string>>();
  for (const relation of rows.relations) {
    if (relation.type !== "blocks" || relation.archivedAt) continue;
    const blocker = issueById.get(relation.issueId);
    if (blocker === undefined || !isOpen(blocker)) continue;
    const list = blockersByIssueId.get(relation.relatedIssueId) ?? [];
    list.push(blocker.identifier);
    blockersByIssueId.set(relation.relatedIssueId, list);
  }
  // The panel shows agent evidence; a later human reply must not hide it.
  const latestAgentCommentByIssueId = new Map<string, typeof Comment.Type>();
  const latestCommentByIssueId = new Map<string, typeof Comment.Type>();
  const keepNewest = (
    byIssueId: Map<string, typeof Comment.Type>,
    comment: typeof Comment.Type,
  ) => {
    const current = byIssueId.get(comment.issueId);
    if (current === undefined || comment.createdAt > current.createdAt) {
      byIssueId.set(comment.issueId, comment);
    }
  };
  for (const comment of rows.comments) {
    if (comment.archivedAt) continue;
    keepNewest(latestCommentByIssueId, comment);
    const author = comment.userId === null ? undefined : userById.get(comment.userId);
    if (author?.kind === "agent") keepNewest(latestAgentCommentByIssueId, comment);
  }
  const userName = (userId: string | null) => {
    const user = userId === null ? undefined : userById.get(userId);
    return user === undefined ? null : user.displayName || user.name;
  };

  const counts = { backlog: 0, blocked: 0, active: 0, review: 0, done: 0 };
  const summaries: Array<FactoryKanbananaIssueSummary> = [];
  for (const issue of issues) {
    const state = stateById.get(issue.stateId);
    if (state === undefined) continue;
    const blockerIdentifiers = blockersByIssueId.get(issue.id) ?? [];
    const bucket = bucketFor(
      state,
      blockerIdentifiers.length > 0,
      REVIEW_PATTERN.test(state.name) || issue.labelIds.some((id) => reviewLabelIds.has(id)),
    );
    if (bucket === undefined) continue;
    counts[bucket] += 1;
    const comment =
      latestAgentCommentByIssueId.get(issue.id) ?? latestCommentByIssueId.get(issue.id);
    summaries.push({
      id: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      stateName: state.name,
      stateType: state.type,
      bucket,
      blockerIdentifiers,
      assigneeName: userName(issue.assigneeId),
      latestComment:
        comment === undefined
          ? null
          : {
              authorName: userName(comment.userId) ?? "Unknown",
              body: comment.body.slice(0, COMMENT_BODY_LIMIT),
              createdAt: comment.createdAt,
            },
    });
  }
  summaries.sort(
    (a, b) =>
      BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket) ||
      a.identifier.localeCompare(b.identifier, undefined, { numeric: true }),
  );

  const liveTeams = rows.teams.filter((team) => !team.archivedAt);
  const teamIds = new Set(issues.map((issue) => issue.teamId));
  const team =
    teamIds.size === 1
      ? rows.teams.find((candidate) => teamIds.has(candidate.id))
      : teamIds.size === 0 && liveTeams.length === 1
        ? liveTeams[0]
        : undefined;

  return Effect.succeed({
    reachable: true,
    teamName: team?.name ?? null,
    counts,
    issues: summaries,
  } satisfies FactoryKanbananaBoard);
}

// Test seam: temp dirs and a fake Kanbanana. Production always uses `layer`.
export const layerWith = (paths: FactoryPaths) =>
  Layer.effect(FactoryService, make(paths)).pipe(Layer.provide(FetchHttpClient.layer));

const factoryEnvironment = Config.all({
  kanbananaDataDir: Config.String("KANBANANA_DATA_DIR").pipe(Config.option),
  kanbananaUrl: Config.String("KANBANANA_URL").pipe(Config.option),
});

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const env = yield* factoryEnvironment;
    const home = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    const nonBlank = (value: Option.Option<string>) =>
      Option.getOrUndefined(
        Option.filter(
          Option.map(value, (text) => text.trim()),
          Boolean,
        ),
      );
    return layerWith({
      kanbananaDataDir:
        nonBlank(env.kanbananaDataDir) ??
        (platform === "darwin"
          ? path.join(home, "Library", "Application Support", "Kanbanana")
          : path.join(home, ".local", "share", "Kanbanana")),
      kanbananaUrl: nonBlank(env.kanbananaUrl),
      sessionsRoot: path.join(home, ".council", "sessions"),
    });
  }),
);
