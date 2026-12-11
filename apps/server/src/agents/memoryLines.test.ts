import { describe, expect, it } from "@effect/vitest";

import {
  applyMemoryMutation,
  BOT_MEMORY_INDEX_LINE_CAP,
  capMemoryIndex,
  diffMemoryLines,
  loadedMemoryLines,
  memoryLineKey,
} from "./memoryLines.ts";

describe("memoryLines", () => {
  it("caps the loaded index and says how much it left out", () => {
    const text = `${Array.from({ length: BOT_MEMORY_INDEX_LINE_CAP + 3 }, (_, index) => `- fact ${index}`).join("\n")}\n\n`;

    expect(loadedMemoryLines(text).omitted).toBe(3);
    const capped = capMemoryIndex(text).split("\n");
    expect(capped).toHaveLength(BOT_MEMORY_INDEX_LINE_CAP + 1);
    expect(capped.at(-1)).toBe("(3 more lines in MEMORY.md not loaded)");
    expect(capMemoryIndex("- one\r\n- two\n\n")).toBe("- one\n- two");
  });

  it("compares facts without their bullet, spacing or case", () => {
    expect(memoryLineKey("  *  Uses  PNPM ")).toBe(memoryLineKey("- uses pnpm"));
  });

  it("diffs lines as a multiset and keeps each line's own text", () => {
    expect(diffMemoryLines("- a\n- b\n- b\n", "- B\n- c\n")).toEqual({
      added: ["- c"],
      removed: ["- a", "- b"],
    });
  });

  it("appends new facts once, as bullets, and removes them by key", () => {
    const appended = applyMemoryMutation("# Notes\n- uses pnpm\n", {
      mode: "append",
      lines: ["Uses PNPM", "Deploys on Fridays", "  "],
      text: "## Owners\nDeploys on fridays",
    });
    expect(appended.next).toBe("# Notes\n- uses pnpm\n- Deploys on Fridays\n## Owners\n");
    expect(appended.added).toEqual(["- Deploys on Fridays", "## Owners"]);

    const removed = applyMemoryMutation(appended.next, {
      mode: "remove",
      text: "deploys on fridays",
    });
    expect(removed.next).toBe("# Notes\n- uses pnpm\n## Owners\n");
    expect(removed.removed).toEqual(["- Deploys on Fridays"]);
  });

  it("replaces the whole file and reports the difference", () => {
    expect(applyMemoryMutation("- a\n", { mode: "replace", text: "- b" })).toEqual({
      next: "- b\n",
      added: ["- b"],
      removed: ["- a"],
    });
    expect(applyMemoryMutation("- a\n", { mode: "replace" }).next).toBe("");
  });
});
