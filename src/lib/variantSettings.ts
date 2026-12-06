// Per-variant settings, as data: each setting has a plain-words label,
// its choices, how to read it from a config and how to write it back.
// The settings panel renders whatever list a variant has here; changing
// any setting starts a new game with it. `main` settings are the ones
// Buster's brief lists for that variant; `more` are the rest of the
// family's knobs, behind "More options".
//
// Variants with no entry (Standard, Trail classic) keep the original
// settings panel.

import { pitTrailConfig, pitTrailProblem } from "@/lib/engine";
import type { GameConfig, PitTrailParams } from "@/lib/engine";
import type { CoronaConfig } from "@/lib/corona";
import type { SetupConfig, VariantId } from "./variants";

export type SettingValue = string | number | boolean;

export interface SettingDef {
  id: string;
  label: string;
  help?: string;
  options: { value: SettingValue; label: string }[];
  get: (c: SetupConfig) => SettingValue;
  set: (c: SetupConfig, v: SettingValue) => SetupConfig;
  /** Why a choice can't be picked with the rest of the setup, or null. */
  blocked?: (c: SetupConfig, v: SettingValue) => string | null;
  /** A warning to show while the current value is chosen. */
  warn?: (c: SetupConfig) => string | null;
}

export interface VariantSettings {
  main: SettingDef[];
  more: SettingDef[];
}

const onOff = [
  { value: true, label: "On" },
  { value: false, label: "Off" },
];

// ---------- Promotion family (Promotion v1, D2, Island + Slide) ----------

const g = (c: SetupConfig) => c as GameConfig;

/** Starts hold 6 x ring hexes: clamp pieces so the board always builds. */
function fitPieces(c: GameConfig): GameConfig {
  const closer = c.closerStarts ?? !!c.islandMode;
  const max = 6 * (closer ? c.boardRadius - 1 : c.boardRadius);
  return { ...c, piecesPerPlayer: Math.max(1, Math.min(c.piecesPerPlayer, max)) };
}

const side: SettingDef = {
  id: "side",
  label: "Board side",
  help: "Hexes along each edge.",
  options: [6, 7, 8].map((v) => ({ value: v, label: String(v) })),
  get: (c) => g(c).boardRadius + 1,
  set: (c, v) => fitPieces({ ...g(c), boardRadius: Number(v) - 1 }),
};
const pieces: SettingDef = {
  id: "pieces",
  label: "Pieces per side",
  options: [5, 6, 7, 8].map((v) => ({ value: v, label: String(v) })),
  get: (c) => g(c).piecesPerPlayer,
  set: (c, v) => fitPieces({ ...g(c), piecesPerPlayer: Number(v) }),
};
const soldierAt: SettingDef = {
  id: "soldierAt",
  label: "Power for Soldier",
  options: [3, 4, 5].map((v) => ({ value: v, label: String(v) })),
  get: (c) => g(c).promotionSoldierAt ?? 4,
  set: (c, v) => ({ ...g(c), promotionSoldierAt: Number(v) }),
  blocked: (c, v) => (Number(v) >= (g(c).promotionChampionAt ?? 8) ? "Soldier must stay below Champion" : null),
};
const championAt: SettingDef = {
  id: "championAt",
  label: "Power for Champion",
  options: [6, 8, 10].map((v) => ({ value: v, label: String(v) })),
  get: (c) => g(c).promotionChampionAt ?? 8,
  set: (c, v) => ({ ...g(c), promotionChampionAt: Number(v) }),
  blocked: (c, v) => (Number(v) <= (g(c).promotionSoldierAt ?? 4) ? "Champion must stay above Soldier" : null),
};
const growth: SettingDef = {
  id: "growth",
  label: "Power per round at home",
  options: [1, 2].map((v) => ({ value: v, label: `+${v}` })),
  get: (c) => g(c).promotionGrowthPerRound ?? 1,
  set: (c, v) => ({ ...g(c), promotionGrowthPerRound: Number(v) }),
};
const charge: SettingDef = {
  id: "charge",
  label: "Charge (move straight, then shove)",
  options: onOff,
  get: (c) => g(c).promotionChargeEnabled !== false,
  set: (c, v) => ({ ...g(c), promotionChargeEnabled: !!v }),
};
const landing: SettingDef = {
  id: "landing",
  label: "Capture by landing on an enemy",
  options: onOff,
  get: (c) => g(c).promotionLandingEnabled !== false,
  set: (c, v) => ({ ...g(c), promotionLandingEnabled: !!v }),
  warn: (c) => (g(c).promotionLandingEnabled === false ? "Landing off reproduces the old stall, by design." : null),
};
const quiet: SettingDef = {
  id: "quiet",
  label: "Draw after rounds with no capture",
  options: [30, 50, 100].map((v) => ({ value: v, label: String(v) })),
  get: (c) => g(c).promotionStalemateRounds ?? 50,
  set: (c, v) => ({ ...g(c), promotionStalemateRounds: Number(v) }),
};
const closerStarts: SettingDef = {
  id: "closer",
  label: "Closer starts (one ring in from the edge)",
  options: onOff,
  get: (c) => g(c).closerStarts ?? !!g(c).islandMode,
  set: (c, v) => fitPieces({ ...g(c), closerStarts: !!v }),
};
const invasion: SettingDef = {
  id: "invasion",
  label: "Invasion ring (Pawn on the enemy's outer ring → Soldier)",
  help: "Off: ranks grow at home as in Promotion v1.",
  options: onOff,
  get: (c) => !!g(c).invasionRing,
  set: (c, v) => ({ ...g(c), invasionRing: !!v }),
};
const islandRing: SettingDef = {
  id: "island",
  label: "Island ring (Pawn on the gold ring → Soldier)",
  help: "Off: plain D2 — Pawns promote by invasion instead.",
  options: onOff,
  get: (c) => g(c).islandRing !== false,
  set: (c, v) => ({ ...g(c), islandRing: !!v, invasionRing: !v }),
};
const slide: SettingDef = {
  id: "slide",
  label: "Slide for Soldiers and Champions",
  options: onOff,
  get: (c) => g(c).slideEnabled !== false,
  set: (c, v) => ({ ...g(c), slideEnabled: !!v, slideKill: v ? g(c).slideKill : false }),
};
const slideKill: SettingDef = {
  id: "slideKill",
  label: "Slide-kill (a slide captures the enemy it reaches)",
  help: "Comparison only. Default off.",
  options: [
    { value: false, label: "Off" },
    { value: true, label: "On" },
  ],
  get: (c) => !!g(c).slideKill,
  set: (c, v) => ({ ...g(c), slideKill: !!v }),
  blocked: (c, v) => (v && g(c).slideEnabled === false ? "turn Slide on first" : null),
  warn: (c) =>
    g(c).slideKill ? "Slide-kill is ON — comparison only. Sims: 46.7% blowouts with it, 16.7% without." : null,
};

