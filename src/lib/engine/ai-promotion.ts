// Greedy AI for Promotion mode — 1-ply evaluation, mirroring the sim's
// position_score (hexring_promotion_v1.py): material and tier matter
// most, captures are worth a flat bonus, home growth is worth keeping,
// and contact with the enemy is good only when you can afford it.
// The AI must never hang: it always returns a legal move (or PASS when
// the engine offers one), and it scores every move by simulating it on
// a snapshot, applying end-of-round growth when the move ends a round.

import type { Game } from "./game";
import type { GameState, Move } from "./types";

function countPieces(state: GameState, player: number): number {
  return Object.values(state.pieces).filter((p) => p.player === player).length;
}

function tierSum(state: GameState, player: number): number {
  return Object.values(state.pieces)
    .filter((p) => p.player === player)
    .reduce((s, p) => s + (p.promotionRank ?? 0), 0);
}

function powerProgress(game: Game, state: GameState, player: number): number {
  // Progress toward the next rank, 0..1 per token (champions count 1).
  const soldier = game.board.config.promotionSoldierAt ?? 4;
  const champion = game.board.config.promotionChampionAt ?? 8;
  let s = 0;
  for (const p of Object.values(state.pieces).filter((x) => x.player === player)) {
    const rank = p.promotionRank ?? 0;
    const power = p.promotionPower ?? 0;
    if (rank === 0) s += Math.min(power, soldier) / Math.max(soldier, 1);
    else if (rank === 1) s += Math.min(power, champion) / Math.max(champion, 1);
    else s += 1;
  }
  return s;
}

function isHome(player: number, q: number): boolean {
  return player === 0 ? q > 0 : q < 0;
}

const PROMO_DIRS: [number, number][] = [
  [1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1],
];

function neighborsOf(q: number, r: number): [number, number][] {
  return PROMO_DIRS.map(([dq, dr]) => [q + dq, r + dr] as [number, number]);
}

/** Tokens + empty playable hexes adjacent to them (the sim's territory). */
function territory(game: Game, state: GameState, player: number): number {
  const mine = Object.values(state.pieces).filter((p) => p.player === player);
  const ctrl = new Set<string>(mine.map((p) => `${p.q},${p.r}`));
  const occupied = new Set(
    Object.values(state.pieces).map((p) => `${p.q},${p.r}`)
  );
  for (const t of mine) {
    for (const [nq, nr] of neighborsOf(t.q, t.r)) {
      const key = `${nq},${nr}`;
      if (
        game.board.onBoard(nq, nr) &&
        !game.board.isKillbox(nq, nr) &&
        !occupied.has(key)
      ) {
        ctrl.add(key);
      }
    }
  }
  return ctrl.size;
}

function contactCount(state: GameState, player: number): number {
  const foe = new Set(
    Object.values(state.pieces)
      .filter((p) => p.player !== player)
      .map((p) => `${p.q},${p.r}`)
  );
  return Object.values(state.pieces)
    .filter((p) => p.player === player)
    .filter((t) => neighborsOf(t.q, t.r).some(([nq, nr]) => foe.has(`${nq},${nr}`)))
    .length;
}

function threatCount(state: GameState, player: number): number {
  // Enemy tokens adjacent to 2+ of mine.
  const mine = new Set(
    Object.values(state.pieces)
      .filter((p) => p.player === player)
      .map((p) => `${p.q},${p.r}`)
  );
  return Object.values(state.pieces)
    .filter((p) => p.player !== player)
    .filter(
      (t) =>
        neighborsOf(t.q, t.r).filter(([nq, nr]) => mine.has(`${nq},${nr}`))
          .length >= 2
    ).length;
}

