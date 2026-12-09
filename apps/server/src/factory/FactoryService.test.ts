// @effect-diagnostics-next-line nodeBuiltinImport:off -- A second real server for redirect origins.
import * as NodeHttp from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as NetAddress from "effect/net/NetAddress";
import { HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import { describe } from "vite-plus/test";

import * as FactoryService from "./FactoryService.ts";

const TOKEN = "kb-secret-token-7f3a";

interface SeenRequest {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly agent: string | undefined;
}

const ts = (minute: number) => `2026-12-08T10:${String(minute).padStart(2, "0")}:00.000Z`;

const BOARD_ROWS: Record<string, unknown> = {
  "/api/v1/teams": [{ id: "team-1", name: "Kanbanana", archivedAt: null }],
  "/api/v1/states": [
    { id: "s-backlog", name: "Backlog", type: "backlog", teamId: "team-1" },
    { id: "s-todo", name: "Todo", type: "unstarted", teamId: "team-1" },
    { id: "s-doing", name: "In Progress", type: "started", teamId: "team-1" },
    { id: "s-review", name: "In Review", type: "started", teamId: "team-1" },
    { id: "s-done", name: "Done", type: "completed", teamId: "team-1" },
    { id: "s-canceled", name: "Canceled", type: "canceled", teamId: "team-1" },
  ],
  "/api/v1/issues?limit=10000": [
    issue("i-1", "KAN-1", "s-done", { projectId: "p-factory" }),
    issue("i-2", "KAN-2", "s-todo", { projectId: "p-factory", assigneeId: "u-agent" }),
    issue("i-3", "KAN-3", "s-todo", { projectId: "p-factory" }),
    issue("i-4", "KAN-4", "s-doing", { projectId: "p-factory", assigneeId: "u-agent" }),
    issue("i-5", "KAN-5", "s-review", { projectId: "p-factory" }),
    issue("i-6", "KAN-6", "s-backlog", { projectId: "p-factory" }),
    issue("i-7", "KAN-7", "s-canceled", { projectId: "p-factory" }),
    issue("i-8", "KAN-8", "s-backlog", { projectId: "p-factory", labelIds: ["l-review"] }),
    issue("i-9", "KAN-9", "s-todo", { projectId: "p-other" }),
    issue("i-10", "KAN-10", "s-todo", { projectId: "p-factory", labelIds: ["l-review"] }),
  ],
  "/api/v1/relations": [
    // KAN-4 (open) blocks KAN-2; KAN-1 (done) blocks KAN-3; an archived relation blocks KAN-6.
    { issueId: "i-4", relatedIssueId: "i-2", type: "blocks", archivedAt: null },
    { issueId: "i-1", relatedIssueId: "i-3", type: "blocks", archivedAt: null },
    { issueId: "i-4", relatedIssueId: "i-6", type: "blocks", archivedAt: ts(1) },
    { issueId: "i-9", relatedIssueId: "i-6", type: "related", archivedAt: null },
    // KAN-10 carries a review label but is still blocked, so blocked wins.
    { issueId: "i-4", relatedIssueId: "i-10", type: "blocks", archivedAt: null },
  ],
  "/api/v1/comments": [
    comment("i-4", "u-human", "Started on the proxy.", ts(1)),
    comment("i-4", "u-agent", "Tests pass locally.", ts(5)),
    comment("i-4", "u-agent", "Older note.", ts(3)),
    // A later human reply must not hide the agent's evidence.
    comment("i-4", "u-human", "Thanks!", ts(7)),
    // With no agent comment, the newest comment of any author is shown.
    comment("i-5", "u-human", "Please look at this.", ts(2)),
  ],
  "/api/v1/users": [
    { id: "u-agent", name: "builder", displayName: "Builder Agent", kind: "agent" },
    { id: "u-human", name: "hayden", displayName: "", kind: "human" },
  ],
  "/api/v1/labels": [{ id: "l-review", name: "Needs Review", color: "#fff" }],
  "/api/v1/projects": [
    { id: "p-factory", name: "T3 Factory v1" },
    { id: "p-other", name: "Other" },
  ],
};

function issue(id: string, identifier: string, stateId: string, extra: Record<string, unknown>) {
  return {
    id,
    teamId: "team-1",
    identifier,
    title: `Title ${identifier}`,
    stateId,
    assigneeId: null,
    projectId: null,
    labelIds: [],
    description: "ignored",
    ...extra,
  };
}

function comment(issueId: string, userId: string, body: string, createdAt: string) {
  return { id: `${issueId}-${createdAt}`, issueId, userId, body, createdAt, archivedAt: null };
}

type Route = (url: string) => HttpServerResponse.HttpServerResponse;

const fakeKanbanana = Effect.fn("fakeKanbanana")(function* (
  route: Route,
  ownServer?: HttpServer.HttpServer["Service"],
) {
  const seen: Array<SeenRequest> = [];
  const server = ownServer ?? (yield* HttpServer.HttpServer);
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      seen.push({
        url: request.url,
        authorization: request.headers.authorization,
        agent: request.headers["x-kanbanana-agent"],
      });
      return route(request.url);
    }),
  );
  if (!NetAddress.isInetAddress(server.address)) {
    return yield* Effect.die(new Error("Expected a TCP address"));
  }
  return { seen, url: `http://127.0.0.1:${server.address.port}` };
});

