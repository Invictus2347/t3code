import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "~/providerInstances";
import {
  councilChildLabel,
  councilLaunchMessage,
  readSavedCouncilConfig,
  saveCouncilConfig,
  seatUnavailableReason,
} from "./councilLaunch";

const STORAGE_KEY = "t3code:council:last-config";

function stubStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
  });
  return store;
}

function model(slug: string, efforts: ReadonlyArray<string> | null): ServerProviderModel {
  return {
    slug,
    name: slug,
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors:
        efforts === null
          ? []
          : [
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
  models: ReadonlyArray<ServerProviderModel>,
  overrides: Partial<Pick<ServerProvider, "enabled" | "status" | "availability">> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-01T00:00:00.000Z",
    models: [...models],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("readSavedCouncilConfig", () => {
  beforeEach(() => void stubStorage());
  afterEach(() => void vi.unstubAllGlobals());

  it("defaults the Codex seat to codex-lean and YOLO off on fresh storage", () => {
    const config = readSavedCouncilConfig();
    expect(config.reviewers.map((seat) => seat.instanceId)).toContain("codex-lean");
    expect(config.reviewers.map((seat) => seat.instanceId)).not.toContain("codex");
    expect(config.yolo).toBe(false);
  });

  it("reads a legacy saved config without yolo as YOLO off", () => {
    stubStorage({
      [STORAGE_KEY]: JSON.stringify({
        workflow: "spec",
        lead: { instanceId: "claudeAgent", model: "m", effort: null },
        reviewers: [{ instanceId: "codex-lean", model: "g", effort: "low" }],
      }),
    });
    const config = readSavedCouncilConfig();
    expect(config.workflow).toBe("spec");
    expect(config.yolo).toBe(false);
  });

  it("round-trips factory with YOLO on", () => {
    const saved = { ...readSavedCouncilConfig(), workflow: "factory" as const, yolo: true };
    saveCouncilConfig(saved);
    expect(readSavedCouncilConfig()).toEqual(saved);
  });

  it("falls back to defaults for an unknown workflow", () => {
    stubStorage({
      [STORAGE_KEY]: JSON.stringify({ ...readSavedCouncilConfig(), workflow: "nope" }),
    });
    expect(readSavedCouncilConfig().workflow).toBe("wayfinder");
  });
});

describe("councilLaunchMessage", () => {
  const lead = { instanceId: "claudeAgent", model: "lead", effort: "medium" };
  const reviewers = [{ instanceId: "codex-lean", model: "gpt", effort: "high" }];

  it("passes yolo=true and the factory workflow to the skill", () => {
    expect(
      councilLaunchMessage({ workflow: "factory", lead, reviewers, yolo: true }, "  Ship it \n"),
    ).toBe(
      "$wayfinder-council workflow=factory yolo=true reviewers=codex-lean:gpt@high\n\nShip it",
    );
  });

  it("leaves yolo out when it is off", () => {
    expect(councilLaunchMessage({ workflow: "spec", lead, reviewers, yolo: false }, "x")).toBe(
      "$wayfinder-council workflow=spec reviewers=codex-lean:gpt@high\n\nx",
    );
  });
});

describe("seatUnavailableReason", () => {
  const entries = deriveProviderInstanceEntries([
    provider("codex-lean", [model("gpt", ["low", "medium"]), model("plain", null)]),
    provider("off", [model("gpt", ["low"])], { enabled: false }),
    provider("broken", [model("gpt", ["low"])], { status: "error" }),
  ]);
  const reason = (instanceId: string, slug: string, effort: string | null) =>
    seatUnavailableReason(entries, { instanceId, model: slug, effort });

  it("accepts a seat whose provider, model and effort are all offered", () => {
    expect(reason("codex-lean", "gpt", "medium")).toBeNull();
    expect(reason("codex-lean", "plain", null)).toBeNull();
  });

  it("names why a seat cannot run instead of swapping it", () => {
    expect(reason("codex", "gpt", "low")).toBe("provider-missing");
    expect(reason("off", "gpt", "low")).toBe("provider-disabled");
    expect(reason("broken", "gpt", "low")).toBe("provider-unavailable");
    expect(reason("codex-lean", "gpt-x", "low")).toBe("model-missing");
    expect(reason("codex-lean", "gpt", "xhigh")).toBe("effort-unsupported");
    expect(reason("codex-lean", "plain", "low")).toBe("effort-unsupported");
  });
});

describe("councilChildLabel", () => {
  it("reads council seats", () => {
    expect(councilChildLabel("Council · codex · S-1")).toEqual({
      kind: "council",
      ticket: null,
      seat: "codex",
    });
  });

  it("reads build threads with their ticket and role", () => {
    expect(councilChildLabel("Build · KAN-7 · ticket-pm · S-1")).toEqual({
      kind: "build",
      ticket: "KAN-7",
      seat: "ticket-pm",
    });
  });

  it("reads integrate threads", () => {
    expect(councilChildLabel("Integrate · demo · S-1")).toEqual({
      kind: "integrate",
      ticket: null,
      seat: "demo",
    });
    expect(councilChildLabel("Integrate")).toEqual({ kind: "integrate", ticket: null, seat: null });
  });

  it("ignores other threads", () => {
    expect(councilChildLabel("Fix the build")).toBeNull();
    expect(councilChildLabel("Council: problem")).toBeNull();
    expect(councilChildLabel("Builder · KAN-7")).toBeNull();
  });
});
