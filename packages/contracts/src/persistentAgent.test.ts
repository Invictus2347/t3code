import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { CLIENT_GUARDED_RPC_SCOPES } from "./clientRpcPermissions.ts";
import { AuthOrchestrationOperateScope } from "./auth.ts";
import {
  PERSISTENT_AGENT_TEMPLATES,
  PersistentAgentAvatar,
  PersistentAgentCreateInput,
  PersistentAgentReadTopicInput,
  PersistentAgentRecord,
  PersistentAgentRpcError,
  PersistentAgentSprite,
  PersistentAgentTemplateId,
} from "./persistentAgent.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";

const decodeTopicInput = Schema.decodeUnknownExit(PersistentAgentReadTopicInput);
const decodeRecord = Schema.decodeUnknownExit(PersistentAgentRecord);
const decodeCreate = Schema.decodeUnknownExit(PersistentAgentCreateInput);
const decodeAvatar = Schema.decodeUnknownExit(PersistentAgentAvatar);
const isSprite = Schema.is(PersistentAgentSprite);

const record = (slug: string) => ({
  id: "agent-1",
  slug,
  name: "Project Manager",
  role: "",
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
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});

const MUTATING_METHODS = [
  WS_METHODS.agentsCreate,
  WS_METHODS.agentsUpdate,
  WS_METHODS.agentsDelete,
  WS_METHODS.agentsAttachThread,
  WS_METHODS.agentsWriteSoul,
  WS_METHODS.agentsMutateMemory,
  WS_METHODS.agentsWriteTopic,
  WS_METHODS.agentsUpsertItem,
  WS_METHODS.agentsAnswerItem,
  WS_METHODS.agentsDeleteItem,
];
const READ_METHODS = [
  WS_METHODS.agentsList,
  WS_METHODS.agentsGet,
  WS_METHODS.agentsReadTopic,
  WS_METHODS.agentsOverview,
];

describe("persistent agent contracts", () => {
  it("accepts topics that are one safe file name stem", () => {
    for (const topic of ["release-notes", "a", "v1.2_notes", "0abc"]) {
      expect(decodeTopicInput({ agentId: "agent-1", topic })._tag, topic).toBe("Success");
    }
  });

  it("rejects topics that could escape or alias the topics directory", () => {
    for (const topic of [
      "",
      ".",
      "..",
      "a..b",
      "../etc",
      "a/b",
      "a\\b",
      ".hidden",
      "Upper",
      "has space",
      "a".repeat(65),
    ]) {
      expect(decodeTopicInput({ agentId: "agent-1", topic })._tag, topic).toBe("Failure");
    }
  });

  it("accepts kebab-case slugs and rejects anything else", () => {
    for (const slug of ["pm", "release-shepherd", "qa-2"]) {
      expect(decodeRecord(record(slug))._tag, slug).toBe("Success");
    }
    for (const slug of ["", "PM", "a b", ".", "..", "a/b", "-a", "a-", "a--b", "a.b"]) {
      expect(decodeRecord(record(slug))._tag, slug).toBe("Failure");
    }
  });

  it("requires a non-blank name to create an agent", () => {
    expect(decodeCreate({ name: "Scout" })._tag).toBe("Success");
    expect(decodeCreate({ name: "   " })._tag).toBe("Failure");
  });

  it("ships one starter soul per template that names the working rules", () => {
    expect(PERSISTENT_AGENT_TEMPLATES.map((template) => template.id)).toEqual(
      PersistentAgentTemplateId.literals,
    );
    for (const template of PERSISTENT_AGENT_TEMPLATES) {
      expect(template.starterSoul).toContain("MEMORY.md");
      expect(template.starterSoul).toContain("worktree");
      expect(template.starterSoul).toContain("status");
      expect(isSprite(template.sprite), template.id).toBe(true);
    }
  });

  it("decodes avatars with or without an explicit pixel sprite and rejects unknown sprites", () => {
    expect(decodeAvatar({ emoji: "🧭", accent: "blue" })._tag).toBe("Success");
    expect(decodeAvatar({ emoji: "🧭", accent: "blue", sprite: "kevin" })._tag).toBe("Success");
    expect(decodeAvatar({ emoji: "🧭", accent: "blue", sprite: "unknown" })._tag).toBe("Failure");
  });

  it("keeps the wire error to a fixed reason and message", () => {
    const error = new PersistentAgentRpcError({ reason: "invalid-topic" });
    expect(error.message).toBe("The topic name is not a single safe file name.");
    expect(Object.keys(error).toSorted()).toEqual(["_tag", "reason"]);
  });

  it("registers every agent method and guards only the mutating ones", () => {
    for (const method of MUTATING_METHODS) {
      expect(WsRpcGroup.requests.has(method), method).toBe(true);
      expect(CLIENT_GUARDED_RPC_SCOPES[method], method).toBe(AuthOrchestrationOperateScope);
    }
    // Query atoms carry no client permission guard, so the server alone authorizes these reads.
    for (const method of READ_METHODS) {
      expect(WsRpcGroup.requests.has(method), method).toBe(true);
      expect(Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method), method).toBe(false);
    }
  });
});
