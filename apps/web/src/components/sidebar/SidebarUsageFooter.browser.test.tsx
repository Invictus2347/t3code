import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, fakeTimers, render } from "../../../test/render";

const state = vi.hoisted(() => ({ presentationsAtom: null as unknown }));

vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    get presentationsWithProvidersAtom() {
      return state.presentationsAtom;
    },
  },
}));

import { SidebarUsageFooter } from "./SidebarUsageFooter";

const EXPANDED_KEY = "t3code:sidebar-usage-expanded:v1";
const HIDDEN_KEY = "t3code.hiddenNavigationEntries";
const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const checkedAt = "2026-12-10T11:59:00.000Z";
const inTwoHours = "2026-12-10T14:00:00.000Z";

/** A fixed clock and a clean slate of stored preferences, for one test. */
function fixture(): Disposable {
  // Without fake timers this mocks only Date, so locator retries keep their real timers.
  vi.setSystemTime(NOW);
  return {
    [Symbol.dispose]: () => {
      vi.useRealTimers();
      localStorage.removeItem(EXPANDED_KEY);
      localStorage.removeItem(HIDDEN_KEY);
    },
  };
}

function provider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const window = (
  id: string,
  kind: "session" | "weekly" | "other",
  label: string,
  usedPercent: number,
  resetsAt = inTwoHours,
) => ({
  id,
  kind,
  label,
  usedPercent,
  windowDurationMins: kind === "session" ? 300 : 10_080,
  resetsAt,
});

function setup(providers: ReadonlyArray<ServerProvider>) {
  state.presentationsAtom = Atom.make(
    new Map([
      [
        EnvironmentId.make("env"),
        { entry: { target: { label: "Laptop" } }, serverConfig: { providers } },
      ],
    ]),
  );
}

const withLimits = () =>
  setup([
    provider({
      usageLimits: {
        checkedAt,
        windows: [
          window("five_hour", "session", "Session", 40),
          window("seven_day", "weekly", "Weekly", 75),
        ],
      },
    }),
    provider({
      instanceId: ProviderInstanceId.make("claude"),
      driver: ProviderDriverKind.make("claudeAgent"),
      usageLimits: { checkedAt, windows: [window("five_hour", "session", "Session", 10)] },
    }),
  ]);

describe("SidebarUsageFooter", () => {
  it("renders nothing when no provider reports plan limits", async () => {
    using _fixture = fixture();
    setup([provider({})]);
    await using screen = await render(<SidebarUsageFooter />);
    expect(screen.container.innerHTML).toBe("");
  });

  it("renders nothing when usage is hidden from navigation", async () => {
    using _fixture = fixture();
    withLimits();
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(["usage"]));
    await using screen = await render(<SidebarUsageFooter />);
    expect(screen.container.innerHTML).toBe("");
  });

  it("shows a compact row per window with remaining percent and static bars", async () => {
    using _fixture = fixture();
    withLimits();
    await using screen = await render(<SidebarUsageFooter />);
    const footer = screen.getByRole("region", { name: "Plan usage" });
    await expect.element(footer).toBeVisible();
    const rows = [...screen.container.querySelectorAll("[data-window]")];
    expect(rows.map((row) => row.getAttribute("data-window"))).toEqual([
      "codex:session",
      "codex:weekly",
      "claudeAgent:five_hour",
    ]);
    expect(rows.map((row) => row.lastElementChild?.textContent)).toEqual(["60%", "25%", "90%"]);
    expect(rows[0]!.getAttribute("aria-label")).toMatch(/Session: 60% left, resets in/);
    for (const element of screen.container.querySelectorAll("*")) {
      expect(String(element.className)).not.toMatch(/animate-/);
    }
  });

  it("collapses to the tightest remaining percent and remembers it", async () => {
    using _fixture = fixture();
    withLimits();
    await using screen = await render(<SidebarUsageFooter />);
    await screen.getByRole("button", { name: "Collapse plan usage" }).click();
    await expect
      .element(screen.getByRole("button", { name: "Expand plan usage" }))
      .toHaveAttribute("aria-expanded", "false");
    expect(screen.container.querySelectorAll("[data-window]")).toHaveLength(0);
    expect(screen.container.querySelector("[data-summary]")?.textContent).toBe("25% left");
    expect(localStorage.getItem(EXPANDED_KEY)).toBe("false");
  });

  it("opens the usage page from the header and from a row", async () => {
    using _fixture = fixture();
    withLimits();
    await using screen = await render(<SidebarUsageFooter />);
    await screen.getByRole("button", { name: "Open usage" }).click();
    expect(screen.router!.state.location.pathname).toBe("/usage");
    await screen.router!.navigate({ to: "/" });
    await screen.getByRole("button", { name: /^Claude Session: 90% left/ }).click();
    expect(screen.router!.state.location.pathname).toBe("/usage");
  });

  it("stays inside a 240px sidebar", async () => {
    using _fixture = fixture();
    withLimits();
    const container = document.createElement("div");
    container.style.width = "240px";
    await using screen = await render(<SidebarUsageFooter />, { container });
    await expect.element(screen.getByRole("region", { name: "Plan usage" })).toBeVisible();
    const footer = container.firstElementChild as HTMLElement;
    expect(footer.scrollWidth).toBeLessThanOrEqual(container.clientWidth);
  });

  it("reports the tightest remaining percent across all windows even if omitted from the two visible rows", async () => {
    using _fixture = fixture();
    setup([
      provider({
        usageLimits: {
          checkedAt,
          windows: [
            window("five_hour", "session", "Session", 20, "2026-12-10T13:00:00.000Z"),
            window("seven_day", "weekly", "Weekly", 40, "2026-12-11T12:00:00.000Z"),
            window("sonnet", "other", "Sonnet", 95, "2026-12-12T12:00:00.000Z"),
          ],
        },
      }),
    ]);
    await using screen = await render(<SidebarUsageFooter />);
    expect(screen.container.querySelectorAll("[data-window]")).toHaveLength(2);
    await screen.getByRole("button", { name: "Collapse plan usage" }).click();
    expect(screen.container.querySelector("[data-summary]")?.textContent).toBe("5% left");
  });

  it("ignores skewed future timestamps on other providers and updates countdowns across resets", async () => {
    using _timers = fakeTimers({ now: NOW });
    using _cleanup = {
      [Symbol.dispose]: () => {
        localStorage.removeItem(EXPANDED_KEY);
        localStorage.removeItem(HIDDEN_KEY);
      },
    };
    setup([
      provider({
        usageLimits: {
          checkedAt,
          windows: [window("five_hour", "session", "Session", 40, "2026-12-10T12:05:00.000Z")],
        },
      }),
      provider({
        instanceId: ProviderInstanceId.make("claude"),
        driver: ProviderDriverKind.make("claudeAgent"),
        usageLimits: {
          // Skewed 3 hours into the future relative to client wall clock.
          checkedAt: "2026-12-10T15:00:00.000Z",
          windows: [window("five_hour", "session", "Session", 10, "2026-12-10T14:00:00.000Z")],
        },
      }),
    ]);

    await using screen = await render(<SidebarUsageFooter />);
    const codexRow = screen.container.querySelector('[data-window="codex:session"]');
    expect(codexRow?.getAttribute("aria-label")).toContain("resets in 5m");

    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(
      screen.container.querySelector('[data-window="codex:session"]')?.getAttribute("aria-label") ??
        "",
    ).not.toContain("resets in");
  });
});
