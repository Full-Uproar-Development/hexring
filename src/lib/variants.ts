// The variant registry: every Hex Ring candidate the app can switch to,
// with its pitch, rules, sim numbers, status and default setup, plus
// persistence for the last setup used per variant and named setups.
//
// Adding a variant = one VARIANTS entry, one DEFAULT_CONFIGS entry and
// (for its settings panel) one entry in variantSettings.ts. Movement
// variants all run on the one engine (src/lib/engine) and the one board
// (HexBoard); Corona is a placement game with its own small engine.
//
// Sim numbers are quoted exactly from Buster's brief (2026-12). Do not
// edit them by hand: ask Buster for new ones.

import {
  D2_CONFIG,
  DEFAULT_CONFIG,
  Game,
  ISLAND_CONFIG,
  PIT_TRAIL_ASYM_SAFE,
  PIT_TRAIL_RUNNERS,
  PIT_TRAIL_SAFE_RING,
  PIT_TRAIL_V1,
  PROMOTION_CONFIG,
  TRAIL_CONFIG,
  pitTrailConfig,
} from "@/lib/engine";
import type { GameConfig, PitTrailParams } from "@/lib/engine";
import { CORONA_DEFAULTS, normalizeCoronaConfig } from "@/lib/corona";
import type { CoronaConfig } from "@/lib/corona";

export type MovementVariant =
  | "promotion"
  | "d2"
  | "island"
  | "pit-trail"
  | "asym-safe"
  | "runners"
  | "safe-ring"
  | "standard"
  | "trail";
/** Variants that can be played (and so have setups). */
export type VariantId = MovementVariant | "corona";
/** Variants listed for completeness whose rules haven't arrived yet. */
export type PendingId = "ember" | "lantern";
export type ShownId = VariantId | PendingId;

export type FamilyId = "promotion" | "story" | "placement" | "pit-trail" | "classic";

export interface FamilyInfo {
  id: FamilyId;
  name: string;
  /** Accent colour for the family's chips and the current-variant banner. */
  accent: string;
}

export const FAMILIES: FamilyInfo[] = [
  { id: "promotion", name: "Promotion", accent: "#f2c744" },
  { id: "story", name: "Story", accent: "#ff9b54" },
  { id: "placement", name: "Placement", accent: "#b48cff" },
  { id: "pit-trail", name: "Pit Trail", accent: "#3ddc97" },
  { id: "classic", name: "Classic", accent: "#9aa3b5" },
];
export const familyInfo = (id: FamilyId) => FAMILIES.find((f) => f.id === id)!;

export type StatusTone = "lead" | "control" | "compare" | "candidate" | "base" | "pending" | "classic";

export interface VariantInfo {
  id: ShownId;
  /** Number in Buster's registry brief (classic variants have none). */
  number?: number;
  name: string;
  family: FamilyId;
  kind: "movement" | "corona" | "pending";
  status: { label: string; tone: StatusTone };
  /** One sentence, shown under the name. */
  pitch: string;
  /** Full rules for the current setup, for the How to play panel. */
  rules: (config: SetupConfig | null) => string[];
  /** Sim numbers, quoted exactly; shown in small print. */
  sims: string[];
  /** Where the variant stands (from the brief). */
  statusNote?: string;
  /** The open question this playtest should answer, shown on screen. */
  playtest?: string;
  isNew?: boolean;
}

// ---------- rules text ----------

const promo = (c: SetupConfig | null) => (c ?? PROMOTION_CONFIG) as GameConfig;
const pit = (c: SetupConfig | null) => ((c as GameConfig | null)?.pitTrail ?? PIT_TRAIL_V1) as PitTrailParams;

function combatRules(c: GameConfig): string[] {
  const landing = c.promotionLandingEnabled !== false;
  const charge = c.promotionChargeEnabled !== false;
  const extras = [charge ? "charge (move straight, then shove the enemy just past where they stop)" : "", landing ? "capture by landing on an enemy" : ""]
    .filter(Boolean)
    .join(" and ");
  return [
    `Pawns move 1 and push only. Soldiers walk up to 2, Champions up to 3${extras ? `; both can also ${extras}` : ""}.`,
    "A push or charge that shoves an enemy into the Pit or off the board destroys it. Nothing may enter the Pit.",
    `Destroy every enemy token to win. ${c.promotionStalemateRounds ?? 50} rounds in a row with no capture is a draw.`,
    "Tapping a hex where several actions are possible takes the strongest: capture, then charge, then push, then move.",
  ];
}

