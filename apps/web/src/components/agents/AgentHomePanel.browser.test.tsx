import {
  EnvironmentId,
  type PersistentAgentDetail,
  type PersistentAgentItem,
  type PersistentAgentOverview,
  type PersistentAgentSummary,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { render } from "../../../test/render";

type Call = { readonly name: string; readonly value: unknown };

const state = vi.hoisted(() => ({
  listAtom: null as unknown,
  detailAtom: null as unknown,
  overviewAtom: null as unknown,
  topicAtom: null as unknown,
  detailWritable: null as unknown,
  overviewWritable: null as unknown,
  shells: new Map<string, unknown>(),
  writeTopicPromise: null as Promise<unknown> | null,
  calls: [] as Array<{ readonly name: string; readonly value: unknown }>,
  failing: new Set<string>(),
}));

vi.mock("~/state/agents", async () => {
  const { Atom: A } = await import("effect/reactivity");
  const command = (name: string) => ({ name });
  return {
    OPEN_AGENT_HOME_PANEL_EVENT: "t3:open-agent-home-panel",
    // Shared by every test, so each one opens the tab it needs.
    agentHomePreferredTabAtom: A.make("needs-you"),
    agentsListAtom: () => state.listAtom,
    agentsGetAtom: () => state.detailAtom,
    agentsOverviewAtom: () => state.overviewAtom,
    agentsReadTopicAtom: () => state.topicAtom,
    openEditAgentDialog: (value: unknown) => state.calls.push({ name: "openEdit", value }),
    agentCommands: {
      answerItem: command("answerItem"),
      upsertItem: command("upsertItem"),
      deleteItem: command("deleteItem"),
      writeSoul: command("writeSoul"),
      mutateMemory: command("mutateMemory"),
      writeTopic: command("writeTopic"),
    },
  };
});
vi.mock("~/state/threads", () => ({ threadEnvironment: { startTurn: { name: "startTurn" } } }));
vi.mock("~/state/entities", () => ({
  useThreadShell: (ref: { readonly threadId: string }) => state.shells.get(ref.threadId) ?? null,
}));
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand: (command: { name: string }) => record(command.name),
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: { name: string }) => record(command.name),
}));

function record(name: string) {
  return async (value: unknown) => {
    state.calls.push({ name, value });
    if (name === "writeTopic" && state.writeTopicPromise !== null) {
      const pending = state.writeTopicPromise;
      state.writeTopicPromise = null;
      return await pending;
    }
    const { AsyncResult: R } = await import("effect/reactivity");
    const Cause = await import("effect/Cause");
    return state.failing.has(name)
      ? R.failure(Cause.fail(new Error("socket closed at /Users/x")))
      : R.success(null);
  };
}

import { useRightPanelStore } from "~/rightPanelStore";
import { councilLaunchTargetAtom } from "../council/councilLaunch";
import { factoryHandoffTargetAtom } from "../factory/factoryHandoff";
import { AgentHomePanel, AgentHomePanelOpener } from "./AgentHomePanel";

const env = EnvironmentId.make("env");
const threadRef = { environmentId: env, threadId: ThreadId.make("pm-chat") };
const at = "2026-12-01T00:00:00.000Z";

const agent = {
  id: "agent-1",
  slug: "pm",
  name: "Project Manager",
  role: "",
  avatar: { emoji: "🧭", accent: "blue" },
  projectIds: ["p1"],
  primaryProjectId: "p1",
  defaultModelSelection: null,
  runtimeMode: "full-access",
  isolateWorkersInWorktrees: true,
  paused: false,
  primaryThreadId: "pm-chat",
  threadIds: ["pm-chat"],
  order: 0,
  createdAt: at,
  updatedAt: at,
} as unknown as PersistentAgentSummary["agent"];

const item = (number: number, status: PersistentAgentItem["status"], extra = {}) =>
  ({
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
    createdAt: at,
    updatedAt: at,
    closedAt: null,
    ...extra,
  }) as unknown as PersistentAgentItem;

const items = [
  item(3, "needs_you", { question: "Ship on Friday?", choices: ["Yes", "No"] }),
  item(4, "working"),
  item(5, "waiting", { waitReason: "Waiting on CI" }),
  item(6, "planned"),
  item(7, "done"),
];

const detail = {
  agent,
  soul: "I am the project manager.",
  memory: "# Memory\n- Releases go out on Thursdays\n- The API lives in apps/server\n",
  topics: ["releases"],
  items,
  recentMemoryHistory: [
    { timestamp: at, author: "agent", added: ["Releases go out on Thursdays"], removed: [] },
  ],
} as unknown as PersistentAgentDetail;

