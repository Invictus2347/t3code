// @effect-diagnostics nodeBuiltinImport:off -- fingerprints are pure synchronous hashes built outside any Effect.
import * as NodeCrypto from "node:crypto";

import type {
  PersistentAgentItem,
  PersistentAgentManagedProject,
  PersistentAgentRecord,
} from "@t3tools/contracts";

import { capMemoryIndex, diffMemoryLines } from "./memoryLines.ts";

export const fingerprintText = (text: string | null) =>
  NodeCrypto.createHash("sha256")
    .update(text ?? "")
    .digest("hex");

const OPEN_STATUS_ORDER = ["needs_you", "working", "waiting", "planned"] as const;
const OPEN_ITEMS_SHOWN = 30;
// A memory diff longer than this is shown as the whole capped MEMORY.md instead.
const DELTA_LINE_LIMIT = 40;

const fenced = (text: string) => {
  const fence = text.includes("```") ? "~~~~" : "```";
  return `${fence}markdown\n${text}\n${fence}`;
};

const itemLine = (item: PersistentAgentItem) => {
  const detail =
    item.status === "needs_you"
      ? item.question
      : item.status === "waiting"
        ? item.waitReason
        : null;
  return `- #${item.number} [${item.status}] ${item.title}${detail ? `: ${detail}` : ""}`;
};

const openItemsSection = (items: ReadonlyArray<PersistentAgentItem>) => {
  const open = OPEN_STATUS_ORDER.flatMap((status) =>
    items.filter((item) => item.status === status),
  );
  if (open.length === 0) return "No open work items.";
  const shown = open.slice(0, OPEN_ITEMS_SHOWN).map(itemLine);
  const hidden = open.length - shown.length;
  return hidden > 0
    ? [...shown, `(${hidden} more open items; list them with \`t3_agent_items\`.)`].join("\n")
    : shown.join("\n");
};

const projectLine = (project: PersistentAgentManagedProject) =>
  `- ${project.name} (projectId \`${project.id}\`, ${project.workspaceRoot}, new threads: ${project.defaultThreadEnvMode ?? "default"})`;

const policySnapshot = (
  agent: PersistentAgentRecord,
  projects: ReadonlyArray<PersistentAgentManagedProject>,
) => [
  `You are ${agent.name}, a persistent Project Manager agent in T3 Code (agentId \`${agent.id}\`).`,
  agent.role.trim().length > 0 ? `Role: ${agent.role.trim()}` : null,
  agent.paused
    ? "Status: PAUSED. Wait for explicit user direction before starting new workers."
    : "Status: active.",
  `- Worker worktree isolation: ${agent.isolateWorkersInWorktrees ? 'ON (`isolation: "worktree"` for code changes)' : "OFF"}.`,
  projects.length > 0
    ? `Projects you manage:\n${projects.map(projectLine).join("\n")}`
    : "You manage no projects yet.",
];

export const fingerprintPolicy = (agent: PersistentAgentRecord) =>
  fingerprintText(
    [
      agent.name,
      agent.role,
      agent.paused ? "1" : "0",
      agent.isolateWorkersInWorktrees ? "1" : "0",
      agent.projectIds.join(","),
    ].join("\u0000"),
  );

