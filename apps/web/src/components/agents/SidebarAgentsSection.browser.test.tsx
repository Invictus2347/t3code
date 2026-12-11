import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  PersistentAgentId,
  type PersistentAgentRecord,
  type PersistentAgentSummary,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { render } from "../../../test/render";

const environmentId = EnvironmentId.make("env");
const COLLAPSED_KEY = "t3code:sidebar-agents-collapsed:v1";
const state = vi.hoisted(() => ({
  primary: "env" as string | null,
  listAtom: null as unknown,
  shells: [] as ReadonlyArray<unknown>,
  commands: {} as Record<string, ReturnType<typeof vi.fn>>,
  createThread: null as unknown as ReturnType<typeof vi.fn>,
}));

vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => state.primary,
  useEnvironmentProviders: () => new Map(),
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ id: "web", environmentId: "env", title: "Web" }],
  useQuietThreadShells: () => state.shells,
}));
vi.mock("../../state/threads", () => ({ threadEnvironment: { create: {} } }));
vi.mock("../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => state.createThread,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly label: string }) => state.commands[command.label],
}));
vi.mock(import("../../state/agents"), async (original) => ({
  ...(await original()),
  agentsListAtom: (() => state.listAtom) as never,
  agentCommands: Object.fromEntries(
    ["attachThread", "update"].map((label) => [label, { label }]),
  ) as never,
}));

import { useRightPanelStore } from "~/rightPanelStore";
import {
  OPEN_AGENT_HOME_PANEL_EVENT,
  agentDialogStateAtom,
  agentHomePreferredTabAtom,
} from "~/state/agents";
import { SidebarAgentsSection } from "./SidebarAgentsSection";

