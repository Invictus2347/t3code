import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type PersistentAgentSummary,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { useRightPanelStore } from "~/rightPanelStore";
import { councilLaunchTargetAtom } from "../council/councilLaunch";
import { factoryHandoffTargetAtom } from "../factory/factoryHandoff";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  listAtom: null as unknown,
  shells: [] as ReadonlyArray<unknown>,
  requestOpen: (..._args: ReadonlyArray<unknown>) => {},
  openEdit: (..._args: ReadonlyArray<unknown>) => {},
  createThread: vi.fn(
    async (_input: unknown) => ({ _tag: "Success", value: undefined }) as unknown,
  ),
  attachThread: vi.fn(
    async (_input: unknown) => ({ _tag: "Success", value: undefined }) as unknown,
  ),
}));

vi.mock("~/state/agents", () => ({
  agentsListAtom: () => state.listAtom,
  agentCommands: { attachThread: { label: "attachThread" } },
  openEditAgentDialog: (...args: ReadonlyArray<unknown>) => state.openEdit(...args),
  requestOpenAgentHomePanel: (...args: ReadonlyArray<unknown>) => state.requestOpen(...args),
}));
vi.mock("~/state/entities", () => ({
  useThreadRelationshipShells: () => state.shells,
  useThreadShell: () => null,
}));
vi.mock("~/state/environments", () => ({ useEnvironmentProviders: () => new Map() }));
vi.mock("~/state/threads", () => ({ threadEnvironment: { create: { label: "createThread" } } }));
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => state.createThread,
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => state.attachThread,
}));

import { AgentManagerStrip } from "./AgentManagerStrip";

const env = EnvironmentId.make("env");
const threadRef = { environmentId: env, threadId: ThreadId.make("pm-chat") };

function summary(overrides: Partial<PersistentAgentSummary["agent"]> = {}, needsYou = 2) {
  return {
    agent: {
      id: "agent-1",
      slug: "pm",
      name: "Project Manager",
      role: "",
      avatar: { emoji: "🧭", accent: "blue" },
      projectIds: ["p1", "p2"],
      primaryProjectId: "p1",
      defaultModelSelection: null,
      runtimeMode: "full-access",
      isolateWorkersInWorktrees: true,
      paused: false,
      primaryThreadId: "pm-chat",
      threadIds: ["pm-chat"],
      order: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      ...overrides,
    },
    needsYouCount: needsYou,
    workingItemCount: 1,
    openItemCount: 3,
    memoryLineCount: 4,
    topicCount: 1,
    soulPreview: null,
  } as unknown as PersistentAgentSummary;
}

const worker = (id: string, status: string, branch: string | null) =>
  ({
    id,
    title: `Worker ${id}`,
    status,
    branch,
    deletedAt: null,
    lineage: { parentThreadId: "pm-chat" },
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-6.2-astra" },
  }) as unknown as OrchestrationV2ThreadShell;

function setup(agents: ReadonlyArray<PersistentAgentSummary>) {
  state.listAtom = Atom.make(AsyncResult.success({ agents }));
  state.shells = [
    { ...worker("pm-chat", "running", null), lineage: { parentThreadId: null } },
    worker("w-1", "running", "feat/login"),
    worker("w-2", "failed", null),
    worker("w-3", "completed", null),
  ];
  state.requestOpen = vi.fn();
  state.openEdit = vi.fn();
  state.createThread = vi.fn(async (_input: unknown) => AsyncResult.success(undefined));
  state.attachThread = vi.fn(async (_input: unknown) => AsyncResult.success(undefined));
}

async function renderStrip(
  agents: ReadonlyArray<PersistentAgentSummary>,
  options: { readonly container?: HTMLElement } = {},
) {
  setup(agents);
  const screen = await render(
    <AppAtomRegistryProvider>
      <AgentManagerStrip threadRef={threadRef} />
    </AppAtomRegistryProvider>,
    options,
  );
  const disposeScreen = screen[Symbol.asyncDispose].bind(screen);
  return Object.assign(screen, {
    [Symbol.asyncDispose]: async () => {
      await disposeScreen();
      appAtomRegistry.set(factoryHandoffTargetAtom, null);
      appAtomRegistry.set(councilLaunchTargetAtom, null);
    },
  });
}

it("renders nothing for a thread that no agent owns", async () => {
  setup([summary({ primaryThreadId: null, threadIds: [ThreadId.make("other")] })]);
  await using screen = await render(<AgentManagerStrip threadRef={threadRef} />);
  expect(screen.container.textContent).toBe("");
});

it("renders nothing while the agent list loads", async () => {
  setup([]);
  state.listAtom = Atom.make(AsyncResult.initial(true));
  await using screen = await render(<AgentManagerStrip threadRef={threadRef} />);
  expect(screen.container.textContent).toBe("");
});

