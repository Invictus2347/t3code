import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { testBoard, testIssue } from "./factoryTestFixtures";
import {
  findBuildThread,
  kanbananaPanelState,
  latestDiscussion,
  matchesKanbananaFilter,
} from "./kanbananaPanel";

const env = EnvironmentId.make("env");

describe("kanbananaPanelState", () => {
  it("reads loading, error, empty and populated from the board query", () => {
    expect(kanbananaPanelState(null, false).kind).toBe("loading");
    expect(kanbananaPanelState(null, true).kind).toBe("error");
    expect(kanbananaPanelState(testBoard({ reachable: false }), false).kind).toBe("error");
    expect(kanbananaPanelState(testBoard({ issues: [] }), false).kind).toBe("empty");
    expect(kanbananaPanelState(testBoard(), false).kind).toBe("populated");
  });

  it("reads a failed refresh as an error even while an older board is kept", () => {
    expect(kanbananaPanelState(testBoard(), true).kind).toBe("error");
    expect(kanbananaPanelState(testBoard({ issues: [] }), true).kind).toBe("error");
  });
});

describe("matchesKanbananaFilter", () => {
  it("counts review as active and keeps backlog only under All", () => {
    const board = testBoard();
    const ids = (filter: Parameters<typeof matchesKanbananaFilter>[1]) =>
      board.issues
        .filter((issue) => matchesKanbananaFilter(issue, filter))
        .map((i) => i.identifier);
    expect(ids("all")).toHaveLength(5);
    expect(ids("active")).toEqual(["KAN-8", "KAN-9"]);
    expect(ids("blocked")).toEqual(["KAN-10"]);
    expect(ids("done")).toEqual(["KAN-7"]);
  });
});

describe("findBuildThread", () => {
  const shell = (id: string, title: string, environmentId = env) => ({ id, title, environmentId });

  it("prefers the ticket PM thread and ignores other tickets and environments", () => {
    const shells = [
      shell("builder", "Build · KAN-9 · builder · S-1"),
      shell("pm", "Build · KAN-9 · ticket-pm · S-1"),
      shell("other-env", "Build · KAN-9 · ticket-pm · S-1", EnvironmentId.make("env-2")),
      shell("kan-90", "Build · KAN-90 · ticket-pm · S-1"),
    ];
    expect(findBuildThread(shells, env, "KAN-9")?.id).toBe("pm");
    expect(findBuildThread(shells.slice(0, 1), env, "KAN-9")?.id).toBe("builder");
    expect(findBuildThread(shells, env, "KAN-11")).toBeNull();
    expect(findBuildThread([shell("c", "Council · KAN-9 · critic")], env, "KAN-9")).toBeNull();
  });
});

describe("latestDiscussion", () => {
  it("picks the newest critic, builder or verifier comment over newer PM chatter", () => {
    const discussion = latestDiscussion(testBoard().issues);
    expect(discussion?.issue.identifier).toBe("KAN-9");
    expect(discussion?.role).toBe("critic");
  });

  it("falls back to the newest comment of anyone, or nothing", () => {
    const issues = [
      testIssue("KAN-1", {
        latestComment: { authorName: "pm", body: "old", createdAt: "2026-12-01T00:00:00Z" },
      }),
      testIssue("KAN-2", {
        latestComment: { authorName: "hayden", body: "new", createdAt: "2026-12-02T00:00:00Z" },
      }),
    ];
    expect(latestDiscussion(issues)?.comment.body).toBe("new");
    expect(latestDiscussion([testIssue("KAN-3")])).toBeNull();
  });
});
