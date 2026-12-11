import { describe, expect, it } from "@effect/vitest";
import {
  type PersistentAgentItem,
  PersistentAgentId,
  type PersistentAgentManagedProject,
  type PersistentAgentRecord,
  ProjectId,
} from "@t3tools/contracts";

import {
  buildPersistentAgentDelta,
  buildPersistentAgentPreamble,
  fingerprintPolicy,
  fingerprintText,
} from "./agentPreamble.ts";

const agent: PersistentAgentRecord = {
  id: PersistentAgentId.make("agent-1"),
  slug: "atlas",
  name: "Atlas",
  role: "Keeps the release moving.",
  avatar: { emoji: "🧭", accent: "blue" },
  projectIds: [ProjectId.make("project-1")],
  primaryProjectId: ProjectId.make("project-1"),
  defaultModelSelection: null,
  runtimeMode: "full-access",
  isolateWorkersInWorktrees: true,
  paused: false,
  primaryThreadId: null,
  threadIds: [],
  order: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const item = (
  number: number,
  status: PersistentAgentItem["status"],
  extra: Partial<PersistentAgentItem> = {},
): PersistentAgentItem => ({
  id: `item-${number}`,
  number,
  title: `Item ${number}`,
  description: null,
  status,
  question: null,
  choices: [],
  answer: null,
  waitReason: null,
  linkedThreadIds: [],
  linkedPrUrls: [],
  createdAt: agent.createdAt,
  updatedAt: agent.createdAt,
  closedAt: null,
  ...extra,
});

const context = (
  soul: string,
  memoryText: string,
  topics: Record<string, string> = {},
  record: PersistentAgentRecord = agent,
  projects: ReadonlyArray<PersistentAgentManagedProject> = [],
) => ({
  policyHash: fingerprintPolicy(record),
  soulHash: fingerprintText(soul),
  soul,
  agent: record,
  projects,
  memoryText,
  topicHashes: new Map(
    Object.entries(topics).map(([topic, text]) => [topic, fingerprintText(text)]),
  ),
});

describe("buildPersistentAgentPreamble", () => {
  it("names the agent, its projects, notes, open items and worktree rule", () => {
    const text = buildPersistentAgentPreamble({
      agent: { ...agent, paused: true },
      projects: [
        {
          id: ProjectId.make("project-1"),
          name: "Web",
          workspaceRoot: "/work/web",
          defaultThreadEnvMode: "worktree",
        },
      ],
      soul: "# Soul\nI am Bob.",
      memory: "- ships on Fridays\n",
      topics: ["release"],
      openItems: [
        item(2, "planned"),
        item(1, "needs_you", { question: "Ship today?" }),
        item(3, "waiting", { waitReason: "CI" }),
      ],
    });

    expect(text).toContain("You are Atlas, a persistent Project Manager agent in T3 Code");
    expect(text).toContain("Your name is Atlas");
    expect(text).toContain("Status: PAUSED");
    expect(text).toContain("- Web (projectId `project-1`, /work/web, new threads: worktree)");
    expect(text).toContain("- ships on Fridays");
    expect(text).toContain("memory/release.md");
    expect(text).toContain('`isolation: "worktree"`');
    // needs_you sorts first, with its question.
    expect(text.indexOf("#1 [needs_you] Item 1: Ship today?")).toBeLessThan(
      text.indexOf("#2 [planned]"),
    );
    expect(text).toContain("#3 [waiting] Item 3: CI");
  });

  it("leaves out the worktree rule when isolation is off", () => {
    const text = buildPersistentAgentPreamble({
      agent: { ...agent, isolateWorkersInWorktrees: false },
      projects: [],
      soul: "",
      memory: "",
      topics: [],
      openItems: [],
    });
    expect(text).not.toContain('isolation: "worktree"');
    expect(text).toContain("Worker worktree isolation: OFF.");
    expect(text).toContain("No open work items.");
  });
});

describe("buildPersistentAgentDelta", () => {
  it("is null when nothing changed", () => {
    const same = context("soul", "- a\n", { release: "notes" });
    expect(buildPersistentAgentDelta({ previous: same, current: same })).toBeNull();
  });

  it("sends only what changed", () => {
    const delta = buildPersistentAgentDelta({
      previous: context("old soul", "- a\n- b\n", { release: "v1", old: "x" }),
      current: context("new soul", "- b\n- c\n", { release: "v2", fresh: "y" }),
    });

    expect(delta).toContain("Your SOUL.md was updated outside this chat");
    expect(delta).toContain("new soul");
    expect(delta).toContain("Added:\n- c\nRemoved:\n- a");
    expect(delta).toContain("memory/release.md (updated)");
    expect(delta).toContain("memory/fresh.md (new)");
    expect(delta).toContain("memory/old.md (removed)");
  });

  it("sends the whole capped memory when the diff is large", () => {
    const before = Array.from({ length: 50 }, (_, index) => `- old ${index}`).join("\n");
    const after = Array.from({ length: 50 }, (_, index) => `- new ${index}`).join("\n");
    const delta = buildPersistentAgentDelta({
      previous: context("soul", before),
      current: context("soul", after),
    });
    expect(delta).toContain("current notes:");
    expect(delta).not.toContain("Removed:");
    expect(delta).toContain("- new 49");
  });

  it("emits a policy delta when pause state or worktree isolation changes", () => {
    const delta = buildPersistentAgentDelta({
      previous: context("soul", ""),
      current: context(
        "soul",
        "",
        {},
        { ...agent, paused: true, isolateWorkersInWorktrees: false },
      ),
    });
    expect(delta).toContain("Your agent settings were updated");
    expect(delta).toContain("Status: PAUSED");
    expect(delta).toContain("Worker worktree isolation: OFF.");
  });
});