function pitTrailRules(p: PitTrailParams): string[] {
  const pitText = p.pit === 0 ? "no Pit at the start" : `a central Pit of ${p.pit} hex${p.pit === 1 ? "" : "es"}`;
  const safeText: Record<PitTrailParams["safe"], string> = {
    none: "",
    centre: "The centre hex is SAFE (green): it never becomes a Pit.",
    six: "Six SAFE hexes (green) on the ring two steps from the centre never become Pits.",
    ring1: "The 6 hexes around the centre are SAFE (green): they never become Pits.",
    ring2: "The 12 hexes two steps from the centre are SAFE (green): they never become Pits.",
    ring3: "The 18 hexes three steps from the centre are SAFE (green): they never become Pits.",
  };
  const pieces =
    p.pieceSet === "asym"
      ? "Each side has a Scout (1), a Runner (2) and a Strider (3): the number on a piece is how far it moves."
      : `Every piece moves ${p.upTo ? "up to" : "exactly"} ${p.moveLen}${p.upTo ? "" : " (the number on the piece)"}.`;
  const starts =
    p.starts === "split"
      ? `${p.piecesPerSide} pieces a side: Blue on the top corners, Red on the bottom corners.`
      : `${p.piecesPerSide} pieces a side, spread round the edge with the colours alternating.`;
  return [
    `Board: side ${p.side}, ${pitText}. ${starts}`,
    pieces,
    `On your turn move ONE piece ${p.pieceSet === "asym" ? "exactly its number of" : p.upTo ? `up to ${p.moveLen}` : `exactly ${p.moveLen}`} step${p.pieceSet === "uniform" && p.moveLen === 1 && !p.upTo ? "" : "s"} from hex to hex. You may turn, but you may not visit a hex twice, pass through or land on any piece, or enter a Pit.`,
    `The hex the piece leaves becomes a Pit (✕)${p.safe !== "none" ? " — unless it is Safe" : ""}. There are no captures.`,
    ...(safeText[p.safe] ? [safeText[p.safe]] : []),
    ...(p.safeToSafeBan && p.safe !== "none"
      ? ["Founder's rule: you may not start and end a turn on Safe. A move from Safe must end off Safe; a piece on Safe with no off-Safe move is trapped."]
      : []),
    "A piece with no legal move is trapped (red dashed ring). When none of your pieces can move at the start of your turn, you lose at once.",
    ...(p.drawPlies > 0 ? [`Draw: ${p.drawPlies} plies in a row in which no piece becomes trapped for the first time.`] : []),
  ];
}

// ---------- the registry ----------

