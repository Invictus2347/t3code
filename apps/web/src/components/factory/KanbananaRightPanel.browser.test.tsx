import { useAtomRefresh } from "@effect/atom-react";
import { EnvironmentId, type FactoryKanbananaBoard, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { contrast, expectContained, withReducedMotion, withTheme } from "./factoryBrowserChecks";
import { testBoard } from "./factoryTestFixtures";

const state = vi.hoisted(() => ({
  result: null as unknown,
  boardAtom: null as unknown,
  fetches: 0,
  shells: [] as ReadonlyArray<unknown>,
}));

vi.mock("../../state/entities", () => ({ useQuietThreadShells: () => state.shells }));
vi.mock("../../state/factory", () => ({ factoryKanbananaBoard: () => state.boardAtom }));

import { KanbananaRightPanel } from "./KanbananaRightPanel";

const env = EnvironmentId.make("env");
const threadRef = { environmentId: env, threadId: ThreadId.make("lead") };

/** A fresh query atom that reads the current result each time it is refreshed. */
function setBoard(result: AsyncResult.AsyncResult<unknown, Error>) {
  state.result = result;
  state.boardAtom = Atom.make(() => {
    state.fetches += 1;
    return state.result as AsyncResult.AsyncResult<FactoryKanbananaBoard, Error>;
  });
}

/** Each test starts from the same thread shells and a populated board. */
function resetState() {
  state.fetches = 0;
  state.shells = [
    { environmentId: env, id: "kan-9-pm", title: "Build · KAN-9 · ticket-pm · S-1" },
    { environmentId: env, id: "kan-8-pm", title: "Build · KAN-8 · ticket-pm · S-1" },
  ];
  setBoard(AsyncResult.success(testBoard()));
}

/** Stands in for a background refetch of the board, outside the panel. */
function RefreshBoard() {
  const refresh = useAtomRefresh(state.boardAtom as Atom.Atom<unknown>);
  return (
    <button type="button" onClick={refresh}>
      Refresh board
    </button>
  );
}

function sized(width: number) {
  const container = document.createElement("div");
  container.style.width = `${width}px`;
  container.style.height = "640px";
  return container;
}

describe("KanbananaRightPanel", () => {
  it("shows the ready status, filter pills with counts, ticket rows and the latest seat comment", async () => {
    resetState();
    await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
    const status = screen.getByRole("status");
    await expect.element(status).toHaveAttribute("data-state", "ready");
    expect(status.element().textContent).toContain("ready");

    const filters = screen.getByRole("group", { name: "Filter tickets" });
    const pills = [...filters.element().querySelectorAll("button")].map((pill) => [
      pill.textContent,
      pill.getAttribute("aria-pressed"),
    ]);
    expect(pills).toEqual([
      ["All5", "true"],
      ["Active2", "false"],
      ["Blocked1", "false"],
      ["Done1", "false"],
    ]);
    expect(filters.element().querySelector(".tabular-nums")).not.toBeNull();

    const rows = screen.container.querySelectorAll("[data-ticket]");
    expect([...rows].map((row) => row.getAttribute("data-ticket"))).toEqual([
      "KAN-7",
      "KAN-8",
      "KAN-9",
      "KAN-10",
      "KAN-11",
    ]);
    await expect.element(screen.getByText("Blocked: KAN-9")).toBeVisible();

    const discussion = screen.getByRole("region", { name: "Recent discussion" });
    expect(discussion.element().textContent).toContain("critic-KAN-9");
    expect(discussion.element().textContent).toContain("Blocked count contrast fails");
    for (const element of screen.container.querySelectorAll("*")) {
      expect(String(element.className)).not.toMatch(/animate-/);
    }
  });

  it("filters to active, blocked and done tickets", async () => {
    resetState();
    await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
    const ids = () =>
      [...screen.container.querySelectorAll("[data-ticket]")].map((row) =>
        row.getAttribute("data-ticket"),
      );
    await screen.getByRole("button", { name: /^Active/ }).click();
    expect(ids()).toEqual(["KAN-8", "KAN-9"]);
    await expect
      .element(screen.getByRole("button", { name: /^Active/ }))
      .toHaveAttribute("aria-pressed", "true");
    await screen.getByRole("button", { name: /^Blocked/ }).click();
    expect(ids()).toEqual(["KAN-10"]);
    await screen.getByRole("button", { name: /^Done/ }).click();
    expect(ids()).toEqual(["KAN-7"]);
    await screen.getByRole("button", { name: /^All/ }).click();
    expect(ids()).toHaveLength(5);
  });

  it("jumps from a ticket row and from the discussion to the ticket's build thread", async () => {
    resetState();
    await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
    await screen.getByRole("button", { name: /^Open build thread for KAN-8:/ }).click();
    expect(screen.router!.state.location.pathname).toBe("/env/kan-8-pm");

    await screen.getByRole("button", { name: "Open build thread for KAN-9" }).click();
    expect(screen.router!.state.location.pathname).toBe("/env/kan-9-pm");

    // A ticket without a build thread is a plain row, not a dead button.
    const unbuilt = screen.container.querySelector('[data-ticket="KAN-11"]')!;
    expect(unbuilt.tagName).toBe("DIV");
  });

  it("shows static busy skeletons while the board loads", async () => {
    resetState();
    setBoard(AsyncResult.initial(true));
    await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
    const loading = screen.getByRole("status", { name: "Loading Kanbanana board" });
    await expect.element(loading).toHaveAttribute("aria-busy", "true");
    expect(loading.element().querySelectorAll("[data-skeleton]").length).toBeGreaterThan(0);
    for (const element of loading.element().querySelectorAll("*")) {
      expect(String(element.className)).not.toMatch(/animate-/);
      expect(getComputedStyle(element).animationName).toBe("none");
    }
  });

  it("explains an empty board", async () => {
    resetState();
    setBoard(AsyncResult.success(testBoard({ issues: [] })));
    await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
    await expect.element(screen.getByText("No tickets yet")).toBeVisible();
    await expect.element(screen.getByRole("status")).toHaveAttribute("data-state", "ready");
  });

  it.each([
    [
      "unreachable",
      AsyncResult.success(testBoard({ reachable: false, error: "ECONNREFUSED token=abc" })),
    ],
    ["failed", AsyncResult.failure(Cause.fail(new Error("socket closed at /Users/x/secret")))],
  ] as const)(
    "shows an offline alert with a working retry when the board is %s",
    async (_, result) => {
      resetState();
      setBoard(result);
      await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
      const alert = screen.getByRole("alert");
      await expect.element(alert).toBeVisible();
      await expect.element(screen.getByRole("status")).toHaveAttribute("data-state", "offline");
      expect(alert.element().textContent).not.toMatch(/ECONNREFUSED|token|socket|\/Users/);

      const before = state.fetches;
      state.result = AsyncResult.success(testBoard());
      await screen.getByRole("button", { name: "Retry" }).click();
      expect(state.fetches).toBeGreaterThan(before);
      await expect.element(screen.getByRole("status")).toHaveAttribute("data-state", "ready");
      await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("drops stale rows for the offline alert when a refresh fails", async () => {
    resetState();
    await using screen = await render(
      <>
        <RefreshBoard />
        <KanbananaRightPanel threadRef={threadRef} />
      </>,
    );
    await expect.element(screen.getByRole("status")).toHaveAttribute("data-state", "ready");
    state.result = AsyncResult.failure(Cause.fail(new Error("socket closed at /Users/x/secret")), {
      previousSuccess: Option.some(AsyncResult.success(testBoard())),
    });
    await screen.getByRole("button", { name: "Refresh board" }).click();
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(screen.getByRole("status")).toHaveAttribute("data-state", "offline");
    expect(screen.container.querySelectorAll("[data-ticket]")).toHaveLength(0);
    expect(screen.getByRole("alert").element().textContent).not.toMatch(/socket|\/Users/);

    state.result = AsyncResult.success(testBoard());
    await screen.getByRole("button", { name: "Retry" }).click();
    await expect.element(screen.getByRole("status")).toHaveAttribute("data-state", "ready");
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the heading whole beside a very long team name at 320px", async () => {
    resetState();
    setBoard(AsyncResult.success(testBoard({ teamName: "T".repeat(245) })));
    const container = sized(320);
    await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />, {
      container,
    });
    const heading = screen.getByRole("heading", { name: "Kanbanana" }).element() as HTMLElement;
    await expect.element(screen.getByRole("status")).toBeVisible();
    expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
    expect(heading.getBoundingClientRect().width).toBeGreaterThan(50);
    expectContained(container);
  });

  it("shows a solid 2px inset focus ring on keyboard focus", async () => {
    resetState();
    await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
    await expect.element(screen.getByRole("group", { name: "Filter tickets" })).toBeVisible();
    await userEvent.tab();
    const pill = document.activeElement as HTMLElement;
    expect(pill.getAttribute("data-filter")).toBe("all");
    let style = getComputedStyle(pill);
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(style.outlineOffset).toBe("-2px");

    for (let i = 0; i < 4; i += 1) await userEvent.tab();
    const row = document.activeElement as HTMLElement;
    expect(row.getAttribute("data-ticket")).toBe("KAN-8");
    style = getComputedStyle(row);
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
  });

  it("drops transitions to zero under reduced motion", async () => {
    resetState();
    await withReducedMotion(async () => {
      await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
      const pressables = screen.container.querySelectorAll("button");
      expect(pressables.length).toBeGreaterThan(4);
      for (const element of pressables) {
        const style = getComputedStyle(element);
        expect(style.transitionDuration).toBe("0s");
        expect(style.transform).toBe("none");
      }
    });
  });

  it("drops the Retry button's transition to zero under reduced motion", async () => {
    resetState();
    setBoard(AsyncResult.success(testBoard({ reachable: false })));
    await withReducedMotion(async () => {
      await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
      const retry = screen.getByRole("button", { name: "Retry" });
      await expect.element(retry).toBeVisible();
      const style = getComputedStyle(retry.element());
      expect(style.transitionDuration).toBe("0s");
      expect(style.transform).toBe("none");
    });
  });

  it.each(["light", "dark"] as const)(
    "keeps every label, count and status at 4.5:1 or better in %s mode",
    async (theme) => {
      resetState();
      await withTheme(theme, async () => {
        await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
        await expect.element(screen.getByRole("status")).toBeVisible();
        const texts = [...screen.container.querySelectorAll("span, p, h2")].filter(
          (element) =>
            element.childElementCount === 0 &&
            (element.textContent ?? "").trim().length > 0 &&
            !element.closest("[aria-hidden]"),
        );
        expect(texts.length).toBeGreaterThan(15);
        for (const text of texts) {
          expect(contrast(text), `${theme} "${text.textContent}"`).toBeGreaterThanOrEqual(4.5);
        }
      });
    },
  );

  it.each(["light", "dark"] as const)(
    "keeps the offline alert readable in %s mode",
    async (theme) => {
      resetState();
      setBoard(AsyncResult.success(testBoard({ reachable: false })));
      await withTheme(theme, async () => {
        await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />);
        await expect.element(screen.getByRole("alert")).toBeVisible();
        for (const text of screen.container.querySelectorAll(
          "p, [role=status] span:not([aria-hidden])",
        )) {
          expect(contrast(text), `${theme} "${text.textContent}"`).toBeGreaterThanOrEqual(4.5);
        }
      });
    },
  );

  describe.each([1440, 375, 320])("at %ipx", (width) => {
    it.each([
      ["populated", () => AsyncResult.success(testBoard())],
      ["loading", () => AsyncResult.initial(true)],
      ["empty", () => AsyncResult.success(testBoard({ issues: [] }))],
      ["error", () => AsyncResult.success(testBoard({ reachable: false }))],
    ] as const)("keeps the %s state inside the panel", async (_, result) => {
      resetState();
      setBoard(result());
      const container = sized(width);
      await using screen = await render(<KanbananaRightPanel threadRef={threadRef} />, {
        container,
      });
      await expect.element(screen.getByRole("region", { name: "Kanbanana board" })).toBeVisible();
      expectContained(container);
    });
  });
});