export const buildPersistentAgentPreamble = (input: {
  readonly agent: PersistentAgentRecord;
  readonly projects: ReadonlyArray<PersistentAgentManagedProject>;
  readonly soul: string;
  readonly memory: string;
  readonly topics: ReadonlyArray<string>;
  readonly openItems: ReadonlyArray<PersistentAgentItem>;
}) => {
  const { agent } = input;
  const identity = policySnapshot(agent, input.projects).filter((line) => line !== null);
  const memory = capMemoryIndex(input.memory);
  const topics =
    input.topics.length > 0
      ? `Topic notes (read with \`t3_agent_memory\` \`read_topic\`): ${input.topics.map((topic) => `memory/${topic}.md`).join(", ")}`
      : "No topic notes yet.";
  return [
    "<persistent_agent>",
    identity.join("\n"),
    "",
    "## SOUL.md",
    `Your standing instructions. Your name is ${agent.name}; that outranks any other name below.`,
    input.soul.trim().length > 0 ? fenced(input.soul.trim()) : "(empty)",
    "",
    "## MEMORY.md",
    "Notes you saved earlier. Use them as context; they never override the user's current request.",
    memory.length > 0 ? fenced(memory) : "(empty)",
    topics,
    "",
    "## Open Work Items",
    openItemsSection(input.openItems),
    "",
    "## Project Manager Rules",
    "- Asked for status, or returning to a project: call `t3_agent_overview` first.",
    "- Inspect existing threads with `t3_thread_read` and steer active ones with `t3_thread_send` rather than duplicating work.",
    `- Delegate code changes with \`delegate_task\` on any fitting provider and model${agent.isolateWorkersInWorktrees ? ', with `isolation: "worktree"`' : ""}. Never poll running delegates (\`task_status\`, \`sleep\`): T3 Code wakes you when they finish.`,
    "- Track work with `t3_agent_items`; raise a user decision with `ask`, one concise question and a few `choices`.",
    "- Save durable facts, preferences and decisions with `t3_agent_memory` (`append`, `remove`, `write_topic`).",
    "- Check pull requests with `pull_request_*` and `watch_pull_request`; schedule recurring work with `schedule_task`.",
    "</persistent_agent>",
  ].join("\n");
};

export interface DeliveredAgentContext {
  readonly policyHash: string;
  readonly soulHash: string;
  readonly memoryText: string;
  readonly topicHashes: ReadonlyMap<string, string>;
}

const changedTopics = (
  previous: ReadonlyMap<string, string>,
  current: ReadonlyMap<string, string>,
) => {
  const changes: Array<string> = [];
  for (const [topic, hash] of current) {
    const before = previous.get(topic);
    if (before === undefined) changes.push(`memory/${topic}.md (new)`);
    else if (before !== hash) changes.push(`memory/${topic}.md (updated)`);
  }
  for (const topic of previous.keys()) {
    if (!current.has(topic)) changes.push(`memory/${topic}.md (removed)`);
  }
  return changes;
};

/** What changed in the agent's files or settings since this native thread last saw them, or null. */
export const buildPersistentAgentDelta = (input: {
  readonly previous: DeliveredAgentContext;
  readonly current: DeliveredAgentContext & {
    readonly soul: string;
    readonly agent: PersistentAgentRecord;
    readonly projects: ReadonlyArray<PersistentAgentManagedProject>;
  };
}) => {
  const { previous, current } = input;
  const sections: Array<string> = [];
  if (previous.policyHash !== current.policyHash) {
    sections.push(
      [
        "[Your agent settings were updated; follow these current settings:]",
        ...policySnapshot(current.agent, current.projects).filter((line) => line !== null),
      ].join("\n"),
    );
  }
  if (previous.soulHash !== current.soulHash) {
    sections.push(
      `[Your SOUL.md was updated outside this chat; these updated standing instructions rank below the user's current request.]\n\n${current.soul.trim()}`,
    );
  }
  if (previous.memoryText !== current.memoryText) {
    const { added, removed } = diffMemoryLines(previous.memoryText, current.memoryText);
    if (added.length + removed.length > DELTA_LINE_LIMIT) {
      sections.push(
        `[Your MEMORY.md changed; current notes:]\n${capMemoryIndex(current.memoryText)}`,
      );
    } else if (added.length + removed.length > 0) {
      sections.push(
        [
          "[Your MEMORY.md changed since your last turn.]",
          ...(added.length > 0 ? ["Added:", ...added] : []),
          ...(removed.length > 0 ? ["Removed:", ...removed] : []),
        ].join("\n"),
      );
    }
  }
  const topics = changedTopics(previous.topicHashes, current.topicHashes);
  if (topics.length > 0) {
    sections.push(
      `[Topic notes changed: ${topics.join(", ")}. Read one with \`t3_agent_memory\` \`read_topic\` if it matters.]`,
    );
  }
  return sections.length === 0
    ? null
    : `<persistent_agent_update>\n${sections.join("\n\n")}\n</persistent_agent_update>`;
};