export const VARIANTS: VariantInfo[] = [
  {
    id: "promotion",
    number: 1,
    name: "Promotion v1",
    family: "promotion",
    kind: "movement",
    status: { label: "Comparison", tone: "compare" },
    pitch: "Stay home and grow, then strike.",
    rules: (cfg) => {
      const c = promo(cfg);
      return [
        `Board: side ${c.boardRadius + 1}, with the Pit (7 hexes) in the centre. ${c.piecesPerPlayer} tokens a side, all Pawns, on the outer ring.`,
        `A token that ends a round on its own half (Red: right, Blue: left; the centre column is neither) gains ${c.promotionGrowthPerRound ?? 1} power: the gold ring fills.`,
        `${c.promotionSoldierAt ?? 4} power = Soldier (S). ${c.promotionChampionAt ?? 8} power = Champion (C). Promotion is permanent.`,
        ...combatRules(c),
      ];
    },
    sims: ["side 6, 0% draws, 20.6 rounds, 9.3 captures/game, first player 53.3%."],
    statusNote: "Played by Shawn, felt “a little awkward” — kept for comparison, not as the lead.",
  },
  {
    id: "d2",
    number: 2,
    name: "D2 · Invasion",
    family: "promotion",
    kind: "movement",
    status: { label: "Control", tone: "control" },
    pitch: "Invade their home ring and you promote.",
    rules: (cfg) => {
      const c = promo(cfg ?? D2_CONFIG);
      const closer = c.closerStarts ?? !!c.islandMode;
      return [
        `Board: side ${c.boardRadius + 1}, with the Pit (7 hexes) in the centre. ${c.piecesPerPlayer} tokens a side, all Pawns, ${closer ? "one ring in from the edge" : "on the outer ring"}.`,
        ...(c.invasionRing
          ? [
              "Invasion ring: a Pawn that ends its move on the enemy's outer ring — the edge hexes on the enemy's half, outlined in your colour — becomes a Soldier at once.",
              "A Soldier that captures while on the enemy half (it started or ended the move there) becomes a Champion at once.",
            ]
          : [
              `Invasion ring OFF: ranks grow as in Promotion v1 — end a round on your own half for power; ${c.promotionSoldierAt ?? 4} = Soldier, ${c.promotionChampionAt ?? 8} = Champion.`,
            ]),
        ...combatRules(c),
      ];
    },
    sims: ["0% draws, 50/50, 15.5 rounds, 9.2 captures, first capture 6.5."],
    statusNote:
      "Mechanics leader, FAILS the story test — “my half / their home ring” is an invisible line. Kept as the control. (This build outlines the ring and shades the halves so you can see it.)",
  },
  {
    id: "island",
    number: 3,
    name: "Island + Slide",
    family: "promotion",
    kind: "movement",
    status: { label: "Lead", tone: "lead" },
    pitch: "Step onto the island ring and you promote. Promoted pieces slide in straight lines.",
    rules: (cfg) => {
      const c = promo(cfg ?? ISLAND_CONFIG);
      const island = c.islandRing !== false;
      const slide = c.slideEnabled !== false;
      const closer = c.closerStarts ?? !!c.islandMode;
      return [
        `Board: side ${c.boardRadius + 1}, with the Pit (7 hexes) in the centre.${island ? " The island ring is the ring of hexes around the Pit, in gold." : ""} ${c.piecesPerPlayer} tokens a side, all Pawns, ${closer ? "one ring in from the edge" : "on the outer ring"}.`,
        island
          ? "Pawn → Soldier: end a move on the gold island ring."
          : "Island ring OFF: Pawns promote by invasion instead, as in D2 — end a move on the enemy's outer ring (outlined in your colour).",
        island
          ? "Soldier → Champion: capture while on the enemy half (the move started or ended there), or capture from the island ring."
          : "Soldier → Champion: capture while on the enemy half (the move started or ended there).",
        ...(slide
          ? [
              "Slide (Soldiers and Champions only): instead of walking, slide in a straight line until the next hex is the board edge, the Pit or another piece.",
              c.slideKill
                ? "SLIDE-KILL IS ON (comparison only): a slide that reaches an enemy lands on it and captures it."
                : "A slide is movement ONLY — it never captures. Capture by landing (walking), push or charge. Pawns never slide.",
            ]
          : ["Slide is OFF."]),
        ...combatRules(c),
      ];
    },
    sims: [
      "With slide-kill: 0% draws, P0 45.0%, 11.4 rounds, 8.9 captures, first promotion 2.0, slide 39.6% of actions.",
      "With NO slide-kill: P0 48.3%, 12.6 rounds, 10.2 captures, blowouts 46.7% → 16.7%, comebacks 25% → 43.8%.",
    ],
    statusNote: "Lead D2 variant.",
    playtest:
      "Tier 2 still uses “enemy half” — a line you can only see as the board shading (Red's enemy half is the blue left side). Does it read at the table? The rule is unchanged on purpose.",
    isNew: true,
  },
  {
    id: "ember",
    number: 4,
    name: "Ember",
    family: "story",
    kind: "pending",
    status: { label: "Needs rules", tone: "pending" },
    pitch: "Carry the living ember home.",
    rules: () => [
      "From the brief so far: side 6 board with the central Pit; one ember token starts in the centre and crawls toward the nearest piece. Win by carrying the ember home.",
      "How the ember moves, how it is carried and how “home” scores are in story_sweep_v2_design_note.md, which this build doesn't have. Not guessed.",
    ],
    sims: [
      "v2 (crawl bug): 0% draws, 17.0 rounds, P0 41.7%.",
      "Caveat: the v2 sims were measured with the ember NEVER crawling (a bug, fixed Nov 30) — with the crawl working, 1-ply Ember flips to P0 100%.",
      "Current numbers: — (left blank for the playtest).",
    ],
    statusNote: "Top story candidate, needs the crawl counterweights tested before it is the lead.",
  },
  {
    id: "lantern",
    number: 5,
    name: "Lantern",
    family: "story",
    kind: "pending",
    status: { label: "Needs rules", tone: "pending" },
    pitch: "Light is speed.",
    rules: () => [
      "From the brief so far: side 6 board with the central Pit; one lantern token; pieces near the light move 2.",
      "The full rules are in story_sweep_v2_design_note.md, which this build doesn't have. Not guessed.",
    ],
    sims: ["0% draws, 22.1 rounds, P0 8.3% (P1 wins 91.7% — try the lantern starting toward P0 as a setting)."],
    statusNote: "Novel, but badly skewed — keep it for comparison.",
  },
  {
    id: "corona",
    number: 6,
    name: "Corona",
    family: "placement",
    kind: "corona",
    status: { label: "Candidate", tone: "candidate" },
    pitch: "Place a disc. When its ring closes, the majority around it decides its colour.",
    rules: (cfg) => {
      const c = (cfg ?? CORONA_DEFAULTS) as CoronaConfig;
      return [
        "On your turn place ONE two-sided disc of your colour on ANY empty cell.",
        "A disc's ring is the playable cells around it: 6 inside the board, 3–4 on the rim, 5 beside the Pit (the Pit and the edge don't count).",
        "When the last empty cell around a disc is filled, its ring closes and it flips to whichever colour holds the majority around it; a tie leaves it alone — including the disc just placed, if it went into a fully surrounded hole.",
        "Each disc is judged ONCE, at the moment its ring closes, then crowned (gold) and never changes. NOTHING cascades: all rings that close on one placement are judged together, from the colours before any flip.",
        "An orange glow marks a disc whose ring has ONE empty cell left — about to close — and an orange dot marks the cell that closes it.",
        `When the board is full, most discs wins. ${c.ties === "second" ? "Ties go to the second player." : "A tie is a draw."}`,
      ];
    },
    sims: [
      "R5, first player 36.7%, second 63.3%, tied counts 5%, 84 rounds, 30.9 flips/game, first flip move ~12 (clean play).",
      "R3: 30 moves, first player ~54%, ~11 of 30 discs flip.",
    ],
    statusNote:
      "Real resolving game, real skill gradient, no focal tension, not the flagship — a slow placement game for Go / Othello-endgame players.",
    isNew: true,
  },
  {
    id: "pit-trail",
    number: 7,
    name: "Pit Trail v1",
    family: "pit-trail",
    kind: "movement",
    status: { label: "Base", tone: "base" },
    pitch: "Move 3, the ground behind you falls away. Trap them so they can't move.",
    rules: (c) => pitTrailRules(pit(c)),
    sims: ["side 5, ~13 rounds, P0 45.0% pooled. Side 6 (as first played): ~21 rounds, too long."],
    statusNote: "Playable, but endings feel random / close — winner often has 0 mobile pieces too. Keep it as the base.",
    isNew: true,
  },
  {
    id: "asym-safe",
    number: 8,
    name: "Pit Trail · Asym + Safe",
    family: "pit-trail",
    kind: "movement",
    status: { label: "Lead", tone: "lead" },
    pitch: "Move your piece its number, the ground behind you falls away. Get to safe ground — trap them so they can't move.",
    rules: (c) => pitTrailRules(pit(c)),
    sims: [
      "side 5, winner-0-mobile 3.3% (vs 35% control), winner-≥2-mobile 51.7%, visible-trap 86.7%, ~20 rounds, P0 61.7% single-seed (re-run before quoting as a skew).",
    ],
    statusNote: "Best Pit Trail yet on visibility. Lead Pit Trail variant for playtesting.",
    isNew: true,
  },
  {
    id: "runners",
    number: 9,
    name: "Pit Trail · Gary's Runners",
    family: "pit-trail",
    kind: "movement",
    status: { label: "Candidate", tone: "candidate" },
    pitch: "Move 2, the ground behind you falls away. The centre never falls — trap them so they can't move.",
    rules: (c) => pitTrailRules(pit(c)),
    sims: [
      "side 6, P0 53.3% pooled (closest to 50/50 of any Pit Trail variant), 50.4 plies (~25 rounds), first trap 37.6, winner-0 15.0%, visible-trap 83.3%, greedy-beats-random 93/87% (steepest 1-ply ladder yet).",
      "Caveat: the centre safe tile is NOT load-bearing vs no-safe — the drivers are all-Runners + no Pit + side 6.",
    ],
    statusNote: "Gary's variant. Ranked second behind ASYM+SAFE. Worth playtesting.",
    isNew: true,
  },
  {
    id: "safe-ring",
    number: 10,
    name: "Pit Trail · Safe Ring",
    family: "pit-trail",
    kind: "movement",
    status: { label: "Candidate", tone: "candidate" },
    pitch:
      "Move 2, the ground behind you falls away. The ring around the Pit never falls — but you can't start and end a turn on it. Trap them so they can't move.",
    rules: (c) => pitTrailRules(pit(c)),
    sims: [
      "P0 48.3% pooled, 0% draws, 47.8 plies, first trap 33.1, winner-0 13.3%, visible-trap 90.0% (best in the whole Pit Trail battery).",
    ],
    statusNote: "Best Gary variation. Best balance and best visible-trap in the battery. Cost: 47.8 plies.",
    isNew: true,
  },
  {
    id: "standard",
    name: "Standard",
    family: "classic",
    kind: "movement",
    status: { label: "Classic", tone: "classic" },
    pitch: "Push, jump and chain-capture around the killbox.",
    rules: () => [
      "Move a piece one hex, push an adjacent enemy, or jump a piece; jumping an enemy captures it and jumps can chain.",
      "A piece pushed or moved into the killbox (centre) or off the board is lost. Fortress hexes can't be pushed from.",
      "The win condition and every rule toggle are in Settings below.",
    ],
    sims: [],
  },
  {
    id: "trail",
    name: "Trail (classic)",
    family: "classic",
    kind: "movement",
    status: { label: "Classic", tone: "classic" },
    pitch: "Every hex you leave dies. Run out of moves and you lose.",
    rules: () => [
      "Move one of your pieces up to 2 hexes through empty hexes. The hex it leaves dies forever (✕). Pits can't be entered.",
      "No captures. Start your turn with no legal move and you lose.",
      "Fair Start: the second player's first move can't be the mirror image of the first player's.",
    ],
    sims: [],
  },
];

