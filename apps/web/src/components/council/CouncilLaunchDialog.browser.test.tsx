import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { render } from "../../../test/render";

const environmentId = EnvironmentId.make("env");
const state = vi.hoisted(() => ({
  providers: [] as ReadonlyArray<unknown>,
  startTurn: null as unknown as ReturnType<typeof vi.fn>,
}));

vi.mock("../../state/environments", () => ({
  useEnvironmentProviders: () => new Map([["env", state.providers]]),
}));
vi.mock("../../state/threads", () => ({ threadEnvironment: { startTurn: {} } }));
vi.mock("../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => state.startTurn,
}));

import { CouncilLaunchDialogHost } from "./CouncilLaunchDialog";
import { closeCouncilLaunchDialog, openCouncilLaunchDialog } from "./councilLaunch";

function model(slug: string, efforts: ReadonlyArray<string>): ServerProviderModel {
  return {
    slug,
    name: slug,
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: efforts.map((id) => ({ id, label: id })),
        },
      ],
    }),
  };
}

function provider(
  instanceId: string,
  driver: string,
  models: ReadonlyArray<ServerProviderModel>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-01T00:00:00.000Z",
    models: [...models],
    slashCommands: [],
    skills: [],
  };
}

const EFFORTS = ["low", "medium", "high"];
const claude = provider("claudeAgent", "claudeAgent", [
  model("claude-fable-5-2", EFFORTS),
  model("claude-opus-5-5", EFFORTS),
]);
const antigravity = provider("antigravity", "codex", [model("gemini-4-neon", EFFORTS)]);

async function renderDialog(workflow?: "factory") {
  window.localStorage.clear();
  state.startTurn = vi.fn(async () => AsyncResult.success(undefined));
  openCouncilLaunchDialog({
    environmentId,
    projectId: ProjectId.make("project"),
    ...(workflow ? { workflow } : {}),
  });
  const screen = await render(
    <AppAtomRegistryProvider>
      <CouncilLaunchDialogHost />
    </AppAtomRegistryProvider>,
  );
  return {
    async [Symbol.asyncDispose]() {
      closeCouncilLaunchDialog();
      await screen[Symbol.asyncDispose]();
    },
  };
}

it("halts with a destructive alert naming every unavailable seat and its reason", async () => {
  state.providers = [claude, provider("codex-lean", "codex", [model("gpt-6.2-astra", ["low"])])];
  await using _screen = await renderDialog();

  await userEvent.fill(page.getByRole("textbox", { name: "Problem" }), "Plan the release");
  const alert = page.getByRole("alert");
  await expect.element(alert).toBeVisible();
  const text = alert.element().textContent ?? "";
  expect(text).toMatch(/Reviewer 2.*antigravity:gemini-4-neon@medium.*provider is not set up here/);
  expect(text).toMatch(/Reviewer 3.*codex-lean:gpt-6\.2-astra@medium.*effort is not offered/);
  expect(text).not.toMatch(/Lead/);
  await expect.element(page.getByRole("button", { name: "Start council" })).toBeDisabled();
  expect(state.startTurn).not.toHaveBeenCalled();
});

it("launches the factory workflow with YOLO on when every seat is available", async () => {
  state.providers = [
    claude,
    antigravity,
    provider("codex-lean", "codex", [model("gpt-6.2-astra", EFFORTS)]),
  ];
  await using _screen = await renderDialog("factory");

  const workflow = page.getByRole("combobox", { name: "Workflow" });
  await expect.element(workflow).toBeVisible();
  expect(workflow.element().textContent).toContain("factory");
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  const yolo = page.getByRole("switch", { name: "YOLO" });
  await expect.element(yolo).toHaveAccessibleDescription(/Skips lineup picker only/);
  (yolo.element() as HTMLElement).focus();
  await userEvent.keyboard(" ");
  await expect.element(yolo).toBeChecked();
  await userEvent.fill(page.getByRole("textbox", { name: "Problem" }), "Ship the factory");
  await expect.element(page.getByRole("button", { name: "Start council" })).toBeEnabled();
  await userEvent.keyboard("{Control>}{Enter}{/Control}");

  await vi.waitFor(() => expect(state.startTurn).toHaveBeenCalledTimes(1));
  const [request] = state.startTurn.mock.calls[0] as [
    { readonly input: { readonly message: { readonly text: string } } },
  ];
  expect(request.input.message.text).toBe(
    "$wayfinder-council workflow=factory yolo=true reviewers=claudeAgent:claude-opus-5-5@medium,antigravity:gemini-4-neon@medium,codex-lean:gpt-6.2-astra@medium\n\nShip the factory",
  );
});

it.each(
  [1440, 375, 320].flatMap((width) => [
    { width, halted: true, label: "halted" },
    { width, halted: false, label: "ready" },
  ]),
)("keeps every control inside the dialog at $width px, $label", async ({ width, halted }) => {
  await page.viewport(width, 900);
  try {
    state.providers = halted
      ? [claude, provider("codex-lean", "codex", [model("gpt-6.2-astra", ["low"])])]
      : [claude, antigravity, provider("codex-lean", "codex", [model("gpt-6.2-astra", EFFORTS)])];
    await using _screen = await renderDialog();
    await userEvent.fill(page.getByRole("textbox", { name: "Problem" }), "Plan the release");
    if (halted) await expect.element(page.getByRole("alert")).toBeVisible();
    else await expect.element(page.getByRole("alert")).not.toBeInTheDocument();

    const dialog = page.getByRole("dialog").element() as HTMLElement;
    const box = dialog.getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(width + 1);
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const controls = [
      ...dialog.querySelectorAll<HTMLElement>(
        'button, select, input, textarea, [role="combobox"], [role="switch"]',
      ),
    ].filter((control) => control.getClientRects().length > 0);
    expect(controls.length).toBeGreaterThan(8);
    const outside = controls.flatMap((control) => {
      const rect = control.getBoundingClientRect();
      const name = control.getAttribute("aria-label") ?? control.textContent ?? "";
      return rect.right > box.right + 1 || rect.left < box.left - 1
        ? [{ name, left: rect.left, right: rect.right }]
        : [];
    });
    expect(outside, `controls outside a ${box.left}-${box.right} dialog`).toEqual([]);
  } finally {
    await page.viewport(1280, 800);
  }
});