const kanbananaRoute: Route = (url) => {
  if (url === "/api/v1/health") {
    return HttpServerResponse.jsonUnsafe({ ok: true, version: "0.4.2", lastSyncId: 812 });
  }
  return url in BOARD_ROWS
    ? HttpServerResponse.jsonUnsafe(BOARD_ROWS[url])
    : HttpServerResponse.jsonUnsafe({ error: "not found" }, { status: 404 });
};

const tempDirs = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-factory-test-" });
  const dataDir = path.join(root, "kanbanana");
  const sessionsRoot = path.join(root, "sessions");
  yield* fileSystem.makeDirectory(dataDir, { recursive: true });
  yield* fileSystem.makeDirectory(sessionsRoot, { recursive: true });
  return { root, dataDir, sessionsRoot, fileSystem, path };
});

const withService = <A, E, R>(
  paths: FactoryService.FactoryPaths,
  use: (service: FactoryService.FactoryService["Service"]) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const service = yield* FactoryService.FactoryService;
    return yield* use(service);
  }).pipe(Effect.provide(FactoryService.layerWith(paths)));

describe("FactoryService", () => {
  it.effect("health calls /api/v1/health with no token and no agent header", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        yield* fileSystem.writeFileString(
          path.join(dataDir, "config.json"),
          JSON.stringify({ token: TOKEN }),
        );
        const kanbanana = yield* fakeKanbanana(kanbananaRoute);

        const health = yield* withService(
          { kanbananaDataDir: dataDir, kanbananaUrl: kanbanana.url, sessionsRoot },
          (service) => service.kanbananaHealth,
        );

        assert.deepStrictEqual(health, { reachable: true, version: "0.4.2", lastSyncId: 812 });
        assert.deepStrictEqual(kanbanana.seen, [
          { url: "/api/v1/health", authorization: undefined, agent: undefined },
        ]);
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeServices.layer])),
  );

  it.effect("health and board fail closed when Kanbanana is down", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        yield* fileSystem.writeFileString(
          path.join(dataDir, "config.json"),
          JSON.stringify({ token: TOKEN }),
        );
        // Port 1 refuses connections on loopback, as a stopped Kanbanana does.
        const paths = {
          kanbananaDataDir: dataDir,
          kanbananaUrl: "http://127.0.0.1:1",
          sessionsRoot,
        };

        const health = yield* withService(paths, (service) => service.kanbananaHealth);
        const board = yield* withService(paths, (service) => service.kanbananaBoard({}));

        assert.deepStrictEqual(health, {
          reachable: false,
          version: null,
          lastSyncId: null,
          error: "Kanbanana is not reachable.",
        });
        assert.deepStrictEqual(board, {
          reachable: false,
          teamName: null,
          counts: { backlog: 0, blocked: 0, active: 0, review: 0, done: 0 },
          issues: [],
          error: "Kanbanana is not reachable.",
        });
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("health gives up within its timeout when Kanbanana hangs", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot } = yield* tempDirs;
        const requested = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const server = yield* HttpServer.HttpServer;
        yield* server.serve(
          Effect.gen(function* () {
            yield* Deferred.succeed(requested, undefined);
            yield* Deferred.await(release);
            return HttpServerResponse.empty();
          }),
        );
        if (!NetAddress.isInetAddress(server.address)) {
          return yield* Effect.die(new Error("Expected a TCP address"));
        }
        const kanbananaUrl = `http://127.0.0.1:${server.address.port}`;

        const pending = yield* withService(
          { kanbananaDataDir: dataDir, kanbananaUrl, sessionsRoot },
          (service) => service.kanbananaHealth,
        ).pipe(Effect.forkScoped);
        yield* Deferred.await(requested);
        yield* TestClock.adjust("1500 millis");
        const health = yield* Fiber.join(pending);
        // Let the held request finish so the server can close.
        yield* Deferred.succeed(release, undefined);

        assert.deepStrictEqual(health, {
          reachable: false,
          version: null,
          lastSyncId: null,
          error: "Kanbanana did not answer in time.",
        });
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeServices.layer])),
  );

  it.effect("board buckets issues, resolves blockers and latest comments for a project", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        yield* fileSystem.writeFileString(
          path.join(dataDir, "config.json"),
          JSON.stringify({ token: TOKEN, port: 1 }),
        );
        const kanbanana = yield* fakeKanbanana(kanbananaRoute);

        const board = yield* withService(
          { kanbananaDataDir: dataDir, kanbananaUrl: kanbanana.url, sessionsRoot },
          (service) => service.kanbananaBoard({ project: "t3 factory V1" }),
        );

        assert.strictEqual(board.reachable, true);
        assert.strictEqual(board.teamName, "Kanbanana");
        assert.deepStrictEqual(board.counts, {
          backlog: 2,
          blocked: 2,
          active: 1,
          review: 2,
          done: 1,
        });
        assert.deepStrictEqual(
          board.issues.map((summary) => [
            summary.identifier,
            summary.bucket,
            summary.blockerIdentifiers,
          ]),
          [
            ["KAN-4", "active", []],
            ["KAN-5", "review", []],
            ["KAN-8", "review", []],
            ["KAN-2", "blocked", ["KAN-4"]],
            ["KAN-10", "blocked", ["KAN-4"]],
            ["KAN-3", "backlog", []],
            ["KAN-6", "backlog", []],
            ["KAN-1", "done", []],
          ],
        );
        const active = board.issues[0];
        assert.strictEqual(active?.assigneeName, "Builder Agent");
        assert.deepStrictEqual(active?.latestComment, {
          authorName: "Builder Agent",
          body: "Tests pass locally.",
          createdAt: ts(5),
        });
        assert.deepStrictEqual(board.issues[1]?.latestComment, {
          authorName: "hayden",
          body: "Please look at this.",
          createdAt: ts(2),
        });
        assert.isTrue(
          kanbanana.seen.every(
            (request) => request.authorization === `Bearer ${TOKEN}` && request.agent === undefined,
          ),
        );
        assert.notInclude(JSON.stringify(board), TOKEN);
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeServices.layer])),
  );

  it.effect("board never leaks the token when Kanbanana rejects it or echoes it back", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        yield* fileSystem.writeFileString(
          path.join(dataDir, "config.json"),
          JSON.stringify({ apiToken: TOKEN }),
        );
        const kanbanana = yield* fakeKanbanana(() =>
          HttpServerResponse.jsonUnsafe({ error: `bad token ${TOKEN}` }, { status: 401 }),
        );
        const paths = { kanbananaDataDir: dataDir, kanbananaUrl: kanbanana.url, sessionsRoot };

        const rejected = yield* withService(paths, (service) => service.kanbananaBoard({}));

        assert.strictEqual(rejected.reachable, false);
        assert.strictEqual(rejected.error, "Kanbanana rejected the stored token.");
        assert.notInclude(JSON.stringify(rejected), TOKEN);
        assert.strictEqual(kanbanana.seen[0]?.authorization, `Bearer ${TOKEN}`);
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeServices.layer])),
  );

  it.effect("board fails closed without a token and never calls Kanbanana", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot } = yield* tempDirs;
        const kanbanana = yield* fakeKanbanana(kanbananaRoute);

        const board = yield* withService(
          { kanbananaDataDir: dataDir, kanbananaUrl: kanbanana.url, sessionsRoot },
          (service) => service.kanbananaBoard({}),
        );

        assert.strictEqual(board.reachable, false);
        assert.match(board.error ?? "", /No Kanbanana token/);
        assert.deepStrictEqual(kanbanana.seen, []);
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeServices.layer])),
  );

  it.effect("health and board refuse a KANBANANA_URL that is not a plain loopback origin", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        yield* fileSystem.writeFileString(
          path.join(dataDir, "config.json"),
          JSON.stringify({ token: TOKEN }),
        );
        const kanbanana = yield* fakeKanbanana(kanbananaRoute);
        const hostPort = kanbanana.url.slice("http://".length);
        const refused = [
          "http://kanbanana.example.com:4477",
          "http://10.0.0.5:4477",
          `https://${hostPort}`,
          `ftp://${hostPort}`,
          `http://user:pass@${hostPort}`,
          `http://${hostPort}/?next=1`,
          `http://${hostPort}/#frag`,
          `http://${hostPort}/api`,
          "http://127.0.0.1",
          "not a url",
        ];

        for (const kanbananaUrl of refused) {
          const paths = { kanbananaDataDir: dataDir, kanbananaUrl, sessionsRoot };
          const health = yield* withService(paths, (service) => service.kanbananaHealth);
          const board = yield* withService(paths, (service) => service.kanbananaBoard({}));
          assert.isFalse(health.reachable, kanbananaUrl);
          assert.isFalse(board.reachable, kanbananaUrl);
          assert.strictEqual(board.error, "KANBANANA_URL must be a plain loopback http origin.");
        }
        assert.deepStrictEqual(kanbanana.seen, []);

        for (const kanbananaUrl of [kanbanana.url, `http://localhost:${hostPort.split(":")[1]}/`]) {
          const health = yield* withService(
            { kanbananaDataDir: dataDir, kanbananaUrl, sessionsRoot },
            (service) => service.kanbananaHealth,
          );
          assert.isTrue(health.reachable, kanbananaUrl);
        }
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeServices.layer])),
  );

  it.effect("board and health never follow a redirect, same-origin or cross-origin", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        yield* fileSystem.writeFileString(
          path.join(dataDir, "config.json"),
          JSON.stringify({ token: TOKEN }),
        );
        const elsewhere = yield* fakeKanbanana(kanbananaRoute);
        // The test server layer has one server, so each redirecting origin gets its own.
        const redirectTo = (target: (url: string) => string) =>
          Effect.gen(function* () {
            const server = yield* NodeHttpServer.make(() => NodeHttp.createServer(), {
              host: "127.0.0.1",
              port: 0,
            });
            return yield* fakeKanbanana(
              (url) =>
                HttpServerResponse.empty({ status: 307, headers: { location: target(url) } }),
              server,
            );
          });
        const crossOrigin = yield* redirectTo((url) => `${elsewhere.url}${url}`);
        const sameOrigin = yield* redirectTo(
          (url) => `${url}${url.includes("?") ? "&" : "?"}again`,
        );

        for (const kanbanana of [crossOrigin, sameOrigin]) {
          const paths = { kanbananaDataDir: dataDir, kanbananaUrl: kanbanana.url, sessionsRoot };
          const health = yield* withService(paths, (service) => service.kanbananaHealth);
          const board = yield* withService(paths, (service) => service.kanbananaBoard({}));
          assert.isFalse(health.reachable);
          assert.isFalse(board.reachable);
          assert.notInclude(JSON.stringify(board), TOKEN);
          // Each request was answered with a redirect once and never retried at the target.
          assert.isTrue(kanbanana.seen.every((request) => !request.url.includes("again")));
        }
        assert.deepStrictEqual(elsewhere.seen, []);
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeServices.layer])),
  );

  it.effect("readHandoffDraft refuses symlinks that escape the sessions root", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { root, dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        const outside = path.join(root, "outside");
        yield* fileSystem.makeDirectory(outside);
        yield* fileSystem.writeFileString(
          path.join(outside, "handoff-draft.json"),
          JSON.stringify({ schemaVersion: 1, session: "x", createdAt: "now", tickets: [] }),
        );
        // A session directory that is itself a symlink to somewhere else.
        yield* fileSystem.symlink(outside, path.join(sessionsRoot, "linkdir"));
        // A real session directory whose draft file is a symlink out of the root.
        yield* fileSystem.makeDirectory(path.join(sessionsRoot, "linkfile"));
        yield* fileSystem.symlink(
          path.join(outside, "handoff-draft.json"),
          path.join(sessionsRoot, "linkfile", "handoff-draft.json"),
        );
        const paths = { kanbananaDataDir: dataDir, kanbananaUrl: undefined, sessionsRoot };

        for (const sessionId of ["linkdir", "linkfile"]) {
          const error = yield* withService(paths, (service) =>
            service.readHandoffDraft({ sessionId }),
          ).pipe(Effect.flip);
          assert.strictEqual(error.reason, "invalid-session-id", sessionId);
        }
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("readHandoffDraft errors carry no cause or host path", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        // A directory where the draft file should be makes the read fail.
        yield* fileSystem.makeDirectory(path.join(sessionsRoot, "S-dir", "handoff-draft.json"), {
          recursive: true,
        });
        yield* fileSystem.makeDirectory(path.join(sessionsRoot, "S-bad"));
        yield* fileSystem.writeFileString(
          path.join(sessionsRoot, "S-bad", "handoff-draft.json"),
          "{ not json",
        );
        const paths = { kanbananaDataDir: dataDir, kanbananaUrl: undefined, sessionsRoot };

        for (const [sessionId, reason] of [
          ["S-dir", "unreadable"],
          ["S-bad", "invalid-draft"],
        ] as const) {
          const error = yield* withService(paths, (service) =>
            service.readHandoffDraft({ sessionId }),
          ).pipe(Effect.flip);
          assert.strictEqual(error.reason, reason);
          assert.notProperty(error, "cause");
          assert.notInclude(JSON.stringify(error), sessionsRoot);
        }
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("readHandoffDraft returns null when missing and the parsed draft when present", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        const paths = { kanbananaDataDir: dataDir, kanbananaUrl: undefined, sessionsRoot };
        const draft = {
          schemaVersion: 1,
          session: "S-20261207-t3-factory",
          createdAt: "2026-12-08T09:05:00-05:00",
          kanbananaProjectName: "T3 Factory v1",
          extraField: "dropped",
          tickets: [
            {
              draftKey: "02-proxy",
              title: "02: proxy",
              team: "engineering-ticket",
              repo: "/repo",
              branch: "tf/02",
              owns: ["apps/server/src/factory/**"],
              blockedBy: [],
              eligible: true,
            },
          ],
        };

        const missing = yield* withService(paths, (service) =>
          service.readHandoffDraft({ sessionId: "S-20261207-t3-factory" }),
        );
        yield* fileSystem.makeDirectory(path.join(sessionsRoot, "S-20261207-t3-factory"));
        yield* fileSystem.writeFileString(
          path.join(sessionsRoot, "S-20261207-t3-factory", "handoff-draft.json"),
          JSON.stringify(draft),
        );
        const present = yield* withService(paths, (service) =>
          service.readHandoffDraft({ sessionId: "S-20261207-t3-factory" }),
        );

        assert.isNull(missing);
        const { extraField: _dropped, ...expected } = draft;
        assert.deepStrictEqual(present, expected);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("readHandoffDraft rejects ids that would leave the sessions root", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { root, dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        // A real draft one level up proves rejection is not just a missing file.
        yield* fileSystem.writeFileString(path.join(root, "handoff-draft.json"), "{}");
        const paths = { kanbananaDataDir: dataDir, kanbananaUrl: undefined, sessionsRoot };

        for (const sessionId of ["..", ".", "../sessions", "a/../..", "a/b", "", "%2e%2e"]) {
          const error = yield* withService(paths, (service) =>
            service.readHandoffDraft({ sessionId }),
          ).pipe(Effect.flip);
          assert.strictEqual(error.reason, "invalid-session-id", sessionId);
        }
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("readHandoffDraft reports a malformed draft as invalid", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { dataDir, sessionsRoot, fileSystem, path } = yield* tempDirs;
        yield* fileSystem.makeDirectory(path.join(sessionsRoot, "S-bad"));
        yield* fileSystem.writeFileString(
          path.join(sessionsRoot, "S-bad", "handoff-draft.json"),
          JSON.stringify({ schemaVersion: 1, tickets: "nope" }),
        );

        const error = yield* withService(
          { kanbananaDataDir: dataDir, kanbananaUrl: undefined, sessionsRoot },
          (service) => service.readHandoffDraft({ sessionId: "S-bad" }),
        ).pipe(Effect.flip);

        assert.strictEqual(error.reason, "invalid-draft");
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});