export const variantInfo = (id: ShownId) => VARIANTS.find((v) => v.id === id)!;
export const isPlayable = (id: ShownId): id is VariantId => variantInfo(id).kind !== "pending";

export type VariantConfigs = Record<MovementVariant, GameConfig> & { corona: CoronaConfig };
export type SetupConfig = GameConfig | CoronaConfig;

const tag = (variant: MovementVariant, config: GameConfig): GameConfig => ({ ...config, variant });

export const DEFAULT_CONFIGS: VariantConfigs = {
  promotion: tag("promotion", PROMOTION_CONFIG),
  d2: tag("d2", D2_CONFIG),
  island: tag("island", ISLAND_CONFIG),
  "pit-trail": tag("pit-trail", pitTrailConfig(PIT_TRAIL_V1)),
  "asym-safe": tag("asym-safe", pitTrailConfig(PIT_TRAIL_ASYM_SAFE)),
  runners: tag("runners", pitTrailConfig(PIT_TRAIL_RUNNERS)),
  "safe-ring": tag("safe-ring", pitTrailConfig(PIT_TRAIL_SAFE_RING)),
  standard: tag("standard", DEFAULT_CONFIG),
  trail: tag("trail", TRAIL_CONFIG),
  corona: CORONA_DEFAULTS,
};

