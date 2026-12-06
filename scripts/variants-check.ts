// Rules checks for the variant-switcher build: D2 invasion promotion and
// the Pit Trail family (exact moves, piece numbers, Safe hexes, founder's
// rule, no-new-trap draw). Then random self-play per variant to make sure
// every game ends and nothing throws. These are smoke tests, not sims:
// the win rates printed are random-vs-random and mean nothing for balance.
//
// Run:  npx tsc scripts/variants-check.ts --outDir <dir> --module commonjs \
//         --target es2022 --moduleResolution node --esModuleInterop --skipLibCheck
//       node <dir>/scripts/variants-check.js [games]

import { Game } from "../src/lib/engine/game";
import {
  D2_CONFIG,
  ISLAND_CONFIG,
  PROMOTION_CONFIG,
  PIT_TRAIL_ASYM_SAFE,
  PIT_TRAIL_RUNNERS,
  PIT_TRAIL_SAFE_RING,
  PIT_TRAIL_V1,
  pitTrailConfig,
} from "../src/lib/engine/presets";
import type { GameConfig, Piece } from "../src/lib/engine/types";

const games = Number(process.argv[2] ?? 40);

function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  — " + detail : ""}`);
  if (!ok) process.exitCode = 1;
}

const dist = (p: { q: number; r: number }) => Math.max(Math.abs(p.q), Math.abs(p.r), Math.abs(p.q + p.r));
const pcs = (g: Game, player?: number) =>
  Object.values(g.state.pieces).filter((p) => player === undefined || p.player === player);

/** Clear the board except the listed pieces. */
function only(g: Game, keep: Piece[]) {
  for (const id of Object.keys(g.state.pieces)) delete g.state.pieces[Number(id)];
  for (const p of keep) g.state.pieces[p.id] = p;
}

// --- D2 ---
{
  const g = new Game(D2_CONFIG);
  check("D2: 6 v 6 Pawns on ring 4 (closer starts)", pcs(g, 0).length === 6 && pcs(g).every((p) => dist(p) === 4));
  check("D2: rule is invasion", g.promotionRule === "invasion");

  const red: Piece = { id: 1, player: 0, q: -4, r: 0, promotionRank: 0, promotionPower: 0 };
  const blue: Piece = { id: 2, player: 1, q: 4, r: -2, promotionRank: 0, promotionPower: 0 };
  only(g, [red, blue]);
  const onto = g.genMoves(g.state, red).find((m) => m.type === "MOVE" && m.destQ === -5 && m.destR === 0);
  g.applyMove(g.state, onto!);
  check("D2: Red Pawn ending on Blue's outer ring (q<0, edge) becomes a Soldier", g.state.pieces[1].promotionRank === 1);

  const g2 = new Game(D2_CONFIG);
  const r2: Piece = { id: 1, player: 0, q: 3, r: -1, promotionRank: 0, promotionPower: 0 };
  only(g2, [r2, { ...blue }]);
  const toIsland = g2.genMoves(g2.state, r2).find((m) => m.type === "MOVE" && dist({ q: m.destQ, r: m.destR }) === 2);
  g2.applyMove(g2.state, toIsland!);
  check("D2: the island ring does nothing in D2", g2.state.pieces[1].promotionRank === 0);
  const r3: Piece = { id: 3, player: 0, q: 5, r: -2, promotionRank: 0, promotionPower: 0 };
  only(g2, [r3, { ...blue, q: 4, r: 1 }]);
  const ownEdge = g2.genMoves(g2.state, r3).find((m) => m.type === "MOVE" && dist({ q: m.destQ, r: m.destR }) === 5);
  g2.applyMove(g2.state, ownEdge!);
  check("D2: Red's own outer ring does not promote", g2.state.pieces[3].promotionRank === 0);

  // Soldier captures on the enemy half -> Champion
  const g3 = new Game(D2_CONFIG);
  const s: Piece = { id: 1, player: 0, q: -2, r: 0, promotionRank: 1, promotionPower: 0 };
  const foe: Piece = { id: 2, player: 1, q: -3, r: 0, promotionRank: 0, promotionPower: 0 };
  const foe2: Piece = { id: 4, player: 1, q: 3, r: 0, promotionRank: 0, promotionPower: 0 };
  only(g3, [s, foe, foe2]);
  const cap = g3.genMoves(g3.state, s).find((m) => m.type === "LAND_CAPTURE" && m.targetId === 2);
  g3.applyMove(g3.state, cap!);
  check("D2: Soldier capturing on the enemy half becomes a Champion", g3.state.pieces[1].promotionRank === 2);

  // No growth in D2
  const g4 = new Game(D2_CONFIG);
  g4.applyPromotionGrowth(g4.state);
  check("D2: no home-half growth", pcs(g4).every((p) => (p.promotionPower ?? 0) === 0));

  // invasion ring off -> v1 growth; closer starts off -> outer ring
  const g5 = new Game({ ...D2_CONFIG, invasionRing: false, closerStarts: false });
  check("D2 invasion off: growth rule, outer-ring starts", g5.promotionRule === "growth" && pcs(g5).every((p) => dist(p) === 5));
  check("D2: no slides", pcs(g).every((p) => g.genMoves(g.state, { ...p, promotionRank: 1 }).every((m) => m.type !== "SLIDE")));

  // Island with the island ring off now plays as D2 (invasion)
  const gi = new Game({ ...ISLAND_CONFIG, islandRing: false, invasionRing: true });
  check("Island, island ring off: invasion rule", gi.promotionRule === "invasion");
  check("Island default: island rule", new Game(ISLAND_CONFIG).promotionRule === "island");
  check("Promotion v1: growth rule, outer-ring starts", new Game(PROMOTION_CONFIG).promotionRule === "growth" && pcs(new Game(PROMOTION_CONFIG)).every((p) => dist(p) === 5));
}

