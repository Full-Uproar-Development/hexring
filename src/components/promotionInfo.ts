// Promotion mode: per-token progress toward the next rank, shared by the
// board (progress rings) and the side panel (messages, countdowns).
// Mirrors Game.applyPromotionGrowth: a token standing on its own half
// at round end gains power (seat 0: q > 0, seat 1: q < 0; q == 0 is
// neither side's) and promotes at the configured thresholds.

import type { GameConfig, Piece, PlayerId } from "@/lib/engine";

export const RANK_NAMES = ["Pawn", "Soldier", "Champion"] as const;
export const RANK_LETTERS = ["P", "S", "C"] as const;

export function isHomeHalf(player: PlayerId, q: number): boolean {
  return player === 0 ? q > 0 : player === 1 ? q < 0 : false;
}

export interface PromoProgress {
  rank: 0 | 1 | 2;
  power: number;
  /** Power needed for the next rank; null for a Champion. */
  next: number | null;
  /** 0-1 progress from the current rank's threshold to the next. */
  fraction: number;
  /** Standing on its own half, so it grows at the end of this round. */
  home: boolean;
  /** Round ends until the next rank if it stays home; null for a Champion. */
  roundsToNext: number | null;
}

export function promoProgress(p: Piece, cfg: GameConfig): PromoProgress {
  const soldierAt = cfg.promotionSoldierAt ?? 4;
  const championAt = cfg.promotionChampionAt ?? 8;
  const gain = cfg.promotionGrowthPerRound ?? 1;
  const rank = (p.promotionRank ?? 0) as 0 | 1 | 2;
  const power = p.promotionPower ?? 0;
  const home = isHomeHalf(p.player, p.q);
  if (rank === 2) {
    return { rank, power, next: null, fraction: 1, home, roundsToNext: null };
  }
  const from = rank === 0 ? 0 : soldierAt;
  const next = rank === 0 ? soldierAt : championAt;
  const fraction = Math.max(0, Math.min(1, (power - from) / Math.max(1, next - from)));
  const roundsToNext = Math.max(1, Math.ceil((next - power) / Math.max(1, gain)));
  return { rank, power, next, fraction, home, roundsToNext };
}

/**
 * The seat's soonest promotion among tokens on their own half, e.g.
 * { rounds: 2, count: 3, rank: "Soldier" }, or null if nothing is growing.
 */
export function nextPromotion(
  pieces: Piece[],
  player: PlayerId,
  cfg: GameConfig
): { rounds: number; count: number; rank: string } | null {
  let best: { rounds: number; count: number; rank: string } | null = null;
  for (const p of pieces) {
    if (p.player !== player) continue;
    const pr = promoProgress(p, cfg);
    if (!pr.home || pr.roundsToNext === null) continue;
    const rank = RANK_NAMES[pr.rank + 1];
    if (!best || pr.roundsToNext < best.rounds) {
      best = { rounds: pr.roundsToNext, count: 1, rank };
    } else if (pr.roundsToNext === best.rounds) {
      best.count++;
      if (best.rank !== rank) best.rank = "next rank";
    }
  }
  return best;
}