/** Give a movement config its variant tag (configs from the old settings panel lack it). */
export const tagConfig = tag;

/** Which variant an untagged config (saved before the registry) belongs to. */
export function variantOfGameConfig(c: GameConfig): MovementVariant {
  if (c.variant && VARIANTS.some((v) => v.id === c.variant && v.kind === "movement")) return c.variant as MovementVariant;
  if (c.promotionMode) return c.islandMode ? (c.islandRing === false && c.invasionRing ? "d2" : "island") : "promotion";
  return c.trailMode ? (c.pitTrail ? "pit-trail" : "trail") : "standard";
}

/**
 * Fill in fields added since a setup was saved and check it still builds.
 * Returns null for a setup that belongs to another variant or that the
 * engine rejects.
 */
export function normalizeSetup<V extends VariantId>(variant: V, raw: unknown): VariantConfigs[V] | null {
  if (!raw || typeof raw !== "object") return null;
  if (variant === "corona") return normalizeCoronaConfig(raw) as VariantConfigs[V];
  const v = variant as MovementVariant;
  const saved = raw as Partial<GameConfig>;
  if (variantOfGameConfig({ ...DEFAULT_CONFIG, ...saved }) !== v) return null;
  let config: GameConfig;
  try {
    // Pit Trail boards are rebuilt from their parameters.
    const base = DEFAULT_CONFIGS[v];
    config = base.pitTrail
      ? pitTrailConfig({ ...base.pitTrail, ...(saved.pitTrail ?? {}) })
      : { ...base, ...saved };
    config = tag(v, config);
    new Game(config);
  } catch {
    return null;
  }
  return config as VariantConfigs[V];
}