// --- Pit Trail ---
{
  const g = new Game(pitTrailConfig(PIT_TRAIL_V1));
  const red = pcs(g, 0), blue = pcs(g, 1);
  check("Pit Trail v1: 3 v 3 on the edge of a side-5 board", red.length === 3 && blue.length === 3 && pcs(g).every((p) => dist(p) === 4));
  const corners = (ps: Piece[]) => ps.every((p) => [p.q, p.r, -p.q - p.r].filter((x) => Math.abs(x) === 4).length === 2);
  check("Pit Trail v1: starts on corners, colours alternating", corners(red) && corners(blue) && red.every((p) => blue.some((b) => b.q === -p.q && b.r === -p.r)));
  check("Pit Trail v1: 7-hex Pit", g.board.killbox.size === 7);

  // Exact 3: every destination is the end of a simple 3-step path; none is the start
  const p = red[0];
  const moves = g.genMoves(g.state, p);
  check("Pit Trail v1: exact-3 moves exist and never end on the start", moves.length > 0 && moves.every((m) => !(m.destQ === p.q && m.destR === p.r)));
  // Brute force: endpoints of simple paths of length exactly 3 on the empty board
  const ok = (q: number, r: number) => g.board.onBoard(q, r) && !g.board.isKillbox(q, r) && !pcs(g).some((x) => x.q === q && x.r === r);
  const ends = new Set<string>();
  const D = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const walk = (q: number, r: number, path: string[], left: number) => {
    if (!left) return void ends.add(`${q},${r}`);
    for (const [dq, dr] of D) {
      const k = `${q + dq},${r + dr}`;
      if (path.includes(k) || !ok(q + dq, r + dr)) continue;
      walk(q + dq, r + dr, [...path, k], left - 1);
    }
  };
  walk(p.q, p.r, [`${p.q},${p.r}`], 3);
  check("Pit Trail v1: destinations match a brute-force path search", ends.size === moves.length && moves.every((m) => ends.has(`${m.destQ},${m.destR}`)), `${moves.length} moves`);

  const from = `${p.q},${p.r}`;
  g.executeTurn(moves[0]);
  check("Pit Trail v1: the hex left becomes a Pit", g.state.deadCells.includes(from));

  const upTo = new Game(pitTrailConfig({ ...PIT_TRAIL_V1, upTo: true }));
  const near = upTo.genMoves(upTo.state, pcs(upTo, 0)[0]);
  check("Pit Trail v1 up-to-3: one-step moves allowed", near.some((m) => Math.max(Math.abs(m.destQ - pcs(upTo, 0)[0].q), Math.abs(m.destR - pcs(upTo, 0)[0].r), Math.abs(m.destQ + m.destR - pcs(upTo, 0)[0].q - pcs(upTo, 0)[0].r)) === 1));
}
{
  const g = new Game(pitTrailConfig(PIT_TRAIL_ASYM_SAFE));
  const steps = (pl: number) => pcs(g, pl).map((p) => p.steps).sort().join("");
  check("ASYM+SAFE: each side is Scout 1, Runner 2, Strider 3", steps(0) === "123" && steps(1) === "123");
  check("ASYM+SAFE: each Blue piece matches the Red piece it mirrors", pcs(g, 1).every((b) => pcs(g, 0).some((r) => r.q === -b.q && r.r === -b.r && r.steps === b.steps)));
  check("ASYM+SAFE: six Safe hexes on ring 2", g.board.config.safeCells!.length === 6 && g.board.config.safeCells!.every((k) => dist({ q: +k.split(",")[0], r: +k.split(",")[1] }) === 2));
  // Leaving a Safe hex does not make a Pit
  const scout = pcs(g, 0).find((p) => p.steps === 1)!;
  const blueAny = pcs(g, 1)[0];
  only(g, [{ ...scout, q: 2, r: 0 }, blueAny]);
  const m = g.genMoves(g.state, g.state.pieces[scout.id]);
  check("ASYM+SAFE: Scout moves exactly 1", m.length > 0 && m.every((x) => Math.max(Math.abs(x.destQ - 2), Math.abs(x.destR), Math.abs(x.destQ + x.destR - 2)) === 1));
  g.executeTurn(m[0]);
  check("ASYM+SAFE: leaving a Safe hex leaves no Pit", !g.state.deadCells.includes("2,0"));
}
{
  const g = new Game(pitTrailConfig(PIT_TRAIL_RUNNERS));
  check("Runners: side 6, no Pit, centre Safe", g.board.config.boardRadius === 5 && g.board.killbox.size === 0 && g.board.config.safeCells!.join() === "0,0");
  const red = pcs(g, 0), blue = pcs(g, 1);
  const y = (p: Piece) => 1.5 * p.r;
  check("Runners: three adjacent corners each, Blue on top", red.length === 3 && blue.length === 3 && blue.filter((p) => y(p) < 0).length === 2 && red.filter((p) => y(p) > 0).length === 2);
  check("Runners: all move exactly 2", pcs(g).every((p) => !p.steps) && g.board.config.trailMoveRange === 2 && !!g.board.config.trailExact);
}
{
  const g = new Game(pitTrailConfig(PIT_TRAIL_SAFE_RING));
  check("Safe Ring: 12 Safe hexes at distance 2, 7-hex Pit", g.board.config.safeCells!.length === 12 && g.board.killbox.size === 7);
  const r = pcs(g, 0)[0], b = pcs(g, 1)[0];
  only(g, [{ ...r, q: 2, r: 0 }, b]);
  const m = g.genMoves(g.state, g.state.pieces[r.id]);
  const safe = (q: number, rr: number) => g.board.isSafe(q, rr);
  check("Safe Ring: founder's rule, no Safe-to-Safe move", m.length > 0 && m.every((x) => !safe(x.destQ, x.destR)));
  const g2 = new Game(pitTrailConfig({ ...PIT_TRAIL_SAFE_RING, safeToSafeBan: false }));
  only(g2, [{ ...r, q: 2, r: 0 }, b]);
  check("Safe Ring, ban off: Safe-to-Safe allowed", g2.genMoves(g2.state, g2.state.pieces[r.id]).some((x) => safe(x.destQ, x.destR)));
}