it("shows the agent, its projects, worker chips with static status dots and actions", async () => {
  setup([summary({ paused: true })]);
  await using screen = await render(<AgentManagerStrip threadRef={threadRef} />);
  const strip = screen.getByRole("group", { name: "Agent Project Manager" });
  await expect.element(strip).toBeVisible();
  expect(strip.element().textContent).toContain("2 projects");
  await expect.element(screen.getByText("Paused")).toBeVisible();

  const dots = [...screen.container.querySelectorAll("[data-tone]")];
  expect(dots.map((dot) => dot.getAttribute("data-tone"))).toEqual(["active", "failed", "done"]);
  for (const element of screen.container.querySelectorAll("*")) {
    expect(String(element.className)).not.toMatch(/animate-/);
  }
  await expect.element(screen.getByText("feat/login")).toBeVisible();
  expect(screen.container.querySelector('[data-worker="pm-chat"]')).toBeNull();

  await screen.getByRole("button", { name: "2 needs you" }).click();
  expect(state.requestOpen).toHaveBeenCalledWith(threadRef, "needs-you");
  await screen.getByRole("button", { name: "Agent Home" }).click();
  expect(state.requestOpen).toHaveBeenLastCalledWith(threadRef, "work");
  await screen.getByRole("button", { name: "Edit" }).click();
  expect(state.openEdit).toHaveBeenCalledWith({ environmentId: env, agentId: "agent-1" });
});

it("hides the needs-you button when nothing waits on the user", async () => {
  setup([summary({}, 0)]);
  await using screen = await render(<AgentManagerStrip threadRef={threadRef} />);
  await expect.element(screen.getByRole("button", { name: "Agent Home" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /needs you/ })).not.toBeInTheDocument();
});

it("opens a worker thread from its chip", async () => {
  setup([summary()]);
  await using screen = await render(<AgentManagerStrip threadRef={threadRef} />);
  await screen.getByRole("button", { name: "Worker w-1, working" }).click();
  expect(screen.router!.state.location.pathname).toBe("/env/w-1");
});

it("keeps tracks separated without overlap across narrow (320px), split (440px), and wide (600px) strips", async () => {
  const intersects = (a: DOMRect, b: DOMRect) =>
    !(
      a.right <= b.left + 1 ||
      b.right <= a.left + 1 ||
      a.bottom <= b.top + 1 ||
      b.bottom <= a.top + 1
    );

  for (const width of [320, 440, 600]) {
    setup([summary({ name: "A".repeat(120), paused: true })]);
    const container = document.createElement("div");
    container.style.width = `${width}px`;
    await using screen = await render(<AgentManagerStrip threadRef={threadRef} />, { container });
    const home = screen.getByRole("button", { name: "Agent Home" });
    await expect.element(home).toBeVisible();
    const strip = container.firstElementChild as HTMLElement;
    expect(strip.scrollWidth, `width=${width}`).toBeLessThanOrEqual(container.clientWidth);

    const needsRect = screen
      .getByRole("button", { name: "2 needs you" })
      .element()
      .getBoundingClientRect();
    const homeRect = home.element().getBoundingClientRect();
    const kanbananaRect = screen
      .getByRole("button", { name: "Kanbanana" })
      .element()
      .getBoundingClientRect();
    expect(intersects(needsRect, homeRect), `needs vs home at ${width}px`).toBe(false);
    expect(intersects(homeRect, kanbananaRect), `home vs kanbanana at ${width}px`).toBe(false);
    expect(intersects(needsRect, kanbananaRect), `needs vs kanbanana at ${width}px`).toBe(false);
  }
});

it("stays on the current chat when attaching a new chat fails and retries attachment without creating a second thread", async () => {
  const { Cause } = await import("effect");
  setup([
    summary({
      defaultModelSelection: { instanceId: "codex", model: "gpt-6.2-astra" } as never,
    }),
  ]);
  state.attachThread.mockImplementationOnce(async () =>
    AsyncResult.failure(Cause.fail(new Error("attach failed"))),
  );

  await using screen = await render(<AgentManagerStrip threadRef={threadRef} />);
  await screen.getByRole("button", { name: "New chat" }).click();

  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Retry attach" })).toBeVisible();
  expect(screen.router!.state.location.pathname).toBe("/");
  expect(state.createThread).toHaveBeenCalledTimes(1);
  expect(state.attachThread).toHaveBeenCalledTimes(1);

  await screen.getByRole("button", { name: "Retry attach" }).click();
  await vi.waitFor(() => expect(state.attachThread).toHaveBeenCalledTimes(2));
  expect(state.createThread).toHaveBeenCalledTimes(1);
  const firstAttach = state.attachThread.mock.calls[0]![0] as { input: { threadId: string } };
  const secondAttach = state.attachThread.mock.calls[1]![0] as { input: { threadId: string } };
  expect(secondAttach.input.threadId).toBe(firstAttach.input.threadId);
  expect(screen.router!.state.location.pathname).toBe(`/env/${firstAttach.input.threadId}`);
});

it("renders Kevin sprite without duplicate Agent Home buttons and opens Kanbanana, Factory, and Council", async () => {
  await using screen = await renderStrip([summary()]);
  const openPanel = vi.spyOn(useRightPanelStore.getState(), "open").mockImplementation(() => {});
  try {
    expect(screen.container.querySelectorAll('button[aria-label="Agent Home"]')).toHaveLength(1);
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
  } finally {
    openPanel.mockRestore();
  }
});
