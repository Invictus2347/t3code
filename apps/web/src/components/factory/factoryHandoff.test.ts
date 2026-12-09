import { describe, expect, it } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "~/providerInstances";
import {
  githubTargets,
  handoffConfirmationMessage,
  isFactorySessionId,
  sessionIdFromText,
  unavailableLineupSeats,
} from "./factoryHandoff";
import { lineupProviders, testDraft, testModel, testProvider } from "./factoryTestFixtures";

describe("unavailableLineupSeats", () => {
  it("passes when every seat's provider, model and effort is offered", () => {
    expect(unavailableLineupSeats(deriveProviderInstanceEntries(lineupProviders()))).toEqual([]);
  });

  it("names every missing seat with its reason and never substitutes one", () => {
    const entries = deriveProviderInstanceEntries([
      testProvider("antigravity", [testModel("gemini-pro-orchestrator-neon", ["low"])]),
      testProvider("claudeAgent", [testModel("claude-opus-5-5", ["medium"])], {
        enabled: true,
      }),
    ]);
    expect(unavailableLineupSeats(entries).map(({ role, reason }) => [role, reason])).toEqual([
      ["pm", "effort-unsupported"],
      ["critic", "model-missing"],
      ["verifier", "effort-unsupported"],
    ]);
    expect(unavailableLineupSeats([]).map(({ reason }) => reason)).toEqual([
      "provider-missing",
      "provider-missing",
      "provider-missing",
      "provider-missing",
      "provider-missing",
    ]);
  });
});

describe("session ids", () => {
  it("accepts one safe folder name and finds one in a lead title", () => {
    expect(isFactorySessionId("S-20261207-t3-factory")).toBe(true);
    expect(isFactorySessionId("../etc")).toBe(false);
    expect(isFactorySessionId("..")).toBe(false);
    expect(sessionIdFromText("Council: factory S-20261207-t3-factory run")).toBe(
      "S-20261207-t3-factory",
    );
    expect(sessionIdFromText("Council: plain")).toBeNull();
  });
});

describe("handoff targets and message", () => {
  it("names one private repo per draft repo and confirms the session to the lead", () => {
    const draft = testDraft();
    expect(githubTargets(draft)).toEqual(["Invictus2347/t3upgrade", "Invictus2347/t3code"]);
    const message = handoffConfirmationMessage(draft);
    expect(message.split("\n")[0]).toBe(
      "$wayfinder-council workflow=handoff session=S-20261207-t3-factory confirm=yes",
    );
    expect(message).toContain("01-kb-cli-and-factory-workflow-skills");
    expect(message).not.toContain("04-t3-web-handoff");
  });
});