// --- Random self-play: every game must end ---
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoke(label: string, config: GameConfig, n: number) {
  const rng = mulberry32(7);
  let p0 = 0, p1 = 0, draws = 0, plies = 0, stuck = 0;
  for (let i = 0; i < n; i++) {
    const g = new Game(config);
    let ply = 0;
    while (g.state.winner === null && ply < 3000) {
      const moves = g.allMoves(g.state);
      if (!moves.length) { stuck++; break; }
      g.executeTurn(moves[Math.floor(rng() * moves.length)]);
      ply++;
    }
    plies += ply;
    if (g.state.winner === 0) p0++;
    else if (g.state.winner === 1) p1++;
    else if (g.state.winner === "draw") draws++;
  }
  const unfinished = n - p0 - p1 - draws;
  check(`${label}: ${n} random games all finish`, unfinished === 0 && stuck === 0, `Red ${p0} · Blue ${p1} · draws ${draws} · ${(plies / n).toFixed(1)} plies avg`);
}

console.log("");
smoke("Promotion v1", PROMOTION_CONFIG, Math.min(games, 10));
smoke("D2", D2_CONFIG, Math.min(games, 10));
smoke("Island + Slide", ISLAND_CONFIG, Math.min(games, 10));
smoke("Pit Trail v1", pitTrailConfig(PIT_TRAIL_V1), games);
smoke("ASYM + SAFE", pitTrailConfig(PIT_TRAIL_ASYM_SAFE), games);
smoke("All-Runners", pitTrailConfig(PIT_TRAIL_RUNNERS), games);
smoke("Safe Ring", pitTrailConfig(PIT_TRAIL_SAFE_RING), games);
smoke("Safe Ring, ban off", pitTrailConfig({ ...PIT_TRAIL_SAFE_RING, safeToSafeBan: false }), games);
