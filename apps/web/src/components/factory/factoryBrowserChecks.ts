import { expect } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";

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

export function contrast(element: Element) {
  const background = effectiveBackground(element);
  const text = over(rgba(getComputedStyle(element).color), background);
  const [light, dark] = [luminance(text), luminance(background)].toSorted((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/** Asserts no horizontal scroll and every interactive control inside `container`. */
export function expectContained(container: HTMLElement, root: HTMLElement = container) {
  // Truncated text clips on purpose; only boxes that could scroll count as overflow.
  const scrollers = [...root.querySelectorAll<HTMLElement>("*")].filter((element) =>
    ["auto", "scroll"].includes(getComputedStyle(element).overflowX),
  );
  for (const element of [container, root, ...scrollers]) {
    expect(element.scrollWidth, `${element.tagName} scrolls sideways`).toBeLessThanOrEqual(
      element.clientWidth + 1,
    );
  }
  const box = container.getBoundingClientRect();
  for (const control of root.querySelectorAll("button, input, [role=status], [role=group]")) {
    const rect = control.getBoundingClientRect();
    if (rect.width === 0) continue;
    expect(rect.right, `${control.textContent} right edge`).toBeLessThanOrEqual(box.right + 1);
    expect(rect.left, `${control.textContent} left edge`).toBeGreaterThanOrEqual(box.left - 1);
  }
}

/** Runs `body` with `prefers-reduced-motion: reduce` emulated, then clears it. */
export async function withReducedMotion(body: () => Promise<void>) {
  const session = cdp();
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    await body();
  } finally {
    await session.send("Emulation.setEmulatedMedia", { features: [] });
  }
}

/** Runs `body` with the dark theme class on the document when `theme` is dark. */
export async function withTheme(theme: "light" | "dark", body: () => Promise<void>) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    await body();
  } finally {
    document.documentElement.classList.remove("dark");
  }
}
