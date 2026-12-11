import {
  EnvironmentId,
  PERSISTENT_AGENT_TEMPLATES,
  type PersistentAgentDetail,
  PersistentAgentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { render } from "../../../test/render";

const environmentId = EnvironmentId.make("env");
const agentId = PersistentAgentId.make("agent-1");
const state = vi.hoisted(() => ({
  providers: [] as ReadonlyArray<unknown>,
  projects: [] as ReadonlyArray<unknown>,
  detailAtom: null as unknown,
  created: null as unknown,
  commands: {} as Record<string, ReturnType<typeof vi.fn>>,
  orchestration: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("../../state/environments", () => ({
  useEnvironmentProviders: () => new Map([["env", state.providers]]),
}));
vi.mock("../../state/entities", () => ({ useProjects: () => state.projects }));
vi.mock("../../state/threads", () => ({
  threadEnvironment: {
    create: { label: "createThread" },
    startTurn: { label: "startTurn" },
  },
}));
vi.mock("../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: (command: { readonly label: string }) =>
    state.orchestration[command.label],
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly label: string }) => state.commands[command.label],
}));
vi.mock(import("../../state/agents"), async (original) => ({
  ...(await original()),
  agentsGetAtom: (() => state.detailAtom) as never,
  agentCommands: Object.fromEntries(
    ["create", "update", "delete", "attachThread", "writeSoul"].map((label) => [label, { label }]),
  ) as never,
}));

import { agentDialogStateAtom, openCreateAgentDialog, openEditAgentDialog } from "~/state/agents";
import { AgentEditorDialogHost } from "./AgentEditorDialog";

const EFFORTS = ["low", "medium", "high"];
const claude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-01T00:00:00.000Z",
  models: [
    {
      slug: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "effort",
            label: "Effort",
            type: "select",
            options: EFFORTS.map((id) => ({ id, label: id, isDefault: id === "medium" })),
          },
        ],
      }),
    },
  ],
  slashCommands: [],
  skills: [],
};

function project(id: string, environment = "env") {
  return { id: ProjectId.make(id), environmentId: EnvironmentId.make(environment), title: id };
}

