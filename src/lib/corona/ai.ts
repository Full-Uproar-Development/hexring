// Corona AI: negamax with alpha-beta and iterative deepening.
// The evaluation counts settled discs (judged, can never change) at full
// value and unsettled discs at a discount, since an unsettled disc can
// still be turned when its ring closes.

import {
  applyCoronaMove,
  countDiscs,
  legalCoronaMoves,
  previewCoronaMove,
  type CoronaBoard,
  type CoronaState,
} from "./engine";

export type CoronaLevel = 1 | 2 | 3 | 4 | 5;

export const CORONA_LEVELS: Record<CoronaLevel, { label: string; depth: number; noise: number; timeMs: number }> = {
  1: { label: "Beginner", depth: 1, noise: 2.0, timeMs: 200 },
  2: { label: "Casual", depth: 1, noise: 0.4, timeMs: 300 },
  3: { label: "Intermediate", depth: 2, noise: 0, timeMs: 600 },
  4: { label: "Advanced", depth: 3, noise: 0, timeMs: 1200 },
  5: { label: "Expert", depth: 6, noise: 0, timeMs: 2000 },
};

export interface CoronaAIOptions {
  depth: number;
  /** Stop deepening after this long; the last finished depth's choice stands. */
  timeMs?: number;
  /** Random jitter added to root scores (weaker, more varied play). */
  noise?: number;
  rng?: () => number;
  /** Weight of an unsettled disc relative to a settled one. */
  unsettledWeight?: number;
}

const WIN = 10000;

class Timeout extends Error {}

export function coronaChooseMove(board: CoronaBoard, state: CoronaState, opts: CoronaAIOptions): number {
  const moves = legalCoronaMoves(state);
  if (moves.length === 0) return -1;
  if (moves.length === 1) return moves[0];
  const rng = opts.rng ?? Math.random;
  const wU = opts.unsettledWeight ?? 0.6;
  const deadline = opts.timeMs ? Date.now() + opts.timeMs : Infinity;
  let nodes = 0;

  const evaluate = (s: CoronaState): number => {
    let v = 0;
    for (let i = 0; i < s.owner.length; i++) {
      const o = s.owner[i];
      if (o === -1) continue;
      const w = s.settled[i] ? 1 : wU;
      v += o === s.toMove ? w : -w;
    }
    return v;
  };

  const terminal = (s: CoronaState): number => {
    // From the point of view of the side to move (who did not make the last move).
    const [a, b] = countDiscs(s.owner);
    const diff = s.toMove === 0 ? a - b : b - a;
    if (s.winner === "draw") return 0;
    return s.winner === s.toMove ? WIN + diff : -WIN + diff;
  };

  const ordered = (s: CoronaState, first?: number): number[] => {
    const ms = legalCoronaMoves(s);
    const key = new Map<number, number>();
    for (const m of ms) {
      const { judged } = previewCoronaMove(board, s, m);
      let occ = 0;
      for (const n of board.nbrs[m]) if (s.owner[n] !== -1) occ++;
      key.set(m, judged.length * 10 + occ + (m === first ? 1000 : 0));
    }
    return ms.sort((x, y) => key.get(y)! - key.get(x)!);
  };

  const negamax = (s: CoronaState, depth: number, alpha: number, beta: number): number => {
    if ((++nodes & 1023) === 0 && Date.now() > deadline) throw new Timeout();
    if (s.winner !== null) return terminal(s);
    if (depth === 0) return evaluate(s);
    let best = -Infinity;
    for (const m of ordered(s)) {
      const v = -negamax(applyCoronaMove(board, s, m).state, depth - 1, -beta, -alpha);
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  };

  let bestMove = moves[Math.floor(rng() * moves.length)];
  let rootScores: Map<number, number> | null = null;
  for (let depth = 1; depth <= opts.depth; depth++) {
    try {
      const scores = new Map<number, number>();
      let alpha = -Infinity;
      for (const m of ordered(state, bestMove)) {
        // Full window at depth 1 so every root score is exact (noise compares them).
        const a = depth === 1 ? -Infinity : alpha;
        const v = -negamax(applyCoronaMove(board, state, m).state, depth - 1, -Infinity, -a);
        scores.set(m, v);
        if (v > alpha) alpha = v;
      }
      rootScores = scores;
      let bv = -Infinity;
      for (const [m, v] of scores) if (v > bv) { bv = v; bestMove = m; }
      if (Math.abs(bv) >= WIN - 200) break; // result proven
    } catch (e) {
      if (e instanceof Timeout) break;
      throw e;
    }
  }
  if (opts.noise && rootScores) {
    let bv = -Infinity;
    for (const [m, v] of rootScores) {
      const jittered = v + opts.noise * (rng() * 2 - 1);
      if (jittered > bv) { bv = jittered; bestMove = m; }
    }
  }
  return bestMove;
}