function agent(overrides: Partial<PersistentAgentRecord> = {}): PersistentAgentRecord {
  return {
    id: PersistentAgentId.make("pm"),
    slug: "pm",
    name: "Project Manager",
    role: "Keeps work moving",
    avatar: { emoji: "🧭", accent: "blue" },
    projectIds: [ProjectId.make("web")],
    primaryProjectId: ProjectId.make("web"),
    defaultModelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "opus" },
    runtimeMode: "full-access",
    isolateWorkersInWorktrees: true,
    paused: false,
    primaryThreadId: ThreadId.make("chat"),
    threadIds: [ThreadId.make("chat")],
    order: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function summary(record: PersistentAgentRecord, needsYouCount = 0): PersistentAgentSummary {
  return {
    agent: record,
    needsYouCount,
    workingItemCount: 0,
    openItemCount: 0,
    memoryLineCount: 0,
    topicCount: 0,
    soulPreview: null,
  };
}

function shell(id: string, parent: string | null, status: string, branch: string | null = null) {
  return {
    environmentId,
    id: ThreadId.make(id),
    title: `Thread ${id}`,
    branch,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    deletedAt: null,
    lineage: {
      parentThreadId: parent === null ? null : ThreadId.make(parent),
      relationshipToParent: null,
      rootThreadId: ThreadId.make(parent ?? id),
    },
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    source: { status },
  };
}

async function renderSection(
  agents: ReadonlyArray<PersistentAgentSummary>,
  options: { readonly activeAgentId?: PersistentAgentId | null } = {},
) {
  state.listAtom = Atom.make(AsyncResult.success({ agents }));
  state.createThread = vi.fn(async () => AsyncResult.success(undefined));
  state.commands = {
    attachThread: vi.fn(async () => AsyncResult.success(agents[0]?.agent)),
    update: vi.fn(async () => AsyncResult.success(agents[0]?.agent)),
  };
  const screen = await render(
    <AppAtomRegistryProvider>
      <SidebarAgentsSection activeAgentId={options.activeAgentId ?? null} />
    </AppAtomRegistryProvider>,
  );
  const disposeScreen = screen[Symbol.asyncDispose].bind(screen);
  return Object.assign(screen, {
    // The shared mock state and stored preferences reset with the screen that used them.
    [Symbol.asyncDispose]: async () => {
      await disposeScreen();
      window.localStorage.removeItem(COLLAPSED_KEY);
      appAtomRegistry.set(agentDialogStateAtom, null);
      appAtomRegistry.set(agentHomePreferredTabAtom, "needs-you");
      state.primary = "env";
      state.shells = [];
    },
  });
}

it("offers one compact row to create the first agent", async () => {
  await using screen = await renderSection([]);
  const region = screen.getByRole("region", { name: "Persistent agents" });
  await expect.element(region).toBeVisible();
  await userEvent.click(region.getByRole("button", { name: "New project manager", exact: true }));
  expect(appAtomRegistry.get(agentDialogStateAtom)).toEqual({
    mode: "create",
    environmentId,
    initialProjectId: null,
  });
});

it("renders nothing without a primary environment", async () => {
  state.primary = null;
  await using screen = await renderSection([]);
  expect(screen.container.textContent).toBe("");
});

it("shows status, needs-you count and the agent's workers", async () => {
  state.shells = [
    shell("chat", null, "idle"),
    shell("worker", "chat", "running", "agent/fix-login"),
    shell("stranger", null, "running"),
  ];
  await using screen = await renderSection([summary(agent(), 2)]);

  const open = screen.getByRole("button", { name: "Open Project Manager" });
  await expect.element(open).toBeVisible();
  expect(open.element().textContent).toContain("2 needs you");
  await expect.element(open.getByRole("img", { name: "Needs you" })).toBeInTheDocument();

  await userEvent.click(
    screen.getByRole("button", { name: "Show chats and workers of Project Manager" }),
  );
  const children = screen.getByRole("list", { name: "Chats and workers of Project Manager" });
  expect(children.element().closest(".group\\/agent-row")).toBeNull();
  const overlay = screen.getByRole("button", { name: "Actions for Project Manager" }).element()
    .parentElement as HTMLElement;
  expect(overlay.className).toContain("group-focus-within/agent-row:opacity-100");
  expect(overlay.parentElement?.contains(open.element())).toBe(true);
  const worker = children.getByRole("button", { name: "Open Thread worker" });
  await expect.element(worker).toBeVisible();
  expect(worker.element().textContent).toContain("agent/fix-login");
  await expect.element(worker.getByRole("img", { name: "Working" })).toBeInTheDocument();
  await expect
    .element(children.getByRole("button", { name: "Open Thread stranger" }))
    .not.toBeInTheDocument();
});

it("starts and attaches a primary chat when the agent has none yet", async () => {
  await using screen = await renderSection([
    summary(agent({ primaryThreadId: null, threadIds: [] })),
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Open Project Manager" }));

  await vi.waitFor(() => expect(state.commands.attachThread).toHaveBeenCalledTimes(1));
  const [created] = state.createThread.mock.calls[0] as [
    { readonly input: { readonly threadId: ThreadId; readonly projectId: string } },
  ];
  expect(created.input.projectId).toBe("web");
  expect(state.commands.attachThread).toHaveBeenCalledWith({
    environmentId,
    input: { agentId: "pm", threadId: created.input.threadId, setPrimary: true },
  });
});

it("collapses to a needs-you badge and remembers it", async () => {
  await using screen = await renderSection([summary(agent(), 3)]);
  await userEvent.click(screen.getByRole("button", { name: "Agents", exact: true }));

  await expect
    .element(screen.getByRole("button", { name: "Open Project Manager" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByLabelText("3 need you")).toBeVisible();
  expect(window.localStorage.getItem(COLLAPSED_KEY)).toBe("true");
});

it("pauses the agent from its actions menu", async () => {
  await using screen = await renderSection([summary(agent())]);
  await userEvent.click(screen.getByRole("button", { name: "Actions for Project Manager" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Pause" }));
  await vi.waitFor(() =>
    expect(state.commands.update).toHaveBeenCalledWith({
      environmentId,
      input: { agentId: "pm", paused: true },
    }),
  );
});

it("navigates straight to a recorded primary chat while sidebar shells are still empty", async () => {
  state.shells = [];
  await using screen = await renderSection([
    summary(agent({ primaryThreadId: ThreadId.make("chat") })),
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Open Project Manager" }));

  expect(screen.router!.state.location.pathname).toBe("/env/chat");
  expect(state.createThread).not.toHaveBeenCalled();
  expect(state.commands.attachThread).not.toHaveBeenCalled();
});

it("stays on the sidebar when attach fails and retries attaching the same thread without creating another", async () => {
  const { Cause } = await import("effect");
  const openEvents: Array<unknown> = [];
  const onOpenHome = (event: Event) => {
    openEvents.push((event as CustomEvent).detail);
  };
  window.addEventListener(OPEN_AGENT_HOME_PANEL_EVENT, onOpenHome);
  await using screen = await renderSection([
    summary(agent({ primaryThreadId: null, threadIds: [] })),
  ]);
  const unlisten = {
    [Symbol.dispose]: () => window.removeEventListener(OPEN_AGENT_HOME_PANEL_EVENT, onOpenHome),
  };
  void unlisten;
  try {
    state.commands.attachThread!.mockImplementationOnce(async () =>
      AsyncResult.failure(Cause.fail(new Error("attach failed"))),
    );

    await userEvent.click(screen.getByRole("button", { name: "Actions for Project Manager" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Open agent home" }));

    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Retry attach" })).toBeVisible();
    expect(screen.router!.state.location.pathname).toBe("/");
    expect(openEvents).toHaveLength(0);
    expect(state.createThread).toHaveBeenCalledTimes(1);
    expect(state.commands.attachThread).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Retry attach" }));
    await vi.waitFor(() => expect(state.commands.attachThread).toHaveBeenCalledTimes(2));
    expect(state.createThread).toHaveBeenCalledTimes(1);
    const firstAttach = state.commands.attachThread!.mock.calls[0]![0] as {
      input: { threadId: string };
    };
    const secondAttach = state.commands.attachThread!.mock.calls[1]![0] as {
      input: { threadId: string };
    };
    expect(secondAttach.input.threadId).toBe(firstAttach.input.threadId);
    expect(screen.router!.state.location.pathname).toBe(`/env/${firstAttach.input.threadId}`);
  } finally {
    window.removeEventListener(OPEN_AGENT_HOME_PANEL_EVENT, onOpenHome);
  }
});

it("renders static pixel-art character sprites, highlights the active agent pill, and aligns collapsed/expanded Must do counts", async () => {
  const workerNeed = shell("worker-approval", "chat", "waiting");
  workerNeed.hasPendingApprovals = true;
  state.shells = [workerNeed];
  const openEvents: Array<unknown> = [];
  const onOpenHome = (event: Event) => {
    openEvents.push((event as CustomEvent).detail);
  };
  window.addEventListener(OPEN_AGENT_HOME_PANEL_EVENT, onOpenHome);
  await using screen = await renderSection([summary(agent(), 2)], {
    activeAgentId: PersistentAgentId.make("pm"),
  });
  try {
    const sprite = screen.container.querySelector('svg[data-sprite="kevin"]');
    expect(sprite).not.toBeNull();
    expect(sprite?.getAttribute("data-activity")).toBe("waiting");
    for (const element of screen.container.querySelectorAll("*")) {
      expect(String(element.className)).not.toMatch(/animate-/);
    }

    const row = screen.getByRole("button", { name: "Open Project Manager" });
    await expect.element(row).toHaveAttribute("data-active", "true");
    expect(row.element().className).toContain("bg-sidebar-row-active");

    const mustDoTrigger = screen.getByRole("button", { name: /Must do/ });
    await expect.element(mustDoTrigger).toHaveAttribute("aria-expanded", "false");
    expect(mustDoTrigger.element().textContent).toContain("3");

    await userEvent.click(mustDoTrigger);
    await expect.element(mustDoTrigger).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("list", { name: "Must do items" });
    await expect
      .element(list.getByRole("button", { name: "Review Project Manager needs you" }))
      .toBeVisible();
    await expect
      .element(
        list.getByRole("button", { name: "Jump to Thread worker-approval (Project Manager)" }),
      )
      .toBeVisible();

    appAtomRegistry.set(agentHomePreferredTabAtom, "work");
    await userEvent.click(list.getByRole("button", { name: "Review Project Manager needs you" }));
    expect(screen.router!.state.location.pathname).toBe("/env/chat");
    expect(appAtomRegistry.get(agentHomePreferredTabAtom)).toBe("needs-you");
    expect(openEvents).toEqual([
      { threadRef: scopeThreadRef(environmentId, ThreadId.make("chat")) },
    ]);

    await userEvent.click(
      list.getByRole("button", { name: "Jump to Thread worker-approval (Project Manager)" }),
    );
    expect(screen.router!.state.location.pathname).toBe("/env/worker-approval");

    // Collapsing the section preserves the exact unified Must do count (3, not 2).
    await userEvent.click(screen.getByRole("button", { name: "Agents", exact: true }));
    await expect.element(screen.getByLabelText("3 need you")).toBeVisible();
  } finally {
    window.removeEventListener(OPEN_AGENT_HOME_PANEL_EVENT, onOpenHome);
  }
});

it("surfaces an agent's own chat pending approval in status, collapsed badge, and Must do", async () => {
  const ownBlocked = shell("chat", null, "waiting");
  ownBlocked.hasPendingApprovals = true;
  state.shells = [ownBlocked];
  await using screen = await renderSection([summary(agent(), 0)]);

  const open = screen.getByRole("button", { name: "Open Project Manager" });
  expect(open.element().textContent).toContain("1 needs you");
  await expect.element(open.getByRole("img", { name: "Needs you" })).toBeInTheDocument();

  const mustDoTrigger = screen.getByRole("button", { name: /Must do/ });
  expect(mustDoTrigger.element().textContent).toContain("1");
  await userEvent.click(mustDoTrigger);
  await expect
    .element(screen.getByRole("button", { name: "Jump to Thread chat (Project Manager)" }))
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Agents", exact: true }));
  await expect.element(screen.getByLabelText("1 need you")).toBeVisible();
});

it("opens Kanbanana from the actions menu only when opening the chat succeeds", async () => {
  const openPanel = vi.spyOn(useRightPanelStore.getState(), "open").mockImplementation(() => {});
  try {
    {
      await using screen = await renderSection([
        summary(agent({ primaryThreadId: ThreadId.make("chat") })),
      ]);
      await userEvent.click(screen.getByRole("button", { name: "Actions for Project Manager" }));
      await userEvent.click(page.getByRole("menuitem", { name: "Open Kanbanana" }));
      expect(screen.router!.state.location.pathname).toBe("/env/chat");
      expect(openPanel).toHaveBeenCalledWith(
        scopeThreadRef(environmentId, ThreadId.make("chat")),
        "kanbanana",
      );
    }

    openPanel.mockClear();
    const { Cause } = await import("effect");
    await using _screen2 = await renderSection([
      summary(agent({ primaryThreadId: null, threadIds: [] })),
    ]);
    state.commands.attachThread!.mockImplementationOnce(async () =>
      AsyncResult.failure(Cause.fail(new Error("attach failed"))),
    );
    await userEvent.click(_screen2.getByRole("button", { name: "Actions for Project Manager" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Open Kanbanana" }));
    await expect.element(_screen2.getByRole("alert")).toBeVisible();
    expect(openPanel).not.toHaveBeenCalled();
  } finally {
    openPanel.mockRestore();
  }
});
