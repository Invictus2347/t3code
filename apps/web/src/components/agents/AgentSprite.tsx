import type { PersistentAgentAvatar, PersistentAgentSprite } from "@t3tools/contracts";

import { cn } from "~/lib/utils";
import type { agentLiveStatus } from "./agentTemplates";

export type AgentSpriteActivity = "idle" | "coding" | "waiting" | "review" | "detached";

interface SpriteRect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly fill: string;
}

interface SpriteGridSpec {
  readonly palette: Readonly<Record<string, string>>;
  readonly rows: ReadonlyArray<string>;
}

function compilePixelGrid(
  prefix: string,
  rows: ReadonlyArray<string>,
  palette: Readonly<Record<string, string>>,
  offsetX = 0,
  offsetY = 0,
): ReadonlyArray<SpriteRect> {
  const rects: Array<SpriteRect> = [];
  let seq = 0;
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]!;
    let x = 0;
    while (x < row.length) {
      const ch = row[x]!;
      const fill = palette[ch];
      if (fill === undefined) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < row.length && row[x + run] === ch) {
        run++;
      }
      rects.push({
        id: `${prefix}-${seq++}`,
        x: x + offsetX,
        y: y + offsetY,
        width: run,
        fill,
      });
      x += run;
    }
  }
  return rects;
}