function scorePromotionState(game: Game, state: GameState, me: 0 | 1): number {
  const opp = (1 - me) as 0 | 1;
  const myPieces = Object.values(state.pieces).filter((p) => p.player === me);
  const oppPieces = Object.values(state.pieces).filter((p) => p.player === opp);
  let score = 0;
  // Material first: every token is worth far more than position.
  score += 50 * (myPieces.length - oppPieces.length);
  // Tiers: a promoted army is the win condition in waiting.
  score += 18 * (tierSum(state, me) - tierSum(state, opp));
  // Power progress toward the next promotion.
  score += 4 * (powerProgress(game, state, me) - powerProgress(game, state, opp));
  // Staying home grows: reward ending on your own half, and reward
  // the tokens that are already home (they will grow next round).
  for (const p of myPieces) if (isHome(me, p.q)) score += 2;
  for (const p of oppPieces) if (isHome(opp, p.q)) score -= 2;
  // (No mobility term: scoring one needs a full move generation per
  // side, which would make every evaluated move quadratic. Material,
  // tier and power carry the decision, as in the sim.)
  //
  // Sim terms (position_score, aggression 0.3), each computed from
  // one side's perspective and differenced: territory, contact and
  // threat pull the army forward into the fight; exposure (one of
  // mine adjacent to 2+ enemies — the opponent's threat count, by
  // symmetry) is what gets pieces killed. Without these the greedy
  // AI dawdles at home and games run ~3x the sim's length even
  // though the capture count matches.
  const threatMe = threatCount(state, me);
  const threatOpp = threatCount(state, opp);
  const contactMe = contactCount(state, me);
  const contactOpp = contactCount(state, opp);
  score += 2 * (territory(game, state, me) - territory(game, state, opp));
  score += 6 * (threatMe - threatOpp);
  score += 2.4 * contactMe - 2.4 * contactOpp;
  score -= 6 * contactMe - 6 * contactOpp;
  score -= 30 * (threatOpp - threatMe);
  return score;
}

export function promotionGreedyMove(
  game: Game,
  state: GameState,
  difficulty: number = 4,
  rng: () => number = Math.random
): Move | null {
  const me = state.currentPlayer as 0 | 1;
  const moves = game.allMoves(state, me);
  if (!moves.length) return null;
  if (moves.length === 1) return moves[0];

  const scored: { move: Move; score: number }[] = [];
  for (const m of moves) {
    const snap = game.snapshot(state);
    const before = countPieces(state, (1 - me) as 0 | 1);
    game.applyMove(state, m);
    const after = countPieces(state, (1 - me) as 0 | 1);
    const captured = before - after;
    // A move that ends the round grows home tokens before scoring,
    // so the AI values growth the same way the real game does.
    if (me === 1) game.applyPromotionGrowth(state);
    let score = scorePromotionState(game, state, me);
    // Captures dominate: landing / charge / push kills end games.
    score += 100 * captured;
    // A capture by landing is the cleanest kill (no shove involved).
    if (m.type === "LAND_CAPTURE") score += 10;
    if (m.type === "CHARGE" && m.isCapture) score += 5;
    if (m.type === "PUSH" && m.isCapture) score += 5;
    // The engine's own win check, on the simulated state.
    const w = game.checkWinner(state);
    if (w === me) score += 10000;
    restorePromotionState(state, snap);
    scored.push({ move: m, score });
  }

  scored.sort((a, b) => b.score - a.score);
  // Difficulty 1 plays loosely (random among the top half); higher
  // levels take the best move with a small random tie-break.
  const pool =
    difficulty <= 1
      ? scored.slice(0, Math.max(1, Math.floor(scored.length / 2)))
      : scored.filter((s) => s.score >= scored[0].score - 1);
  return pool[Math.floor(rng() * pool.length)].move;
}

function restorePromotionState(state: GameState, snap: GameState): void {
  for (const id in state.pieces) delete state.pieces[id];
  for (const id in snap.pieces) {
    state.pieces[id] = { ...snap.pieces[id] };
  }
  state.nextPieceId = snap.nextPieceId;
  state.currentPlayer = snap.currentPlayer;
  state.winner = snap.winner;
  state.positionHistory = { ...snap.positionHistory };
  state.turnCount = snap.turnCount;
  state.reservePieces = [...snap.reservePieces];
  state.totalDeployed = [...snap.totalDeployed];
  state.deadCells = [...(snap.deadCells ?? [])];
  state.eliminated = [...(snap.eliminated ?? [])];
  state.promotionQuietRounds = snap.promotionQuietRounds ?? 0;
  state.promotionRoundHadCapture = snap.promotionRoundHadCapture ?? false;
}
