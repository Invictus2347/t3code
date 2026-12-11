import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  PersistentAgentId,
  type PersistentAgentRecord,
  type PersistentAgentSummary,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  agentLiveStatus,
  collectAgentChildWorkers,
  collectAgentOwnedThreadKeys,
  findAgentForThread,
} from "./agentTemplates";

const environmentId = EnvironmentId.make("env");

function agent(overrides: Partial<PersistentAgentRecord> = {}): PersistentAgentRecord {
  return {
    id: PersistentAgentId.make("agent-1"),
    slug: "pm",
    name: "PM",
    role: "",
    avatar: { emoji: "🧭", accent: "blue" },
    projectIds: [],
    primaryProjectId: null,
    defaultModelSelection: null,
    runtimeMode: "full-access",
    isolateWorkersInWorktrees: true,
    paused: false,
    primaryThreadId: ThreadId.make("chat-1"),
    threadIds: [ThreadId.make("chat-2")],
    order: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function summary(
  record: PersistentAgentRecord,
  counts: Partial<Pick<PersistentAgentSummary, "needsYouCount" | "workingItemCount">> = {},
): PersistentAgentSummary {
  return {
    agent: record,
    needsYouCount: 0,
    workingItemCount: 0,
    openItemCount: 0,
    memoryLineCount: 0,
    topicCount: 0,
    soulPreview: null,
    ...counts,
  };
}

function shell(id: string, parent: string | null, deletedAt: string | null = null) {
  return {
    id: ThreadId.make(id),
    lineage: {
      parentThreadId: parent === null ? null : ThreadId.make(parent),
      relationshipToParent: null,
      rootThreadId: ThreadId.make(parent ?? id),
    },
    deletedAt,
  };
}

describe("agent thread ownership", () => {
  it("finds the agent owning a primary or secondary chat", () => {
    const other = summary(
      agent({ id: PersistentAgentId.make("other"), primaryThreadId: null, threadIds: [] }),
    );
    const owner = summary(agent());
    expect(findAgentForThread([other, owner], ThreadId.make("chat-1"))).toBe(owner);
    expect(findAgentForThread([other, owner], ThreadId.make("chat-2"))).toBe(owner);
    expect(findAgentForThread([other, owner], ThreadId.make("nope"))).toBeNull();
  });

  it("keys every chat an agent owns in its environment", () => {
    expect(collectAgentOwnedThreadKeys(environmentId, [summary(agent())])).toEqual(
      new Set(
        ["chat-2", "chat-1"].map((id) =>
          scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(id))),
        ),
      ),
    );
  });

  it("collects live workers spawned from any of the agent's chats", () => {
    const workers = collectAgentChildWorkers(agent(), [
      shell("chat-1", null),
      shell("worker-a", "chat-1"),
      shell("worker-b", "chat-2"),
      shell("worker-gone", "chat-1", "2026-12-02T00:00:00.000Z"),
      shell("stranger", "elsewhere"),
    ]);
    expect(workers.map((worker) => worker.id)).toEqual(["worker-a", "worker-b"]);
  });
});

describe("agentLiveStatus", () => {
  it.each([
    {
      name: "paused wins",
      record: agent({ paused: true }),
      counts: { needsYouCount: 2 },
      workers: [],
      want: "paused",
    },
    {
      name: "needs you",
      record: agent(),
      counts: { needsYouCount: 1 },
      workers: [{ status: "running" as const }],
      want: "needs-you",
    },
    {
      name: "active worker",
      record: agent(),
      counts: {},
      workers: [{ status: "running" as const }],
      want: "working",
    },
    {
      name: "working item",
      record: agent(),
      counts: { workingItemCount: 1 },
      workers: [],
      want: "working",
    },
    {
      name: "settled workers",
      record: agent(),
      counts: {},
      workers: [{ status: "completed" as const }, { status: "idle" as const }],
      want: "idle",
    },
  ])("$name", ({ record, counts, workers, want }) => {
    expect(agentLiveStatus(summary(record, counts), workers)).toBe(want);
  });
});