const overview = {
  agent,
  projects: [],
  managedThreads: [
    {
      id: "pm-chat",
      projectId: "p1",
      title: "PM chat",
      status: "idle",
      branch: null,
      worktreePath: null,
      model: "claude-opus-5-5",
      parentThreadId: null,
      isAgentChat: true,
      isChildWorker: false,
      hasPendingApproval: false,
      updatedAt: at,
    },
    {
      id: "worker-1",
      projectId: "p1",
      title: "Fix login",
      status: "running",
      branch: "fix/login",
      worktreePath: null,
      model: "gpt-6.2-astra",
      parentThreadId: "pm-chat",
      isAgentChat: false,
      isChildWorker: true,
      hasPendingApproval: true,
      updatedAt: at,
    },
  ],
  items,
  scheduledTasks: [
    { id: "t1", name: "Morning standup", enabled: true, nextRunAt: "2026-12-11T09:00:00.000Z" },
    { id: "t2", name: "Weekly report", enabled: false, nextRunAt: null },
  ],
} as unknown as PersistentAgentOverview;

const summary = {
  agent,
  needsYouCount: 1,
  workingItemCount: 1,
  openItemCount: 4,
  memoryLineCount: 2,
  topicCount: 1,
  soulPreview: null,
} as unknown as PersistentAgentSummary;

function setup(owned = true) {
  state.calls = [];
  state.failing = new Set();
  state.shells = new Map();
  state.writeTopicPromise = null;
  const unowned = { ...summary, agent: { ...agent, threadIds: [], primaryThreadId: null } };
  state.detailWritable = Atom.make(AsyncResult.success(detail));
  state.overviewWritable = Atom.make(AsyncResult.success(overview));
  state.listAtom = Atom.make(AsyncResult.success({ agents: [owned ? summary : unowned] }));
  state.detailAtom = state.detailWritable;
  state.overviewAtom = state.overviewWritable;
  state.topicAtom = Atom.make(
    AsyncResult.success({ topic: "releases", content: "# Releases\nThursday." }),
  );
}

function calls(name: string): ReadonlyArray<Call> {
  return state.calls.filter((call) => call.name === name);
}

