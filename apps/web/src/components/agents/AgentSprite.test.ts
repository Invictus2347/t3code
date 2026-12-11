import { PERSISTENT_AGENT_TEMPLATES, PersistentAgentSprite } from "@t3tools/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import {
  AGENT_SPRITE_META,
  AgentSprite,
  agentSpriteActivity,
  resolveAgentSprite,
} from "./AgentSprite";

describe("AgentSprite helpers", () => {
  it("lists all nine unique character sprites matching the schema", () => {
    expect(AGENT_SPRITE_META.map((entry) => entry.id)).toEqual(PersistentAgentSprite.literals);
  });

  it("prefers explicit avatar.sprite over emoji fallback and defaults unknown emojis to kevin", () => {
    expect(resolveAgentSprite({ emoji: "🧭", sprite: "owl" })).toBe("owl");
    expect(resolveAgentSprite({ emoji: "🚢" })).toBe("spartan");
    expect(resolveAgentSprite({ emoji: "🐞" })).toBe("ember");
    expect(resolveAgentSprite({ emoji: "🧪" })).toBe("owl");
    expect(resolveAgentSprite({ emoji: "✨" })).toBe("droplet");
    expect(resolveAgentSprite({ emoji: "🧭" })).toBe("kevin");
    expect(resolveAgentSprite({ emoji: "🦄" })).toBe("kevin");

    for (const template of PERSISTENT_AGENT_TEMPLATES) {
      expect(resolveAgentSprite({ emoji: template.emoji, sprite: template.sprite })).toBe(
        template.sprite,
      );
    }
  });

  it("maps agent live statuses to static sprite activities", () => {
    expect(agentSpriteActivity("idle")).toBe("idle");
    expect(agentSpriteActivity("working")).toBe("coding");
    expect(agentSpriteActivity("needs-you")).toBe("waiting");
    expect(agentSpriteActivity("paused")).toBe("detached");
  });

  it("uses one constant viewBox and color-grouped paths without distinct-state overlap", () => {
    const idleMarkup = renderToStaticMarkup(createElement(AgentSprite, { sprite: "kevin" }));
    const waitingMarkup = renderToStaticMarkup(
      createElement(AgentSprite, { sprite: "kevin", activity: "waiting" }),
    );
    const detachedMarkup = renderToStaticMarkup(
      createElement(AgentSprite, { sprite: "kevin", activity: "detached" }),
    );
    const codingMarkup = renderToStaticMarkup(
      createElement(AgentSprite, { sprite: "kevin", activity: "coding" }),
    );

    for (const markup of [idleMarkup, waitingMarkup, detachedMarkup, codingMarkup]) {
      expect(markup).toContain('viewBox="-2 -2 20 20"');
      expect(markup).not.toContain("<rect");
    }

    const idlePaths = idleMarkup.match(/<path /g)?.length ?? 0;
    expect(idlePaths).toBeGreaterThan(0);
    expect(idlePaths).toBeLessThanOrEqual(10);
    expect(detachedMarkup).not.toBe(waitingMarkup);
  });
});