// ---------- Pit Trail family ----------

const pt = (c: SetupConfig) => g(c).pitTrail as PitTrailParams;
function ptSetting(
  id: keyof PitTrailParams,
  label: string,
  options: { value: SettingValue; label: string }[],
  help?: string
): SettingDef {
  return {
    id,
    label,
    help,
    options,
    get: (c) => pt(c)[id] as SettingValue,
    set: (c, v) => pitTrailConfig({ ...pt(c), [id]: v }),
    blocked: (c, v) => pitTrailProblem({ ...pt(c), [id]: v }),
  };
}

const ptSide = ptSetting("side", "Board side", [4, 5, 6, 7].map((v) => ({ value: v, label: String(v) })), "Hexes along each edge.");
const ptPit = ptSetting("pit", "Pit at the start", [
  { value: 0, label: "None" },
  { value: 1, label: "1 hex" },
  { value: 7, label: "7 hexes" },
  { value: 19, label: "19 hexes" },
]);
const ptSafe = ptSetting(
  "safe",
  "Safe hexes (never fall)",
  [
    { value: "none", label: "None" },
    { value: "centre", label: "Centre only" },
    { value: "six", label: "6 on ring 2" },
    { value: "ring1", label: "Ring 1 (6)" },
    { value: "ring2", label: "Ring 2 (12)" },
    { value: "ring3", label: "Ring 3 (18)" },
  ],
  "Ring n = the hexes n steps from the centre. “6 on ring 2” = its six corner hexes."
);
const ptPieces = ptSetting("piecesPerSide", "Pieces per side", [2, 3, 4].map((v) => ({ value: v, label: String(v) })));
const ptSet: SettingDef = {
  id: "pieceSet",
  label: "Pieces",
  options: [
    { value: "asym", label: "Scout 1 · Runner 2 · Strider 3" },
    { value: "1", label: "All Scouts (1)" },
    { value: "2", label: "All Runners (2)" },
    { value: "3", label: "All Striders (3)" },
    { value: "4", label: "All move 4" },
  ],
  get: (c) => (pt(c).pieceSet === "asym" ? "asym" : String(pt(c).moveLen)),
  set: (c, v) =>
    pitTrailConfig(
      v === "asym"
        ? { ...pt(c), pieceSet: "asym", piecesPerSide: 3, upTo: false }
        : { ...pt(c), pieceSet: "uniform", moveLen: Number(v) }
    ),
  blocked: (c, v) =>
    pitTrailProblem(v === "asym" ? { ...pt(c), pieceSet: "asym", piecesPerSide: 3 } : { ...pt(c), pieceSet: "uniform", moveLen: Number(v) }),
};
const ptUpTo: SettingDef = {
  ...ptSetting("upTo", "Move", [
    { value: false, label: "Exactly the number" },
    { value: true, label: "Up to the number" },
  ]),
  blocked: (c, v) => (v && pt(c).pieceSet === "asym" ? "Scout / Runner / Strider always move exactly" : null),
};
const ptStarts = ptSetting("starts", "Start positions", [
  { value: "alternating", label: "Round the edge, alternating" },
  { value: "split", label: "Top vs bottom corners" },
]);
const ptBan: SettingDef = {
  ...ptSetting("safeToSafeBan", "Founder's rule (no Safe-to-Safe move)", onOff),
  warn: (c) =>
    pt(c).safe !== "none" && !pt(c).safeToSafeBan && (pt(c).safe === "ring1" || pt(c).safe === "ring2" || pt(c).safe === "ring3")
      ? "Without the ban a Safe ring is a racetrack (sims: 32–100% draws)."
      : null,
};
const ptDraw = ptSetting("drawPlies", "Draw after plies with no new trap", [
  { value: 50, label: "50" },
  { value: 0, label: "Never" },
]);