export const sameSetup = (a: SetupConfig, b: SetupConfig) => JSON.stringify(a) === JSON.stringify(b);

// ---------- persistence ----------

const APP_KEY = "hexring-app";
const SETUPS_KEY = "hexring-setups";
const LEGACY_KEY = "hexring-settings";

export interface AppState {
  active: ShownId;
  configs: VariantConfigs;
  /** Name of the saved setup each variant's current setup came from. */
  names: Partial<Record<VariantId, string>>;
}

export interface SavedSetup {
  id: string;
  name: string;
  variant: VariantId;
  config: SetupConfig;
  savedAt: number;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the app still works for this visit */
  }
}

const isShown = (v: unknown): v is ShownId => VARIANTS.some((x) => x.id === v);
const isVariant = (v: unknown): v is VariantId => isShown(v) && isPlayable(v);
const PLAYABLE = VARIANTS.filter((v) => v.kind !== "pending").map((v) => v.id as VariantId);

export function loadAppState(): AppState {
  const configs: VariantConfigs = { ...DEFAULT_CONFIGS };
  const set = (v: VariantId, c: SetupConfig) => ((configs as unknown as Record<VariantId, SetupConfig>)[v] = c);
  const saved = read<Partial<AppState>>(APP_KEY);
  if (saved) {
    for (const v of PLAYABLE) {
      const c = normalizeSetup(v, saved.configs?.[v]);
      if (c) set(v, c);
    }
    return {
      active: isShown(saved.active) ? saved.active : "island",
      configs,
      names: saved.names ?? {},
    };
  }
  // First visit since variants got tabs: carry over the single config the
  // older page remembered, under whichever variant it belongs to.
  const legacy = read<{ config?: Partial<GameConfig> }>(LEGACY_KEY);
  if (legacy?.config) {
    const v = variantOfGameConfig({ ...DEFAULT_CONFIG, ...legacy.config });
    const c = normalizeSetup(v, legacy.config);
    if (c) {
      set(v, c);
      return { active: v, configs, names: {} };
    }
  }
  return { active: "island", configs, names: {} };
}

export const saveAppState = (s: AppState) => write(APP_KEY, s);

export function loadSetups(): SavedSetup[] {
  const list = read<SavedSetup[]>(SETUPS_KEY);
  if (!Array.isArray(list)) return [];
  return list.flatMap((s) => {
    if (!isVariant(s?.variant) || typeof s.name !== "string") return [];
    const config = normalizeSetup(s.variant, s.config);
    return config ? [{ ...s, config }] : [];
  });
}

export const saveSetups = (list: SavedSetup[]) => write(SETUPS_KEY, list);

// ---------- sharing ----------

/** A setup as text someone can paste into their own copy of the app. */
export function setupCode(name: string, variant: VariantId, config: SetupConfig): string {
  return JSON.stringify({ hexringSetup: 1, name, variant, config });
}

export function parseSetupCode(
  text: string
): { name: string; variant: VariantId; config: SetupConfig } | { error: string } {
  let data: { hexringSetup?: number; name?: unknown; variant?: unknown; config?: unknown };
  try {
    data = JSON.parse(text.trim());
  } catch {
    return { error: "That isn't a setup code. Paste the whole code, starting with {." };
  }
  if (data?.hexringSetup !== 1 || !isVariant(data.variant)) {
    return { error: "That code doesn't name a Hex Ring variant this version can play." };
  }
  const config = normalizeSetup(data.variant, data.config);
  if (!config) return { error: `That ${variantInfo(data.variant).name} setup can't be played by this version.` };
  return { name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Imported setup", variant: data.variant, config };
}