describe("AgentHomePanel", () => {
  it("explains itself on a thread that is not an agent chat", async () => {
    setup(false);
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await expect.element(screen.getByText("Not an agent chat")).toBeVisible();
  });

  it("answers a question with one click and wakes the agent's chat", async () => {
    setup();
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: /^Needs you/ }).click();
    const question = screen.getByRole("article", { name: "#3 Item 3" });
    await expect.element(question).toBeVisible();
    expect(question.element().textContent).toContain("Ship on Friday?");
    await screen.getByRole("button", { name: "Yes" }).click();

    await expect.poll(() => calls("startTurn").length).toBe(1);
    expect(calls("answerItem")[0]!.value).toEqual({
      environmentId: env,
      input: { agentId: "agent-1", itemId: "item-3", answer: "Yes", nextStatus: "working" },
    });
    const turn = calls("startTurn")[0]!.value as {
      input: { threadId: string; message: { text: string } };
    };
    expect(turn.input.threadId).toBe("pm-chat");
    expect(turn.input.message.text).toBe("Decision on #3 (Item 3): Yes");
  });

  it("sends a written reply and lists threads waiting for approval", async () => {
    setup();
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: /^Needs you/ }).click();
    await screen.getByRole("textbox", { name: "Reply to #3" }).fill("Only after QA");
    await screen.getByRole("button", { name: "Send" }).click();
    await expect.poll(() => calls("startTurn").length).toBe(1);
    expect((calls("answerItem")[0]!.value as { input: { answer: string } }).input.answer).toBe(
      "Only after QA",
    );

    await screen.getByRole("button", { name: "Jump to Fix login" }).click();
    expect(screen.router!.state.location.pathname).toBe("/env/worker-1");
  });

  it("does not wake the agent when saving the answer fails, and says so without details", async () => {
    setup();
    state.failing.add("answerItem");
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: /^Needs you/ }).click();
    await screen.getByRole("button", { name: "No" }).click();
    const alert = screen.getByRole("alert");
    await expect.element(alert).toBeVisible();
    expect(alert.element().textContent).not.toMatch(/socket|\/Users/);
    expect(calls("startTurn")).toHaveLength(0);
  });

  it("groups work, changes status, adds items and lists managed threads", async () => {
    setup();
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: "Work" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Work" }))
      .toHaveAttribute("aria-selected", "true");
    const groups = [...screen.container.querySelectorAll("[data-group]")].map((group) =>
      group.getAttribute("data-group"),
    );
    expect(groups).toEqual(["working", "waiting", "planned", "done"]);
    await expect.element(screen.getByText("Waiting on CI")).toBeVisible();

    const planned = screen.container.querySelector('[data-group="planned"] [data-item="6"]')!;
    (planned.querySelector("button") as HTMLButtonElement).click();
    await expect.poll(() => calls("upsertItem").length).toBe(1);
    expect(calls("upsertItem")[0]!.value).toEqual({
      environmentId: env,
      input: { agentId: "agent-1", itemId: "item-6", status: "working" },
    });

    await screen.getByRole("button", { name: "Remove #7" }).click();
    await expect.poll(() => calls("deleteItem").length).toBe(1);

    await screen.getByRole("textbox", { name: "New item title" }).fill("Write release notes");
    await screen.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => calls("upsertItem").length).toBe(2);
    expect(calls("upsertItem")[1]!.value).toEqual({
      environmentId: env,
      input: {
        agentId: "agent-1",
        title: "Write release notes",
        description: null,
        status: "planned",
      },
    });

    await expect.element(screen.getByText("Agent chat")).toBeVisible();
    await expect.element(screen.getByText("Worker")).toBeVisible();
    await expect.element(screen.getByText("fix/login")).toBeVisible();
    for (const element of screen.container.querySelectorAll("*")) {
      expect(String(element.className)).not.toMatch(/animate-/);
    }
  });

  it("lists schedules and links to their settings", async () => {
    setup();
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: "Schedules" }).click();
    await expect.element(screen.getByText("Morning standup")).toBeVisible();
    await expect.element(screen.getByText("Enabled")).toBeVisible();
    await expect.element(screen.getByText("Not scheduled to run")).toBeVisible();
    await screen.getByRole("button", { name: "Manage scheduled tasks" }).click();
    expect(screen.router!.state.location.pathname).toBe("/settings/scheduled-tasks");
  });

  it("saves the soul, remembers and forgets facts, and edits topics", async () => {
    setup();
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: "Memory" }).click();

    const soul = screen.getByRole("textbox", { name: "SOUL.md" });
    await expect.element(soul).toHaveValue("I am the project manager.");
    await soul.fill("I keep releases on track.");
    await screen.getByRole("button", { name: "Save soul" }).click();
    await expect.poll(() => calls("writeSoul").length).toBe(1);

    await screen.getByRole("textbox", { name: "New fact to remember" }).fill("CI takes 8 minutes");
    await screen.getByRole("button", { name: "Remember", exact: true }).click();
    await expect.poll(() => calls("mutateMemory").length).toBe(1);
    expect(calls("mutateMemory")[0]!.value).toEqual({
      environmentId: env,
      input: { agentId: "agent-1", mode: "append", lines: ["CI takes 8 minutes"], author: "user" },
    });

    await screen.getByRole("button", { name: "Forget: Releases go out on Thursdays" }).click();
    await expect.poll(() => calls("mutateMemory").length).toBe(2);
    expect((calls("mutateMemory")[1]!.value as { input: unknown }).input).toMatchObject({
      mode: "remove",
      lines: ["Releases go out on Thursdays"],
    });

    await screen.getByRole("button", { name: "releases.md" }).click();
    const topic = screen.getByRole("textbox", { name: "Topic releases" });
    await expect.element(topic).toHaveValue("# Releases\nThursday.");
    await topic.fill("# Releases\nThursday at noon.");
    await screen.getByRole("button", { name: "Save topic" }).click();
    await expect.poll(() => calls("writeTopic").length).toBe(1);

    await screen.getByRole("textbox", { name: "New topic name" }).fill("../secrets");
    await expect.element(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    await screen.getByRole("textbox", { name: "New topic name" }).fill("deploys");
    await screen.getByRole("button", { name: "Create" }).click();
    await expect.poll(() => calls("writeTopic").length).toBe(2);
    expect((calls("writeTopic")[1]!.value as { input: { topic: string } }).input.topic).toBe(
      "deploys",
    );

    const history = screen.getByRole("region", { name: "Recent memory changes" });
    expect(history.element().textContent).toContain("+ Releases go out on Thursdays");
  });

  it("opens Agent Home beside the thread that asked for it", async () => {
    setup();
    const open = vi.spyOn(useRightPanelStore.getState(), "open").mockImplementation(() => {});
    await using _screen = await render(<AgentHomePanelOpener />);
    window.dispatchEvent(
      new CustomEvent("t3:open-agent-home-panel", { detail: { threadRef, tab: "work" } }),
    );
    window.dispatchEvent(new CustomEvent("t3:open-agent-home-panel", { detail: null }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(threadRef, "agent-home");
    open.mockRestore();
  });

  it("keeps every tab inside a 320px panel", async () => {
    setup();
    const container = document.createElement("div");
    container.style.width = "320px";
    container.style.height = "640px";
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />, { container });
    for (const name of ["Needs you", "Work", "Schedules", "Memory"]) {
      await screen.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
      await expect.element(screen.getByRole("tabpanel")).toBeVisible();
      const panel = container.firstElementChild as HTMLElement;
      expect(panel.scrollWidth, name).toBeLessThanOrEqual(container.clientWidth);
    }
  });

  it("rejects creating an existing topic name (with or without .md) without writing", async () => {
    setup();
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: "Memory" }).click();

    await screen.getByRole("textbox", { name: "New topic name" }).fill("releases.md");
    await screen.getByRole("button", { name: "Create" }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "Topic releases" }))
      .toHaveValue("# Releases\nThursday.");
    expect(calls("writeTopic")).toHaveLength(0);

    await screen.getByRole("button", { name: "releases.md" }).click();
    await screen.getByRole("textbox", { name: "New topic name" }).fill("releases");
    await screen.getByRole("button", { name: "Create" }).click();
    await expect.element(screen.getByRole("textbox", { name: "Topic releases" })).toBeVisible();
    expect(calls("writeTopic")).toHaveLength(0);
  });

  it("routes a decision opened on a secondary thread to the primary PM chat with its settings", async () => {
    setup();
    const secondaryRef = { environmentId: env, threadId: ThreadId.make("secondary-chat") };
    const secondaryAgent = { ...agent, threadIds: ["pm-chat", "secondary-chat"] };
    state.listAtom = Atom.make(
      AsyncResult.success({ agents: [{ ...summary, agent: secondaryAgent }] }),
    );
    state.shells.set("pm-chat", { runtimeMode: "approval-required", interactionMode: "plan" });
    state.shells.set("secondary-chat", { runtimeMode: "full-access", interactionMode: "default" });

    await using screen = await render(<AgentHomePanel threadRef={secondaryRef} />);
    await screen.getByRole("tab", { name: /^Needs you/ }).click();
    await screen.getByRole("button", { name: "Yes" }).click();

    await expect.poll(() => calls("startTurn").length).toBe(1);
    expect(calls("startTurn")[0]!.value).toMatchObject({
      environmentId: env,
      input: {
        threadId: "pm-chat",
        runtimeMode: "approval-required",
        interactionMode: "plan",
      },
    });
  });

  it("keeps the delivery failure and retry button visible even after the last question clears", async () => {
    setup();
    state.failing.add("startTurn");
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AgentHomePanel threadRef={threadRef} />
      </AppAtomRegistryProvider>,
    );
    await screen.getByRole("tab", { name: /^Needs you/ }).click();
    await screen.getByRole("button", { name: "Yes" }).click();

    await expect.poll(() => calls("startTurn").length).toBe(1);
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Retry send" })).toBeVisible();

    // Simulate the refresh clearing the last needs_you item.
    appAtomRegistry.set(
      state.detailWritable as Atom.Writable<unknown>,
      AsyncResult.success({
        ...detail,
        items: detail.items.filter((candidate) => candidate.status !== "needs_you"),
      }),
    );
    appAtomRegistry.set(
      state.overviewWritable as Atom.Writable<unknown>,
      AsyncResult.success({ ...overview, managedThreads: [] }),
    );
    await expect.element(screen.getByText("Nothing needs you right now.")).toBeVisible();
    await expect.element(screen.getByRole("alert")).toBeVisible();

    state.failing.delete("startTurn");
    await screen.getByRole("button", { name: "Retry send" }).click();
    await expect.poll(() => calls("startTurn").length).toBe(2);
    expect(calls("answerItem")).toHaveLength(1);
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  });

  it("preserves a new topic draft when an earlier topic save finishes afterward", async () => {
    setup();
    const multiTopicDetail = { ...detail, topics: ["releases", "deploy"] };
    state.detailAtom = Atom.make(AsyncResult.success(multiTopicDetail));
    state.topicAtom = Atom.make(AsyncResult.success({ topic: "releases", content: "Old A" }));
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await screen.getByRole("tab", { name: "Memory" }).click();

    await screen.getByRole("button", { name: "releases.md" }).click();
    await screen.getByRole("textbox", { name: "Topic releases" }).fill("Edited A");

    let resolveWrite!: (value: unknown) => void;
    state.writeTopicPromise = new Promise((resolve) => {
      resolveWrite = resolve;
    });
    await screen.getByRole("button", { name: "Save topic" }).click();
    await expect.poll(() => calls("writeTopic").length).toBe(1);

    // Before the write finishes, switch to deploy.md and edit its draft.
    state.topicAtom = Atom.make(AsyncResult.success({ topic: "deploy", content: "Old B" }));
    await screen.getByRole("button", { name: "deploy.md" }).click();
    const deployBox = screen.getByRole("textbox", { name: "Topic deploy" });
    await deployBox.fill("Draft B");

    resolveWrite(AsyncResult.success(multiTopicDetail));
    await expect.element(screen.getByRole("button", { name: "Save topic" })).toBeEnabled();

    await expect.element(deployBox).toHaveValue("Draft B");
  });

  it("supports roving tabIndex and keyboard arrow/home/end navigation across sections", async () => {
    setup();
    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    const needsTab = screen.getByRole("tab", { name: /^Needs you/ });
    const workTab = screen.getByRole("tab", { name: "Work" });
    const memoryTab = screen.getByRole("tab", { name: "Memory" });
    await needsTab.click();
    expect((needsTab.element() as HTMLElement).tabIndex).toBe(0);
    expect((workTab.element() as HTMLElement).tabIndex).toBe(-1);

    await userEvent.keyboard("{ArrowRight}");
    await expect.element(workTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(workTab.element());
    expect(screen.getByRole("tabpanel").element().getAttribute("aria-labelledby")).toBe(
      workTab.element().id,
    );

    await userEvent.keyboard("{End}");
    await expect.element(memoryTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(memoryTab.element());

    await userEvent.keyboard("{Home}");
    await expect.element(needsTab).toHaveAttribute("aria-selected", "true");
  });

  it("renders the Contact Dossier sprite header and quick action pills for Kanbanana, Factory, Council, Soul, and Edit", async () => {
    setup();
    const openPanel = vi.spyOn(useRightPanelStore.getState(), "open").mockImplementation(() => {});
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AgentHomePanel threadRef={threadRef} />
      </AppAtomRegistryProvider>,
    );
    try {
      const sprite = screen.container.querySelector('svg[data-sprite="kevin"]');
      expect(sprite).not.toBeNull();
      expect(sprite?.getAttribute("data-activity")).toBe("waiting");

      await screen.getByRole("button", { name: "Kanbanana" }).click();
      expect(openPanel).toHaveBeenCalledWith(threadRef, "kanbanana");

      await screen.getByRole("button", { name: "Factory" }).click();
      expect(appAtomRegistry.get(factoryHandoffTargetAtom)).toEqual({ threadRef });

      await screen.getByRole("button", { name: "Council" }).click();
      expect(appAtomRegistry.get(councilLaunchTargetAtom)).toEqual({
        environmentId: env,
        projectId: "p1",
      });

      await screen.getByRole("button", { name: "Soul" }).click();
      await expect
        .element(screen.getByRole("tab", { name: "Memory" }))
        .toHaveAttribute("aria-selected", "true");

      await screen.getByRole("button", { name: "Edit" }).click();
      expect(calls("openEdit")[0]!.value).toEqual({ environmentId: env, agentId: "agent-1" });
    } finally {
      openPanel.mockRestore();
      appAtomRegistry.set(factoryHandoffTargetAtom, null);
      appAtomRegistry.set(councilLaunchTargetAtom, null);
    }
  });

  it("shows live Waiting on you status alongside agent role when a managed worker has a pending approval", async () => {
    setup();
    const roleAgent = { ...agent, role: "Keeps releases green" };
    const noQuestionSummary = {
      ...summary,
      agent: roleAgent,
      needsYouCount: 0,
      workingItemCount: 0,
    };
    const noQuestionDetail = {
      ...detail,
      agent: roleAgent,
      items: detail.items.filter(
        (item) => item.status !== "needs_you" && item.status !== "working",
      ),
    };
    state.listAtom = Atom.make(AsyncResult.success({ agents: [noQuestionSummary] }));
    state.detailAtom = Atom.make(AsyncResult.success(noQuestionDetail));

    await using screen = await render(<AgentHomePanel threadRef={threadRef} />);
    await expect.element(screen.getByText("Keeps releases green")).toBeVisible();
    await expect.element(screen.getByText("Waiting on you")).toBeVisible();
    const sprite = screen.container.querySelector('svg[data-sprite="kevin"]');
    expect(sprite?.getAttribute("data-activity")).toBe("waiting");
  });
});