// ---------- Corona ----------

const co = (c: SetupConfig) => c as CoronaConfig;
const coronaSize: SettingDef = {
  id: "radius",
  label: "Board size",
  options: [
    { value: 3, label: "R3 · side 4" },
    { value: 4, label: "R4 · side 5" },
    { value: 5, label: "R5 · side 6" },
    { value: 6, label: "R6 · side 7" },
  ],
  get: (c) => co(c).radius,
  set: (c, v) => ({ ...co(c), radius: Number(v) as CoronaConfig["radius"] }),
};
const coronaPit: SettingDef = {
  id: "pit",
  label: "Pit",
  options: [
    { value: "large", label: "7 hexes" },
    { value: "small", label: "1 hex" },
    { value: "none", label: "Off" },
  ],
  get: (c) => co(c).pit,
  set: (c, v) => ({ ...co(c), pit: v as CoronaConfig["pit"] }),
};
const coronaTies: SettingDef = {
  id: "ties",
  label: "Equal disc count at the end",
  options: [
    { value: "second", label: "Second player wins" },
    { value: "draw", label: "Draw" },
  ],
  get: (c) => co(c).ties,
  set: (c, v) => ({ ...co(c), ties: v as CoronaConfig["ties"] }),
};

// ---------- per variant ----------

const pitTrailAll = [ptSide, ptPit, ptSafe, ptPieces, ptSet, ptUpTo, ptStarts, ptBan, ptDraw];
const pitTrail = (main: SettingDef[]): VariantSettings => ({
  main,
  more: pitTrailAll.filter((s) => !main.includes(s)),
});

export const VARIANT_SETTINGS: Partial<Record<VariantId, VariantSettings>> = {
  promotion: { main: [side, pieces, soldierAt, championAt, growth, charge, landing], more: [quiet] },
  d2: { main: [side, pieces, invasion, closerStarts], more: [charge, landing, quiet, soldierAt, championAt, growth] },
  island: { main: [islandRing, slide, slideKill, side], more: [pieces, closerStarts, charge, landing, quiet] },
  corona: { main: [coronaSize, coronaPit], more: [coronaTies] },
  "pit-trail": pitTrail([ptSide, ptPit, ptPieces, ptSet, ptUpTo]),
  "asym-safe": pitTrail([ptSide, ptPit, ptSafe, ptSet]),
  runners: pitTrail([ptSide, ptPit, ptSafe, ptSet]),
  "safe-ring": pitTrail([ptSafe, ptPit, ptBan]),
};

export const settingsOf = (v: VariantId) => VARIANT_SETTINGS[v];

/** Settings that differ from the variant's default, as "Label: choice". */
export function changedSettings(v: VariantId, config: SetupConfig, defaults: SetupConfig): string[] {
  const s = settingsOf(v);
  if (!s) return [];
  return [...s.main, ...s.more]
    .filter((d) => d.get(config) !== d.get(defaults))
    .map((d) => `${d.label}: ${d.options.find((o) => o.value === d.get(config))?.label ?? String(d.get(config))}`);
}

/** One line of the main settings, for setup lists. */
export function settingsSummary(v: VariantId, config: SetupConfig): string | null {
  const s = settingsOf(v);
  if (!s) return null;
  return s.main
    .map((d) => {
      const label = d.options.find((o) => o.value === d.get(config))?.label ?? String(d.get(config));
      return `${d.label.replace(/ \(.*\)$/, "")}: ${label}`;
    })
    .join(" · ");
}