const SPRITE_SPECS: Readonly<Record<PersistentAgentSprite, SpriteGridSpec>> = {
  kevin: {
    palette: {
      O: "#1b1f2a",
      W: "#eef2f7",
      S: "#c7d0dd",
      D: "#94a1b5",
      A: "#5b9dff",
      E: "#3d74c7",
      B: "#1b3b6f",
      M: "#26539c",
      C: "#8ed8ff",
    },
    rows: [
      ".......AA.......",
      ".......EE.......",
      "...OOOOOOOOOO...",
      "..OWWWWWWWWWWO..",
      "..OWBBBBBBBBWO..",
      "..OWBCBBBBBCWO..",
      "..OWCBCBBCBCWO..",
      "..OWBBBBBBBBWO..",
      "..OWBBCCCCBBWO..",
      "..OWBMMMMMMBWO..",
      "..OSSSSSSSSSSO..",
      "...OOOOOOOOOO...",
      "....OWWWWWWO....",
      "...OOWWSSWWOO...",
      "....OOD..DOO....",
      "....OOO..OOO....",
    ],
  },
  spartan: {
    palette: {
      O: "#171c16",
      G: "#6d8354",
      L: "#8fa66e",
      D: "#495a38",
      A: "#f2a93b",
      V: "#c97a1e",
      H: "#ffd782",
      M: "#323834",
    },
    rows: [
      ".....OOOOOO.....",
      "....OLLLLLLO....",
      "...OLGGGGGGDO...",
      "..OOGGGGGGGGOO..",
      "..OGOHHAAAAVGO..",
      "..OGOAAMMAVVGO..",
      "..ODGVVMMVVGDO..",
      "..ODDGGMMGGDDO..",
      "...ODDMGGMDDO...",
      "..OODDDDDDDDOO..",
      ".OLGGOOOOOOGGLO.",
      ".OGGGDGGGGDGGGO.",
      ".ODGDDGLLGDDGDO.",
      "..OODDDDDDDDOO..",
      "....OOD..DOO....",
      "....OOO..OOO....",
    ],
  },
  terminal: {
    palette: {
      O: "#171f33",
      B: "#5b82c9",
      L: "#84a9e8",
      D: "#3e5f9e",
      S: "#1b2742",
      C: "#8ef0d0",
    },
    rows: [
      "................",
      ".....OOOOOO.....",
      "....OLLLLLLO....",
      "..OOLLBBBBLLOO..",
      ".OLLBBBBBBBBBLO.",
      ".OLBSSSSSSSSBLO.",
      ".OBSSCSSSSSSSBO.",
      ".OBSSSCSSSSSSBO.",
      ".OBSSCSSSCCCSBO.",
      ".OBSSSSSSSSSSBO.",
      ".ODBSSSSSSSSBDO.",
      "..ODDBBBBBBDDO..",
      "...OODDDDDDOO...",
      ".....OOOOOO.....",
      "................",
      "................",
    ],
  },
  droplet: {
    palette: {
      O: "#132630",
      C: "#4cc9e0",
      L: "#8ee7f5",
      W: "#d8f8ff",
      D: "#2e9ab3",
      E: "#153340",
      P: "#7fd6eb",
    },
    rows: [
      ".......OO.......",
      "......OCCO......",
      "......OLCO......",
      ".....OLCCCO.....",
      "....OLWCCCCO....",
      "....OLCCCCCO....",
      "...OCCCCCCCCO...",
      "..OCCCCCCCCCCO..",
      "..OCECCCCCCECO..",
      "..OCCEECCEECCO..",
      "..OCCPCCCCPCCO..",
      "..ODDCCEECCDDO..",
      "...ODDDDDDDDO...",
      "....OODDDDOO....",
      "......OOOO......",
      "................",
    ],
  },
  ember: {
    palette: {
      O: "#241714",
      Y: "#ffd452",
      F: "#f5862c",
      R: "#d64e24",
      B: "#4b3d3a",
      M: "#685550",
      E: "#ffe27a",
      D: "#332927",
    },
    rows: [
      ".......RO.......",
      "......RFRO......",
      "....ORFYFRO.....",
      "...ORFFYFFRO....",
      "..ORFFYYYFFRO...",
      "..OOOOOOOOOOOO..",
      "..OMMMMMMMMMMO..",
      "..OMBBBBBBBBMO..",
      "..OBBEEBBEEBBO..",
      "..OBBEEBBEEBBO..",
      "..OBBBBBBBBBBO..",
      "..ODDBBBBBBDDO..",
      "...OOOOOOOOOO...",
      "....OOMMMMOO....",
      "....OOD..DOO....",
      "....OOO..OOO....",
    ],
  },
  owl: {
    palette: {
      O: "#241a12",
      A: "#c9883e",
      L: "#e3ab62",
      D: "#8f5a24",
      C: "#f5e6c8",
      G: "#3b4659",
      W: "#edf2f7",
      K: "#181c24",
      B: "#e89c31",
    },
    rows: [
      "................",
      "..OO........OO..",
      "..OAO......OAO..",
      "..OAAOOOOOOAAO..",
      "..OALLLLLLLLAO..",
      "..OAGGGGGGGGAO..",
      "..OGWWKGGKWWGO..",
      "..OGWWKGGKWWGO..",
      "..OAGGGGBBGGAO..",
      "..ODACCBBCCADO..",
      ".ODDCCCCCCCCDDO.",
      ".ODACCLCCLCCADO.",
      ".ODDCCCCCCCCDDO.",
      "..OODDDDDDDDOO..",
      "....OBO..OBO....",
      "....OOO..OOO....",
    ],
  },
  sprout: {
    palette: {
      O: "#1f241e",
      G: "#59b368",
      L: "#8ad98f",
      S: "#3d8048",
      C: "#f0eadc",
      H: "#faf7f0",
      D: "#cbc2ae",
      E: "#27302a",
      B: "#d9a08b",
    },
    rows: [
      "....OO....OO....",
      "...OLLOOOOLLO...",
      "...OGGLSSLGGO...",
      "....OOOSSOOO....",
      "...OOOOOOOOOO...",
      "..OHHHHHHHHHHO..",
      "..OHCCCCCCCCHO..",
      "..OCCEECCEECCO..",
      "..OCCEECCEECCO..",
      "..OCBCCCCCCBCO..",
      "..ODCCCCCCCCDO..",
      "...ODDDDDDDDO...",
      "....OOOOOOOO....",
      "....OOCCCCOO....",
      "....OOD..DOO....",
      "....OOO..OOO....",
    ],
  },
  stack: {
    palette: {
      O: "#0f1218",
      S: "#3d4657",
      L: "#5a667d",
      D: "#282f3d",
      G: "#5ad68e",
      B: "#5c99f2",
      A: "#eab34b",
      M: "#7c8aa3",
    },
    rows: [
      "................",
      "..OOOOOOOOOOOO..",
      "..OLLLLLLLLLLO..",
      "..OSGGSMMMMMSO..",
      "..ODDDDDDDDDDO..",
      "..OOOOOOOOOOOO..",
      "..OLLLLLLLLLLO..",
      "..OSBBSMMMMMSO..",
      "..ODDDDDDDDDDO..",
      "..OOOOOOOOOOOO..",
      "..OLLLLLLLLLLO..",
      "..OSAASMMMMMSO..",
      "..ODDDDDDDDDDO..",
      "..OOOOOOOOOOOO..",
      "....OOD..DOO....",
      "....OOO..OOO....",
    ],
  },
  nullbot: {
    palette: {
      O: "#0d0f13",
      C: "#2a2e38",
      L: "#3e4452",
      D: "#1d2028",
      S: "#13151b",
      R: "#d94848",
      H: "#ff7a7a",
    },
    rows: [
      "................",
      "................",
      "..OOOOOOOOOOOO..",
      "..OLLLLLLLLLLO..",
      "..OCSSSSSSSSCO..",
      "..OCSSSSSSSSCO..",
      "..OCSRRHHRRSCO..",
      "..OCSSSSSSSSCO..",
      "..OCSSSSSSSSCO..",
      "..ODDDDDDDDDDO..",
      "..OOOOOOOOOOOO..",
      "....OOCCCCOO....",
      "...OOCCDDCCOO...",
      "....OODDDDOO....",
      "....OOD..DOO....",
      "....OOO..OOO....",
    ],
  },
};

