import {
  EnvironmentId,
  type FactoryKanbananaBoard,
  type OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  shells: [] as ReadonlyArray<unknown>,
  boardAtom: null as unknown,
}));

vi.mock("../../state/entities", () => ({ useThreadRelationshipShells: () => state.shells }));
vi.mock("../../state/environments", () => ({ useEnvironmentProviders: () => new Map() }));
vi.mock("../../state/factory", () => ({ factoryKanbananaBoard: () => state.boardAtom }));

import { CouncilStrip } from "./CouncilStrip";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("lead") };

const shell = (id: string, title: string, status: string) =>
  ({
    id,
    title,
    status,
    providerInstanceId: "codex-lean",
    modelSelection: { instanceId: "codex-lean", model: "gpt-6.2-astra" },
  }) as unknown as OrchestrationV2ThreadShell;

const board = (overrides: Partial<FactoryKanbananaBoard> = {}): FactoryKanbananaBoard => ({
  reachable: true,
  teamName: "KAN",
  counts: { backlog: 4, blocked: 1, active: 2, review: 3, done: 12 },
  issues: [],
  ...overrides,
});

function setup(boardResult: AsyncResult.AsyncResult<FactoryKanbananaBoard, Error>) {
  state.shells = [
    shell("lead", "Council: factory run", "running"),
    shell("seat", "Council · critic · S-1", "completed"),
    shell("build", "Build · KAN-7 · ticket-pm · S-1", "running"),
    shell("integrate", "Integrate · demo · S-1", "failed"),
    shell("other", "Unrelated thread", "running"),
  ];
  state.boardAtom = Atom.make(boardResult);
}

it("shows council, build and integrate chips with static status dots and board counts", async () => {
  setup(AsyncResult.success(board()));
  await using screen = await render(<CouncilStrip threadRef={threadRef} />);

  const build = screen.getByRole("button", { name: /^Build · KAN-7 · ticket-pm/ });
  await expect.element(build).toBeVisible();
  expect(build.element().textContent).toMatch(/Build.*KAN-7.*ticket-pm/);
  expect(screen.getByRole("button", { name: /^Integrate · demo/ }).element().textContent).toMatch(
    /Integrate.*demo/,
  );
  await expect.element(screen.getByRole("button", { name: /^Council · critic/ })).toBeVisible();
  await expect.element(screen.getByText("Unrelated thread")).not.toBeInTheDocument();

  const dots = screen.container.querySelectorAll("[data-tone]");
  expect([...dots].map((dot) => dot.getAttribute("data-tone"))).toEqual([
    "done",
    "active",
    "failed",
  ]);
  for (const dot of dots) expect(dot.className).not.toContain("animate-");

  const counts = screen.getByRole("group", { name: "Kanbanana tickets by status" });
  await expect.element(counts).toBeVisible();
  const buckets = [...counts.element().querySelectorAll("[data-bucket]")].map((bucket) =>
    bucket.textContent?.replace(/[^\w]/g, ""),
  );
  expect(buckets).toEqual(["Backlog4", "Blocked1", "Active2", "Review3", "Done12"]);
  expect(counts.element().querySelector(".tabular-nums")).not.toBeNull();
});

it("asks the right panel to open Kanbanana for this thread", async () => {
  setup(AsyncResult.success(board()));
  const opened = vi.fn();
  const listener = (event: Event) => opened((event as CustomEvent).detail);
  window.addEventListener("t3:open-kanbanana-panel", listener);
  try {
    await using screen = await render(<CouncilStrip threadRef={threadRef} />);
    await screen.getByRole("button", { name: "Open Kanbanana panel" }).click();
    expect(opened).toHaveBeenCalledWith({ threadRef });
  } finally {
    window.removeEventListener("t3:open-kanbanana-panel", listener);
  }
});

it("goes quiet when Kanbanana is unreachable", async () => {
  setup(AsyncResult.success(board({ reachable: false, error: "connect ECONNREFUSED" })));
  await using screen = await render(<CouncilStrip threadRef={threadRef} />);
  await expect.element(screen.getByLabelText("Kanbanana is offline")).toBeVisible();
  expect(screen.getByLabelText("Kanbanana is offline").element().getAttribute("role")).toBe(
    "status",
  );
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("group", { name: "Kanbanana tickets by status" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByText(/ECONNREFUSED/)).not.toBeInTheDocument();
});

it("goes quiet when the board request fails", async () => {
  setup(AsyncResult.failure(Cause.fail(new Error("socket closed"))));
  await using screen = await render(<CouncilStrip threadRef={threadRef} />);
  await expect.element(screen.getByLabelText("Kanbanana is offline")).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Build · KAN-7/ })).toBeVisible();
});

