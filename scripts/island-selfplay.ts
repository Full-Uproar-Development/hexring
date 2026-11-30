// Headless self-play for Island + Slide: rules checks, then greedy
// (1-ply) AI vs AI with slide-kill OFF (the build) and ON (comparison),
// for a side-by-side with Buster's sim numbers.
//
// Run:  npx tsc scripts/island-selfplay.ts --outDir /tmp/island-build \
//         --module commonjs --target es2022 --moduleResolution node \
//         --esModuleInterop --skipLibCheck
//       node /tmp/island-build/scripts/island-selfplay.js [games]

import { Game } from "../src/lib/engine/game";
import { ISLAND_CONFIG, PROMOTION_CONFIG, islandConfigFor } from "../src/lib/engine/presets";
import { promotionGreedyMove } from "../src/lib/engine/ai-promotion";
import type { GameConfig, Piece } from "../src/lib/engine/types";

const games = Number(process.argv[2] ?? 60);

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  — " + detail : ""}`);
  if (!ok) process.exitCode = 1;
}

const dist = (p: { q: number; r: number }) => Math.max(Math.abs(p.q), Math.abs(p.r), Math.abs(p.q + p.r));
const pcs = (g: Game, player?: number) =>
  Object.values(g.state.pieces).filter((p) => player === undefined || p.player === player);

// --- Rules checks ---
{
  const g = new Game(ISLAND_CONFIG);
  const red = pcs(g, 0), blue = pcs(g, 1);
  check("6 v 6 Pawns", red.length === 6 && blue.length === 6 && pcs(g).every((p) => p.promotionRank === 0));
  check("starts on ring 4 (one in from the edge)", pcs(g).every((p) => dist(p) === 4), red.map((p) => `${p.q},${p.r}`).join(" "));
  const mirrored = red.every((p) => blue.some((b) => b.q === -p.q && b.r === -p.r));
  check("Blue is the 180° rotation of Red", mirrored);
  check("island ring is the 12 hexes at distance 2", [...g.board.cells].filter((k) => {
    const [q, r] = k.split(",").map(Number);
    return g.isIslandHex(q, r);
  }).length === 12);

  // A Pawn that ends a move on the island becomes a Soldier at once.
  const probe = new Game(ISLAND_CONFIG);
  const pawn = pcs(probe, 0)[0];
  for (const id of Object.keys(probe.state.pieces)) if (Number(id) !== pawn.id) delete probe.state.pieces[Number(id)];
  probe.state.pieces[99] = { id: 99, player: 1, q: -4, r: 0, promotionRank: 0, promotionPower: 0 } as Piece;
  pawn.q = 3; pawn.r = -1; // distance 3, next to the island
  const onto = probe.genMoves(probe.state, pawn).find((m) => m.type === "MOVE" && dist({ q: m.destQ, r: m.destR }) === 2);
  probe.applyMove(probe.state, onto!);
  check("Pawn stepping onto the island becomes a Soldier", probe.state.pieces[pawn.id].promotionRank === 1);
  const soldier = probe.state.pieces[pawn.id];
  const slides = probe.genMoves(probe.state, soldier).filter((m) => m.type === "SLIDE");
  check("Soldier can slide", slides.length > 0, `${slides.length} slides`);

  // Slide stops before an enemy and does not capture it.
  soldier.q = 3; soldier.r = 0;
  probe.state.pieces[99].q = -1; probe.state.pieces[99].r = 4; // somewhere off-line
  probe.state.pieces[98] = { id: 98, player: 1, q: 3, r: 2, promotionRank: 0, promotionPower: 0 } as Piece; // two hexes "down"
  const lines = probe.slideLines(probe.state, soldier);
  const blocked = lines.find((l) => l.blocker?.id === 98);
  const slideOnto = probe.genMoves(probe.state, soldier).some((m) => m.type === "SLIDE" && m.targetId === 98);
  check("slide stops before an enemy", !!blocked && blocked.dest[0] === 3 && blocked.dest[1] === 1);
  check("slide does not capture (slide-kill off)", !slideOnto);
  const pg = new Game(PROMOTION_CONFIG);
  check("Promotion v1 untouched: no slides, outer-ring starts", pcs(pg).every((p) => dist(p) === 5) &&
    pcs(pg).every((p) => pg.genMoves(pg.state, p).every((m) => m.type !== "SLIDE")));
}

// --- Self-play ---
interface Stats { p0: number; p1: number; draws: number; rounds: number; captures: number; blowouts: number; comebacks: number; decided: number; firstPromo: number; promos: number; slides: number; actions: number; keepOne: number }

function run(config: GameConfig, n: number, seed: number): Stats {
  const st: Stats = { p0: 0, p1: 0, draws: 0, rounds: 0, captures: 0, blowouts: 0, comebacks: 0, decided: 0, firstPromo: 0, promos: 0, slides: 0, actions: 0, keepOne: 0 };
  const rng = mulberry32(seed);
  for (let i = 0; i < n; i++) {
    const g = new Game(config);
    let ply = 0, firstPromo = -1, promos = 0, captures = 0;
    const trailedBy2 = [false, false];
    while (g.state.winner === null && ply < 2000) {
      const before = new Map(pcs(g).map((p) => [p.id, p.promotionRank ?? 0]));
      const n0 = pcs(g).length;
      const m = promotionGreedyMove(g, g.state, 4, rng)!;
      if (m.type === "SLIDE") st.slides++;
      st.actions++;
      g.executeTurn(m);
      ply++;
      captures += n0 - pcs(g).length;
      for (const p of pcs(g)) if ((p.promotionRank ?? 0) > (before.get(p.id) ?? 0)) {
        promos++;
        if (firstPromo < 0) firstPromo = Math.ceil(ply / 2);
      }
      const a = pcs(g, 0).length, b = pcs(g, 1).length;
      if (a - b <= -2) trailedBy2[0] = true;
      if (b - a <= -2) trailedBy2[1] = true;
    }
    const w = g.state.winner;
    st.rounds += Math.ceil(ply / 2);
    st.captures += captures;
    st.promos += promos;
    st.firstPromo += firstPromo < 0 ? 0 : firstPromo;
    if (w === 0 || w === 1) {
      st.decided++;
      if (w === 0) st.p0++; else st.p1++;
      const left = pcs(g, w).length;
      if (left >= 5) st.blowouts++;
      if (left === 1) st.keepOne++;
      if (trailedBy2[w]) st.comebacks++;
    } else st.draws++;
  }
  return st;
}

function report(label: string, s: Stats, n: number) {
  const pct = (x: number, d: number) => `${((100 * x) / Math.max(1, d)).toFixed(1)}%`;
  console.log(
    `${label}\n  ${n} games: P0 ${pct(s.p0, s.decided)} of decided, draws ${s.draws}, ${(s.rounds / n).toFixed(1)} rounds, ` +
      `${(s.captures / n).toFixed(1)} captures, first promotion round ${(s.firstPromo / n).toFixed(1)}, ${(s.promos / n).toFixed(1)} promotions, ` +
      `slide ${pct(s.slides, s.actions)} of actions\n  blowouts (winner keeps 5+) ${pct(s.blowouts, s.decided)}, comebacks (winner was 2+ down) ${pct(s.comebacks, s.decided)}, winner keeps 1: ${s.keepOne}/${s.decided}`
  );
}

console.log("");
report("Island + Slide, slide-kill OFF (this build)", run(ISLAND_CONFIG, games, 11), games);
report("Island + Slide, slide-kill ON (comparison)", run(islandConfigFor({ slideKill: true }), games, 11), games);