export const AGENT_SPRITE_META: ReadonlyArray<{
  readonly id: PersistentAgentSprite;
  readonly fallbackEmoji: string;
}> = [
  { id: "kevin", fallbackEmoji: "🤖" },
  { id: "spartan", fallbackEmoji: "🚢" },
  { id: "terminal", fallbackEmoji: "🛠️" },
  { id: "droplet", fallbackEmoji: "✨" },
  { id: "ember", fallbackEmoji: "🐞" },
  { id: "owl", fallbackEmoji: "🦉" },
  { id: "sprout", fallbackEmoji: "🧭" },
  { id: "stack", fallbackEmoji: "📋" },
  { id: "nullbot", fallbackEmoji: "⚡" },
];

const COMPILED_SPRITES: Readonly<Record<PersistentAgentSprite, ReadonlyArray<SpriteRect>>> = {
  kevin: compilePixelGrid("kevin", SPRITE_SPECS.kevin.rows, SPRITE_SPECS.kevin.palette),
  spartan: compilePixelGrid("spartan", SPRITE_SPECS.spartan.rows, SPRITE_SPECS.spartan.palette),
  terminal: compilePixelGrid("terminal", SPRITE_SPECS.terminal.rows, SPRITE_SPECS.terminal.palette),
  droplet: compilePixelGrid("droplet", SPRITE_SPECS.droplet.rows, SPRITE_SPECS.droplet.palette),
  ember: compilePixelGrid("ember", SPRITE_SPECS.ember.rows, SPRITE_SPECS.ember.palette),
  owl: compilePixelGrid("owl", SPRITE_SPECS.owl.rows, SPRITE_SPECS.owl.palette),
  sprout: compilePixelGrid("sprout", SPRITE_SPECS.sprout.rows, SPRITE_SPECS.sprout.palette),
  stack: compilePixelGrid("stack", SPRITE_SPECS.stack.rows, SPRITE_SPECS.stack.palette),
  nullbot: compilePixelGrid("nullbot", SPRITE_SPECS.nullbot.rows, SPRITE_SPECS.nullbot.palette),
};