it("leaves the board out for a plain council", async () => {
  setup(AsyncResult.success(board()));
  state.shells = [shell("seat", "Council · critic · S-1", "completed")];
  await using screen = await render(<CouncilStrip threadRef={threadRef} />);
  await expect.element(screen.getByRole("button", { name: /^Council · critic/ })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Open Kanbanana panel" }))
    .not.toBeInTheDocument();
});

it("shows a visible focus ring when a chip is reached by keyboard", async () => {
  setup(AsyncResult.success(board()));
  await using screen = await render(<CouncilStrip threadRef={threadRef} />);
  await expect.element(screen.getByRole("button", { name: /^Council · critic/ })).toBeVisible();

  await userEvent.tab();
  const focused = document.activeElement as HTMLElement;
  expect(focused.getAttribute("aria-label")).toMatch(/^Council · critic/);
  const style = getComputedStyle(focused);
  expect(style.outlineStyle).not.toBe("none");
  expect(style.outlineStyle).toBe("solid");
  expect(style.outlineWidth).toBe("2px");
});

it("marks the loading chip as a busy status", async () => {
  setup(AsyncResult.initial(true));
  await using screen = await render(<CouncilStrip threadRef={threadRef} />);
  const loading = screen.getByRole("status");
  await expect.element(loading).toBeVisible();
  expect(loading.element().getAttribute("aria-busy")).toBe("true");
});

it("keeps long seat and model names inside a narrow strip", async () => {
  setup(AsyncResult.success(board()));
  state.shells = [
    shell(
      "seat",
      "Council · an-unusually-long-reviewer-role-name-that-goes-on-and-on · S-1",
      "running",
    ),
    shell("build", "Build · KAN-7 · ticket-pm-with-an-equally-long-seat-name · S-1", "running"),
  ];
  const container = document.createElement("div");
  container.style.width = "320px";
  await using screen = await render(<CouncilStrip threadRef={threadRef} />, { container });
  await expect.element(screen.getByRole("button", { name: /^Build · KAN-7/ })).toBeVisible();

  const strip = container.firstElementChild as HTMLElement;
  expect(strip.scrollWidth).toBeLessThanOrEqual(container.clientWidth);
  for (const chip of strip.querySelectorAll("button, [role=group]")) {
    expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(
      container.getBoundingClientRect().right + 0.5,
    );
  }
});

it("drops chip transitions to zero duration under reduced motion", async () => {
  setup(AsyncResult.success(board()));
  const session = cdp();
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    await using screen = await render(<CouncilStrip threadRef={threadRef} />);
    const chip = screen.getByRole("button", { name: /^Council · critic/ });
    await expect.element(chip).toBeVisible();
    const style = getComputedStyle(chip.element());
    expect(style.transitionDuration).toBe("0s");
    expect(style.transform).toBe("none");
  } finally {
    await session.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

/** Paints any CSS colour on a canvas, so oklch and color-mix resolve to sRGB bytes. */
function rgba(color: string): [number, number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, a! / 255];
}

function over(top: ReturnType<typeof rgba>, bottom: ReturnType<typeof rgba>) {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i]! * a + bottom[i]! * (1 - a)).concat(1) as ReturnType<
    typeof rgba
  >;
}

/** The colour actually behind an element: its own and its ancestors' backgrounds, composited. */
function effectiveBackground(element: Element): ReturnType<typeof rgba> {
  const layers: Array<ReturnType<typeof rgba>> = [];
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const layer = rgba(getComputedStyle(node).backgroundColor);
    if (layer[3] > 0) layers.push(layer);
    if (layer[3] >= 1) break;
  }
  return layers.reduceRight(
    (below, layer) => over(layer, below),
    rgba(getComputedStyle(document.documentElement).backgroundColor || "white"),
  );
}

function luminance([r, g, b]: ReturnType<typeof rgba>) {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(element: Element) {
  const background = effectiveBackground(element);
  const text = over(rgba(getComputedStyle(element).color), background);
  const [light, dark] = [luminance(text), luminance(background)].toSorted((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

it.each(["light", "dark"] as const)(
  "keeps every bucket label and count at 4.5:1 or better in %s mode",
  async (theme) => {
    setup(AsyncResult.success(board()));
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      await using screen = await render(<CouncilStrip threadRef={threadRef} />);
      const counts = screen.getByRole("group", { name: "Kanbanana tickets by status" });
      await expect.element(counts).toBeVisible();
      const texts = [
        ...counts.element().querySelectorAll("[data-bucket] > span:not([aria-hidden])"),
      ];
      expect(texts).toHaveLength(10);
      const ratios = texts.map((text) => ({ text: text.textContent, ratio: contrast(text) }));
      for (const { text, ratio } of ratios) {
        expect(ratio, `${theme} "${text}" contrast`).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      document.documentElement.classList.remove("dark");
    }
  },
);
