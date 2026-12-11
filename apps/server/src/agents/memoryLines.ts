export const BOT_MEMORY_INDEX_LINE_CAP = 200;

const splitLines = (text: string) => text.replace(/\r\n?/g, "\n").split("\n");

const inputLines = (input: { readonly lines?: ReadonlyArray<string>; readonly text?: string }) =>
  [...(input.lines ?? []), ...(input.text === undefined ? [] : splitLines(input.text))]
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

/** The lines a prompt loads from MEMORY.md, without trailing blank lines, and how many it leaves out. */
export const loadedMemoryLines = (text: string, cap = BOT_MEMORY_INDEX_LINE_CAP) => {
  const lines = splitLines(text).map((line) => line.trimEnd());
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  return { lines: lines.slice(0, cap), omitted: Math.max(0, lines.length - cap) };
};

export const capMemoryIndex = (text: string, cap = BOT_MEMORY_INDEX_LINE_CAP) => {
  const { lines, omitted } = loadedMemoryLines(text, cap);
  return omitted === 0
    ? lines.join("\n")
    : [...lines, `(${omitted} more lines in MEMORY.md not loaded)`].join("\n");
};

/** Compares facts, not formatting: bullet markers, spacing and case do not make a new fact. */
export const memoryLineKey = (line: string) =>
  line
    .trim()
    .replace(/^[-*+]\s+/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();

/** Multiset difference of non-empty lines by key, keeping each line's own text. */
export const diffMemoryLines = (before: string, after: string) => {
  const contentLines = (text: string) =>
    splitLines(text)
      .map((line) => line.trimEnd())
      .filter((line) => memoryLineKey(line).length > 0);
  const counts = new Map<string, number>();
  for (const line of contentLines(before)) {
    const key = memoryLineKey(line);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const added: Array<string> = [];
  for (const line of contentLines(after)) {
    const key = memoryLineKey(line);
    const left = counts.get(key) ?? 0;
    if (left > 0) counts.set(key, left - 1);
    else added.push(line);
  }
  const removed: Array<string> = [];
  for (const line of contentLines(before)) {
    const key = memoryLineKey(line);
    const left = counts.get(key) ?? 0;
    if (left > 0) {
      counts.set(key, left - 1);
      removed.push(line);
    }
  }
  return { added, removed };
};

const MARKDOWN_BLOCK = /^([-*+]\s|#|>|\||\d+[.)]\s)/;

const withTrailingNewline = (text: string) => {
  const trimmed = text.replace(/\s+$/, "");
  return trimmed.length === 0 ? "" : `${trimmed}\n`;
};

export const applyMemoryMutation = (
  current: string,
  input: {
    readonly mode: "append" | "remove" | "replace";
    readonly lines?: ReadonlyArray<string>;
    readonly text?: string;
  },
) => {
  if (input.mode === "replace") {
    const next = withTrailingNewline(input.text ?? (input.lines ?? []).join("\n"));
    return { next, ...diffMemoryLines(current, next) };
  }
  const existing = splitLines(current).map((line) => line.trimEnd());
  if (input.mode === "append") {
    const keys = new Set(existing.map(memoryLineKey));
    const added: Array<string> = [];
    for (const line of inputLines(input)) {
      const key = memoryLineKey(line);
      if (key.length === 0 || keys.has(key)) continue;
      keys.add(key);
      added.push(MARKDOWN_BLOCK.test(line) ? line : `- ${line}`);
    }
    const base = current.replace(/\s+$/, "");
    const next = withTrailingNewline((base.length === 0 ? added : [base, ...added]).join("\n"));
    return { next, added, removed: [] as Array<string> };
  }
  const targets = new Set(inputLines(input).map(memoryLineKey));
  const removed: Array<string> = [];
  const kept = existing.filter((line) => {
    const key = memoryLineKey(line);
    if (key.length === 0 || !targets.has(key)) return true;
    removed.push(line);
    return false;
  });
  return {
    next: withTrailingNewline(kept.join("\n")),
    added: [] as Array<string>,
    removed,
  };
};