const COMPILED_ACTIVITY_PROPS: Readonly<Record<AgentSpriteActivity, ReadonlyArray<SpriteRect>>> = {
  idle: [],
  coding: [
    ...compilePixelGrid(
      "coding-laptop",
      [
        ".OOOOOOOOOO.",
        ".OSSSSSSSSO.",
        ".OSCCCCCCSO.",
        ".OSSSSSSSSO.",
        "OLLLLLLLLLLO",
        "ODDDDDDDDDDO",
      ],
      {
        O: "#101217",
        S: "#1b2538",
        C: "#4c77b8",
        L: "#aeb8c7",
        D: "#6e788a",
      },
      2,
      11,
    ),
    { id: "coding-line-1", x: 4, y: 12, width: 4, fill: "#8ed8ff" },
    { id: "coding-line-2", x: 9, y: 12, width: 2, fill: "#8ef0d0" },
    { id: "coding-line-3", x: 4, y: 13, width: 6, fill: "#5b9dff" },
  ],
  waiting: compilePixelGrid(
    "waiting-badge",
    [".OOOOO.", "OBWWWBO", "OBBBWBO", "OBBWWBO", "OBBWBBO", "OBBBBBO", "OBBWBBO", ".OOOOO."],
    {
      O: "#12151e",
      B: "#4c77b8",
      W: "#eef0f4",
    },
    11,
    -2,
  ),
  review: compilePixelGrid(
    "review-badge",
    [".OOOOO.", "OGGGGGO", "OGGGWGO", "OGWGWGO", "OGGWGGO", "OGGGGGO", ".OOOOO."],
    {
      O: "#101a14",
      G: "#3c9d66",
      W: "#eef7f1",
    },
    11,
    -2,
  ),
  detached: compilePixelGrid(
    "detached-badge",
    [".OOOOO.", "OAWWWAO", "OAAAWAO", "OAAWWAO", "OAAWAAO", "OAAAAAO", "OAAWAAO", ".OOOOO."],
    {
      O: "#1d160e",
      A: "#c78b36",
      W: "#18191e",
    },
    11,
    -2,
  ),
};

const EMOJI_TO_SPRITE: Readonly<Record<string, PersistentAgentSprite>> = {
  "🧭": "kevin",
  "🤖": "kevin",
  "🚢": "spartan",
  "🐞": "ember",
  "🧪": "owl",
  "🦉": "owl",
  "✨": "droplet",
  "🛠️": "terminal",
  "📋": "stack",
  "⚡": "nullbot",
};

export function resolveAgentSprite(
  avatar: Pick<PersistentAgentAvatar, "emoji" | "sprite">,
): PersistentAgentSprite {
  if (avatar.sprite !== undefined) return avatar.sprite;
  return EMOJI_TO_SPRITE[avatar.emoji] ?? "kevin";
}

export function agentSpriteActivity(
  status: ReturnType<typeof agentLiveStatus>,
): AgentSpriteActivity {
  switch (status) {
    case "paused":
      return "detached";
    case "needs-you":
      return "waiting";
    case "working":
      return "coding";
    case "idle":
      return "idle";
  }
}

export function AgentSprite({
  sprite,
  size = 24,
  activity = "idle",
  className,
}: {
  readonly sprite: PersistentAgentSprite;
  readonly size?: number;
  readonly activity?: AgentSpriteActivity;
  readonly className?: string;
}) {
  const bodyRects = COMPILED_SPRITES[sprite];
  const propRects = COMPILED_ACTIVITY_PROPS[activity];
  const viewBox = activity === "idle" ? "-1 -1 18 18" : "-2 -2 20 20";

  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      data-sprite={sprite}
      data-activity={activity}
      className={cn("inline-block shrink-0 overflow-visible", className)}
    >
      <g>
        {bodyRects.map((rect) => (
          <rect
            key={rect.id}
            x={rect.x}
            y={rect.y}
            width={rect.width}
            height={1}
            fill={rect.fill}
          />
        ))}
      </g>
      {propRects.length > 0 ? (
        <g>
          {propRects.map((rect) => (
            <rect
              key={rect.id}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={1}
              fill={rect.fill}
            />
          ))}
        </g>
      ) : null}
    </svg>
  );
}
