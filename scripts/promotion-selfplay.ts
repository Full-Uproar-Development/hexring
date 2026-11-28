// Headless self-play verification for Promotion v1 (and a regression
// spot-check that Standard and Trail still play).
//
// Run:  npx tsc scripts/promotion-selfplay.ts src/lib/engine/*.ts \
//         --outDir /tmp/promo-build --module commonjs --target es2022 \
//         --moduleResolution node --esModuleInterop --skipLibCheck
//       node /tmp/promo-build/scripts/promotion-selfplay.js
//
// AI moves use Math.random, so runs vary; the numbers printed are the
// run's own. What must hold every run: default Promotion resolves by
// elimination (0 draws in 30 games), side 7/8 resolve, landing-OFF
// stalls far more often, and Standard/Trail complete without errors.

import { Game } from "../src/lib/engine/game";
import {
  PROMOTION_CONFIG,
  TRAIL_CONFIG,
  promotionConfigFor,
} from "../src/lib/engine/presets";
import { DEFAULT_CONFIG } from "../src/lib/engine/types";
import { aiChooseMove } from "../src/lib/engine/ai";
import type { GameConfig } from "../src/lib/engine/types";

interface GameResult {
  winner: number | "draw" | "timeout" | "error";
  rounds: number;
  captures: number;
  landKills: number;
  chargeKills: number;
  pushKills: number;
  error?: string;
}

function playGame(config: GameConfig, maxPlies = 400): GameResult {
  const game = new Game(config);
  const startTokens = Object.keys(game.state.pieces).length;
  let landKills = 0;
  let chargeKills = 0;
  let pushKills = 0;
  try {
    for (let ply = 0; ply < maxPlies; ply++) {
      if (game.state.winner !== null) break;
      const move = aiChooseMove(game, game.state, 4);
      if (!move) return { winner: "error", rounds: 0, captures: 0, landKills, chargeKills, pushKills, error: "AI returned no move" };
      if (move.isCapture) {
        if (move.type === "LAND_CAPTURE") landKills++;
        else if (move.type === "CHARGE") chargeKills++;
        else if (move.type === "PUSH") pushKills++;
      }
      game.executeTurn(move);
    }
  } catch (e) {
    return { winner: "error", rounds: 0, captures: 0, landKills, chargeKills, pushKills, error: String(e) };
  }
  const rounds = Math.ceil(game.state.turnCount / 2);
  const captures = startTokens - Object.keys(game.state.pieces).length;
  const winner = game.state.winner ?? "timeout";
  return { winner, rounds, captures, landKills, chargeKills, pushKills };
}

function summarize(name: string, results: GameResult[]): void {
  const n = results.length;
  const wins = results.filter((r) => r.winner === 0).length;
  const losses = results.filter((r) => r.winner === 1).length;
  const draws = results.filter((r) => r.winner === "draw").length;
  const timeouts = results.filter((r) => r.winner === "timeout").length;
  const errors = results.filter((r) => r.winner === "error");
  const done = results.filter((r) => typeof r.winner === "number");
  const avgRounds = done.length
    ? (done.reduce((s, r) => s + r.rounds, 0) / done.length).toFixed(1)
    : "n/a";
  const avgCaptures = done.length
    ? (done.reduce((s, r) => s + r.captures, 0) / done.length).toFixed(1)
    : "n/a";
  const kills = results.reduce(
    (s, r) => ({
      land: s.land + r.landKills,
      charge: s.charge + r.chargeKills,
      push: s.push + r.pushKills,
    }),
    { land: 0, charge: 0, push: 0 }
  );
  console.log(
    JSON.stringify({
      name,
      games: n,
      p0Wins: wins,
      p1Wins: losses,
      draws,
      timeouts,
      errors: errors.map((e) => e.error),
      avgRounds,
      avgCaptures,
      killsByType: kills,
    })
  );
}

function run(name: string, config: GameConfig, games: number): void {
  const results: GameResult[] = [];
  for (let i = 0; i < games; i++) results.push(playGame(config));
  summarize(name, results);
}

function main(): void {
  // Promotion, default settings (side 6, 6/side, 4/8, growth 1).
  run("promotion-default-side6", PROMOTION_CONFIG, 30);
  // Bigger boards.
  run("promotion-side7", promotionConfigFor({ side: 7, piecesPerSide: 7 }), 10);
  run("promotion-side8", promotionConfigFor({ side: 8, piecesPerSide: 8 }), 10);
  // Ablation control: landing capture off should stall far more.
  run(
    "promotion-landing-off",
    promotionConfigFor({ landingEnabled: false }),
    30
  );
  // Ablation: charge off (landing still on) — the rulesheet's open question.
  run(
    "promotion-charge-off",
    promotionConfigFor({ chargeEnabled: false }),
    10
  );
  // Regression spot-check: Standard and Trail still complete.
  run("standard-regression", DEFAULT_CONFIG, 5);
  run("trail-regression", TRAIL_CONFIG, 5);
}

main();
