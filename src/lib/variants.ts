// Game variants, their default setups, and saved setups.
//
// The movement games (Standard, Trail, Promotion) share the engine's
// GameConfig and are told apart by its mode flags; Corona has its own
// config. The app remembers the last setup used for each variant, so
// switching tabs returns to it, and keeps a list of named setups.

import { DEFAULT_CONFIG, Game, ISLAND_CONFIG, PROMOTION_CONFIG, TRAIL_CONFIG } from "@/lib/engine";
import type { GameConfig } from "@/lib/engine";
import { CORONA_DEFAULTS, normalizeCoronaConfig } from "@/lib/corona";
import type { CoronaConfig } from "@/lib/corona";

export type VariantId = "standard" | "trail" | "promotion" | "island" | "corona";
export type MovementVariant = Exclude<VariantId, "corona">;

export interface VariantInfo {
  id: VariantId;
  name: string;
  tagline: string;
  isNew?: boolean;
}

export const VARIANTS: VariantInfo[] = [
  { id: "standard", name: "Standard", tagline: "Push, jump and chain-capture around the killbox." },
  { id: "trail", name: "Trail", tagline: "Every hex you leave dies. Run out of moves and you lose." },
  { id: "promotion", name: "Promotion", tagline: "Grow your pawns at home, then strike into the Pit." },
  { id: "island", name: "Island", tagline: "Step onto the island ring and you promote. Promoted pieces slide in straight lines.", isNew: true },
  { id: "corona", name: "Corona", tagline: "Place discs. Each one is judged the moment its ring of six closes.", isNew: true },
];

export const variantInfo = (id: VariantId) => VARIANTS.find((v) => v.id === id)!;

export interface VariantConfigs {
  standard: GameConfig;
  trail: GameConfig;
  promotion: GameConfig;
  island: GameConfig;
  corona: CoronaConfig;
}
export type SetupConfig = GameConfig | CoronaConfig;

export const DEFAULT_CONFIGS: VariantConfigs = {
  standard: DEFAULT_CONFIG,
  trail: TRAIL_CONFIG,
  promotion: PROMOTION_CONFIG,
  island: ISLAND_CONFIG,
  corona: CORONA_DEFAULTS,
};

export function variantOfGameConfig(c: GameConfig): MovementVariant {
  if (c.promotionMode) return c.islandMode ? "island" : "promotion";
  return c.trailMode ? "trail" : "standard";
}

/**
 * Fill in fields added since a setup was saved and check it still builds.
 * Returns null for a setup that belongs to another variant or that the
 * engine rejects.
 */
export function normalizeSetup<V extends VariantId>(variant: V, raw: unknown): VariantConfigs[V] | null {
  if (!raw || typeof raw !== "object") return null;
  if (variant === "corona") return normalizeCoronaConfig(raw) as VariantConfigs[V];
  const saved = raw as Partial<GameConfig>;
  let config: GameConfig = { ...DEFAULT_CONFIG, ...saved };
  // Fair Start shipped after some saves: Trail presets carry it.
  if (config.trailMode && !("fairStart" in saved)) config.fairStart = true;
  // Promotion fields missing from an older save take the preset's values.
  if (config.promotionMode) config = { ...(saved.islandMode ? ISLAND_CONFIG : PROMOTION_CONFIG), ...saved };
  if (variantOfGameConfig(config) !== variant) return null;
  try {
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
  active: VariantId;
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

const isVariant = (v: unknown): v is VariantId => VARIANTS.some((x) => x.id === v);

export function loadAppState(): AppState {
  const configs: VariantConfigs = { ...DEFAULT_CONFIGS };
  const saved = read<Partial<AppState>>(APP_KEY);
  if (saved) {
    for (const v of VARIANTS) {
      const c = normalizeSetup(v.id, saved.configs?.[v.id]);
      if (c) (configs as unknown as Record<VariantId, SetupConfig>)[v.id] = c;
    }
    return {
      active: isVariant(saved.active) ? saved.active : "standard",
      configs,
      names: saved.names ?? {},
    };
  }
  // First visit since variants got tabs: carry over the single config the
  // older page remembered, under whichever variant it belongs to.
  const legacy = read<{ config?: Partial<GameConfig> }>(LEGACY_KEY);
  if (legacy?.config) {
    const merged = { ...DEFAULT_CONFIG, ...legacy.config };
    const v = variantOfGameConfig(merged);
    const c = normalizeSetup(v, legacy.config);
    if (c) {
      (configs as unknown as Record<VariantId, SetupConfig>)[v] = c;
      return { active: v, configs, names: {} };
    }
  }
  return { active: "standard", configs, names: {} };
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
    return { error: "That code doesn't name a Hex Ring variant." };
  }
  const config = normalizeSetup(data.variant, data.config);
  if (!config) return { error: `That ${variantInfo(data.variant).name} setup can't be played by this version.` };
  return { name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Imported setup", variant: data.variant, config };
}
