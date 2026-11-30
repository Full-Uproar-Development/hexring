// Headless self-play for Corona: rules sanity checks, first-player
// balance, and the skill ladder (does searching deeper win more?).
//
// Run:  npx tsc scripts/corona-selfplay.ts --outDir /tmp/corona-build \
//         --module commonjs --target es2022 --moduleResolution node \
//         --esModuleInterop --skipLibCheck
//       node /tmp/corona-build/scripts/corona-selfplay.js [games] [radius] [pit]
//
// Openings are randomised (the first two plies are random) so games
// differ; a seeded RNG keeps a run reproducible.

import {
  applyCoronaMove,
  buildCoronaBoard,
  countDiscs,
  countSettled,
  initialCoronaState,
  legalCoronaMoves,
  normalizeCoronaConfig,
  type CoronaBoard,
  type CoronaState,
} from "../src/lib/corona/engine";
import { coronaChooseMove } from "../src/lib/corona/ai";

const games = Number(process.argv[2] ?? 40);
const config = normalizeCoronaConfig({
  radius: Number(process.argv[3] ?? 4),
  pit: process.argv[4] ?? "small",
});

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

// --- Rules sanity ---
{
  const b = buildCoronaBoard(normalizeCoronaConfig({ radius: 4, pit: "small" }));
  check("radius 4 + 1-cell pit has 60 cells", b.cells.length === 60);
  const ringSizes = new Map<number, number>();
  b.nbrs.forEach((n) => ringSizes.set(n.length, (ringSizes.get(n.length) ?? 0) + 1));
  check("pit neighbours have 5-cell rings", ringSizes.get(5) === 6, JSON.stringify([...ringSizes]));
  // Random full games: every disc ends settled, counts add up, no illegal states
  const rng = mulberry32(7);
  let allSettled = true, sums = true;
  for (let g = 0; g < 50; g++) {
    let s = initialCoronaState(b);
    while (s.winner === null) {
      const ms = legalCoronaMoves(s);
      s = applyCoronaMove(b, s, ms[Math.floor(rng() * ms.length)]).state;
    }
    const [x, y] = countDiscs(s.owner), [sx, sy] = countSettled(s);
    if (sx !== x || sy !== y) allSettled = false;
    if (x + y !== b.cells.length) sums = false;
  }
  check("every disc is settled when the board is full", allSettled);
  check("disc counts fill the board", sums);
  // Hand-built case: a Red disc fully ringed by Blue turns Blue when the ring closes
  let s = initialCoronaState(b);
  const centre = b.index.get("2,0")!;
  const ring = b.nbrs[centre];
  s = { ...s, owner: s.owner.slice() };
  s.owner[centre] = 0;
  const filled = new Set<number>([centre]);
  const emp = Int8Array.from(b.nbrs, (ns) => ns.filter((n) => !filled.has(n)).length);
  s.emptyNbrs = emp;
  s.empties--;
  for (let k = 0; k < ring.length - 1; k++) {
    s.owner[ring[k]] = 1; s.empties--;
    for (const n of b.nbrs[ring[k]]) s.emptyNbrs[n]--;
  }
  s.toMove = 1;
  const res = applyCoronaMove(b, s, ring[ring.length - 1]);
  check("a ringed disc turns to the ring's majority", res.state.owner[centre] === 1 && res.turned.includes(centre));
}

// --- Matches ---
function play(b: CoronaBoard, depthA: number, depthB: number, seed: number, timeMs: number) {
  const rng = mulberry32(seed);
  let s: CoronaState = initialCoronaState(b);
  let ply = 0;
  while (s.winner === null) {
    let m: number;
    if (ply < 2) {
      const ms = legalCoronaMoves(s);
      m = ms[Math.floor(rng() * ms.length)];
    } else {
      m = coronaChooseMove(b, s, { depth: s.toMove === 0 ? depthA : depthB, timeMs, rng });
    }
    s = applyCoronaMove(b, s, m).state;
    ply++;
  }
  const [x, y] = countDiscs(s.owner);
  return { winner: s.winner, margin: x - y };
}

function match(dA: number, dB: number, n: number, timeMs: number) {
  const b = buildCoronaBoard(config);
  let aWins = 0, bWins = 0, draws = 0, firstWins = 0, margin = 0;
  const t0 = Date.now();
  for (let g = 0; g < n; g++) {
    const aFirst = g % 2 === 0;
    const r = aFirst ? play(b, dA, dB, 1000 + g, timeMs) : play(b, dB, dA, 1000 + g, timeMs);
    if (r.winner === "draw") { draws++; continue; }
    if (r.winner === 0) firstWins++;
    const aWon = (r.winner === 0) === aFirst;
    if (aWon) aWins++; else bWins++;
    margin += Math.abs(r.margin);
  }
  const label = dA === dB ? `depth ${dA} mirror` : `depth ${dA} vs depth ${dB}`;
  console.log(
    `${label.padEnd(20)} ${n} games: A ${aWins}, B ${bWins}, draws ${draws}; first player won ${firstWins}; ` +
      `avg margin ${(margin / Math.max(1, n - draws)).toFixed(1)}; ${((Date.now() - t0) / n / 1000).toFixed(2)}s/game`
  );
}

console.log(`\nBoard: radius ${config.radius}, pit ${config.pit}, ${buildCoronaBoard(config).cells.length} cells; ties go to the second player`);
match(1, 1, games, 0);
match(2, 2, games, 0);
match(1, 2, games, 0);
match(2, 3, games, 0);
match(3, 4, Math.max(10, games / 2), 1500);