function detail(): PersistentAgentDetail {
  return {
    agent: {
      id: agentId,
      slug: "release",
      name: "Release Bot",
      role: "Ships releases",
      avatar: { emoji: "🚢", accent: "emerald" },
      projectIds: [ProjectId.make("web")],
      primaryProjectId: ProjectId.make("web"),
      defaultModelSelection: null,
      runtimeMode: "full-access",
      isolateWorkersInWorktrees: true,
      paused: false,
      primaryThreadId: null,
      threadIds: [],
      order: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    soul: "I ship.",
    memory: "",
    topics: [],
    items: [],
    recentMemoryHistory: [],
  };
}

async function renderHost() {
  state.providers = [claude];
  state.projects = [project("web"), project("api"), project("elsewhere", "other-env")];
  state.orchestration = {
    createThread: vi.fn(async () => AsyncResult.success(undefined)),
    startTurn: vi.fn(async () => AsyncResult.success(undefined)),
  };
  state.created = detail();
  state.commands = {
    create: vi.fn(async () => AsyncResult.success(state.created)),
    update: vi.fn(async () => AsyncResult.success(detail().agent)),
    delete: vi.fn(async () => AsyncResult.success(undefined)),
    attachThread: vi.fn(async () => AsyncResult.success(detail().agent)),
    writeSoul: vi.fn(async () => AsyncResult.success(detail())),
  };
  const screen = await render(
    <AppAtomRegistryProvider>
      <AgentEditorDialogHost />
    </AppAtomRegistryProvider>,
  );
  const disposeScreen = screen[Symbol.asyncDispose].bind(screen);
  return Object.assign(screen, {
    // The dialog state is app-global, so it closes with the screen that opened it.
    [Symbol.asyncDispose]: async () => {
      await disposeScreen();
      appAtomRegistry.set(agentDialogStateAtom, null);
    },
  });
}

it("fills the form from a template and keeps a name the user typed", async () => {
  openCreateAgentDialog({ environmentId, initialProjectId: null });
  await using _screen = await renderHost();
  const name = page.getByRole("textbox", { name: "Name" });
  const soul = page.getByRole("textbox", { name: "SOUL.md" });
  await expect.element(name).toHaveValue("Project Manager");

  const shepherd = PERSISTENT_AGENT_TEMPLATES.find((t) => t.id === "release-shepherd")!;
  await userEvent.click(page.getByRole("button", { name: shepherd.label }));
  await expect.element(name).toHaveValue(shepherd.defaultName);
  await expect.element(soul).toHaveValue(shepherd.starterSoul);
  await expect
    .element(page.getByRole("button", { name: "Spartan" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect
    .element(page.getByRole("textbox", { name: "Role" }))
    .toHaveValue(shepherd.defaultRole);

  await userEvent.fill(name, "Ops Captain");
  const triage = PERSISTENT_AGENT_TEMPLATES.find((t) => t.id === "bug-triage")!;
  await userEvent.click(page.getByRole("button", { name: triage.label }));
  await expect.element(name).toHaveValue("Ops Captain");
  await expect.element(soul).toHaveValue(triage.starterSoul);
});

it("creates the agent, attaches its first chat and starts it in the primary project", async () => {
  openCreateAgentDialog({ environmentId, initialProjectId: ProjectId.make("web") });
  await using _screen = await renderHost();

  await expect.element(page.getByRole("checkbox", { name: "web" })).toBeChecked();
  await expect.element(page.getByRole("checkbox", { name: "elsewhere" })).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("switch", { name: "Isolate workers in git worktrees" }))
    .toBeChecked();
  await userEvent.fill(page.getByRole("textbox", { name: "First instruction" }), "Plan the week");
  await userEvent.click(page.getByRole("button", { name: "Create agent" }));

  await vi.waitFor(() => expect(state.orchestration.startTurn).toHaveBeenCalledTimes(1));
  expect(state.commands.create).toHaveBeenCalledWith({
    environmentId,
    input: expect.objectContaining({
      name: "Project Manager",
      templateId: "project-manager",
      projectIds: [ProjectId.make("web")],
      primaryProjectId: ProjectId.make("web"),
      defaultModelSelection: null,
      isolateWorkersInWorktrees: true,
    }),
  });
  const [createdThread] = state.orchestration.createThread!.mock.calls[0] as [
    {
      readonly input: {
        readonly threadId: ThreadId;
        readonly projectId: string;
        readonly title: string;
      };
    },
  ];
  expect(createdThread.input.projectId).toBe("web");
  expect(createdThread.input.title).toBe("Release Bot");

  const [attach] = state.commands.attachThread!.mock.calls[0] as [
    { readonly input: { readonly threadId: ThreadId; readonly setPrimary: boolean } },
  ];
  expect(attach.input.threadId).toBe(createdThread.input.threadId);
  expect(attach.input.setPrimary).toBe(true);
  expect(state.orchestration.createThread!.mock.invocationCallOrder[0]!).toBeLessThan(
    state.commands.attachThread!.mock.invocationCallOrder[0]!,
  );
  expect(state.commands.attachThread!.mock.invocationCallOrder[0]!).toBeLessThan(
    state.orchestration.startTurn!.mock.invocationCallOrder[0]!,
  );

  const [turn] = state.orchestration.startTurn!.mock.calls[0] as [
    {
      readonly input: {
        readonly threadId: ThreadId;
        readonly message: { readonly text: string };
        readonly modelSelection: unknown;
        readonly bootstrap?: unknown;
      };
    },
  ];
  expect(turn.input.threadId).toBe(attach.input.threadId);
  expect(turn.input.message.text).toBe("Plan the week");
  expect(turn.input.modelSelection).toEqual({
    instanceId: "claudeAgent",
    model: "claude-opus-5-5",
    options: [{ id: "effort", value: "medium" }],
  });
  expect(turn.input.bootstrap).toBeUndefined();
  await vi.waitFor(() => expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull());
});

it("only creates the agent when it has no project to chat in", async () => {
  openCreateAgentDialog({ environmentId });
  await using _screen = await renderHost();
  const unbound = detail();
  state.created = {
    ...unbound,
    agent: { ...unbound.agent, projectIds: [], primaryProjectId: null },
  };
  await userEvent.click(page.getByRole("button", { name: "Create agent" }));

  await vi.waitFor(() => expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull());
  expect(state.commands.create).toHaveBeenCalledTimes(1);
  expect(state.orchestration.createThread).not.toHaveBeenCalled();
  expect(state.commands.attachThread).not.toHaveBeenCalled();
  expect(state.orchestration.startTurn).not.toHaveBeenCalled();
});

it("edits a loaded agent, saving SOUL.md only when it changed", async () => {
  state.detailAtom = Atom.make(AsyncResult.success(detail()));
  openEditAgentDialog({ environmentId, agentId });
  await using _screen = await renderHost();

  const name = page.getByRole("textbox", { name: "Name" });
  await expect.element(name).toHaveValue("Release Bot");
  await expect.element(page.getByRole("textbox", { name: "SOUL.md" })).toHaveValue("I ship.");
  await userEvent.fill(name, "Release Captain");
  await userEvent.click(page.getByRole("switch", { name: "Paused" }));
  await userEvent.fill(page.getByRole("textbox", { name: "SOUL.md" }), "I ship carefully.");
  await userEvent.click(page.getByRole("button", { name: "Save" }));

  await vi.waitFor(() => expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull());
  expect(state.commands.update).toHaveBeenCalledWith({
    environmentId,
    input: expect.objectContaining({ agentId, name: "Release Captain", paused: true }),
  });
  expect(state.commands.writeSoul).toHaveBeenCalledWith({
    environmentId,
    input: { agentId, soul: "I ship carefully." },
  });
});

it("deletes the agent only after confirming", async () => {
  state.detailAtom = Atom.make(AsyncResult.success(detail()));
  openEditAgentDialog({ environmentId, agentId });
  await using _screen = await renderHost();

  await userEvent.click(page.getByRole("button", { name: "Delete agent" }));
  const confirm = page.getByRole("alertdialog");
  await expect.element(confirm).toBeVisible();
  expect(state.commands.delete).not.toHaveBeenCalled();
  await userEvent.click(confirm.getByRole("button", { name: "Delete agent" }));

  await vi.waitFor(() =>
    expect(state.commands.delete).toHaveBeenCalledWith({ environmentId, input: { agentId } }),
  );
  await vi.waitFor(() => expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull());
});

it("does not attach when thread creation fails and retries only remaining steps", async () => {
  const { Cause } = await import("effect");
  openCreateAgentDialog({ environmentId, initialProjectId: ProjectId.make("web") });
  await using _screen = await renderHost();
  state.orchestration.createThread!.mockImplementationOnce(async () =>
    AsyncResult.failure(Cause.fail(new Error("thread create failed"))),
  );

  await userEvent.click(page.getByRole("button", { name: "Create agent" }));
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(state.commands.create).toHaveBeenCalledTimes(1);
  expect(state.orchestration.createThread).toHaveBeenCalledTimes(1);
  expect(state.commands.attachThread).not.toHaveBeenCalled();
  expect(state.orchestration.startTurn).not.toHaveBeenCalled();

  await userEvent.click(page.getByRole("button", { name: "Retry" }));
  await vi.waitFor(() => expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull());
  expect(state.commands.create).toHaveBeenCalledTimes(1);
  expect(state.orchestration.createThread).toHaveBeenCalledTimes(2);
  expect(state.commands.attachThread).toHaveBeenCalledTimes(1);
  expect(state.orchestration.startTurn).toHaveBeenCalledTimes(1);
});

it("retries attachment using the same created thread when attach fails", async () => {
  const { Cause } = await import("effect");
  openCreateAgentDialog({ environmentId, initialProjectId: ProjectId.make("web") });
  await using _screen = await renderHost();
  state.commands.attachThread!.mockImplementationOnce(async () =>
    AsyncResult.failure(Cause.fail(new Error("attach failed"))),
  );

  await userEvent.click(page.getByRole("button", { name: "Create agent" }));
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(state.commands.create).toHaveBeenCalledTimes(1);
  expect(state.orchestration.createThread).toHaveBeenCalledTimes(1);
  expect(state.commands.attachThread).toHaveBeenCalledTimes(1);
  expect(state.orchestration.startTurn).not.toHaveBeenCalled();

  await userEvent.click(page.getByRole("button", { name: "Retry" }));
  await vi.waitFor(() => expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull());
  expect(state.commands.create).toHaveBeenCalledTimes(1);
  expect(state.orchestration.createThread).toHaveBeenCalledTimes(1);
  expect(state.commands.attachThread).toHaveBeenCalledTimes(2);
  const firstAttach = state.commands.attachThread!.mock.calls[0]![0] as {
    input: { threadId: string };
  };
  const secondAttach = state.commands.attachThread!.mock.calls[1]![0] as {
    input: { threadId: string };
  };
  expect(secondAttach.input.threadId).toBe(firstAttach.input.threadId);
  expect(state.orchestration.startTurn).toHaveBeenCalledTimes(1);
});

it("retries only the initial turn when startTurn fails", async () => {
  const { Cause } = await import("effect");
  openCreateAgentDialog({ environmentId, initialProjectId: ProjectId.make("web") });
  await using _screen = await renderHost();
  state.orchestration.startTurn!.mockImplementationOnce(async () =>
    AsyncResult.failure(Cause.fail(new Error("turn failed"))),
  );

  await userEvent.click(page.getByRole("button", { name: "Create agent" }));
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(state.commands.create).toHaveBeenCalledTimes(1);
  expect(state.orchestration.createThread).toHaveBeenCalledTimes(1);
  expect(state.commands.attachThread).toHaveBeenCalledTimes(1);
  expect(state.orchestration.startTurn).toHaveBeenCalledTimes(1);

  await userEvent.click(page.getByRole("button", { name: "Retry" }));
  await vi.waitFor(() => expect(appAtomRegistry.get(agentDialogStateAtom)).toBeNull());
  expect(state.commands.create).toHaveBeenCalledTimes(1);
  expect(state.orchestration.createThread).toHaveBeenCalledTimes(1);
  expect(state.commands.attachThread).toHaveBeenCalledTimes(1);
  expect(state.orchestration.startTurn).toHaveBeenCalledTimes(2);
  const firstTurn = state.orchestration.startTurn!.mock.calls[0]![0] as {
    input: { threadId: string };
  };
  const secondTurn = state.orchestration.startTurn!.mock.calls[1]![0] as {
    input: { threadId: string };
  };
  expect(secondTurn.input.threadId).toBe(firstTurn.input.threadId);
});

it("picks a pixel-art character sprite on create and edit", async () => {
  {
    openCreateAgentDialog({ environmentId });
    await using _createScreen = await renderHost();
    const unbound = detail();
    state.created = {
      ...unbound,
      agent: { ...unbound.agent, projectIds: [], primaryProjectId: null },
    };
    await userEvent.click(page.getByRole("button", { name: "Owl" }));
    await expect
      .element(page.getByRole("button", { name: "Owl" }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.click(page.getByRole("button", { name: "Create agent" }));

    await vi.waitFor(() => expect(state.commands.create).toHaveBeenCalledTimes(1));
    expect(state.commands.create).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({
        avatar: { emoji: "🦉", accent: "blue", sprite: "owl" },
      }),
    });
  }

  state.detailAtom = Atom.make(AsyncResult.success(detail()));
  openEditAgentDialog({ environmentId, agentId });
  await using _editScreen = await renderHost();
  await expect
    .element(page.getByRole("button", { name: "Spartan" }))
    .toHaveAttribute("aria-pressed", "true");
  await userEvent.click(page.getByRole("button", { name: "Terminal" }));
  await userEvent.click(page.getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(state.commands.update).toHaveBeenCalledTimes(1));
  expect(state.commands.update).toHaveBeenCalledWith({
    environmentId,
    input: expect.objectContaining({
      agentId,
      avatar: { emoji: "🛠️", accent: "emerald", sprite: "terminal" },
    }),
  });
});
