// Board configuration — zones and starting positions

import { hexDisk, hexRing, hexKey, parseKey } from "./hex";
import type { GameConfig, Hex } from "./types";
import { DEFAULT_CONFIG } from "./types";

export class Board {
  readonly config: GameConfig;
  readonly cells: Set<string>;
  readonly killbox: Set<string>;
  readonly fortress: Set<string>;
  // Per-player deploy zones. Deploy is a 2-player mechanic, so there are
  // always exactly two entries; seats 2-3 have none.
  readonly deployZone: Set<string>[];
  // Start hexes per seat, index = seat; one entry per player in the game.
  readonly startPositions: Hex[][];

  constructor(config: GameConfig = DEFAULT_CONFIG) {
    if (config.customTiles) {
      // --- Custom board from tile map ---
      const cells = new Set<string>();
      const killbox = new Set<string>();
      const fortress = new Set<string>();
      const d0 = new Set<string>();
      const d1 = new Set<string>();
      const s0: Hex[] = [];
      const s1: Hex[] = [];
      const s2: Hex[] = [];
      const s3: Hex[] = [];

      for (const [key, type] of Object.entries(config.customTiles)) {
        cells.add(key);
        if (type === "killbox") killbox.add(key);
        else if (type === "fortress") fortress.add(key);
        else if (type === "deploy0") d0.add(key);
        else if (type === "deploy1") d1.add(key);
        else if (type === "start0") s0.push(parseKey(key));
        else if (type === "start1") s1.push(parseKey(key));
        else if (type === "start2") s2.push(parseKey(key));
        else if (type === "start3") s3.push(parseKey(key));
      }
      // Only the seats in play get pieces; with 2 players any start2/start3
      // tiles are ordinary cells.
      const seats = [s0, s1, s2, s3].slice(0, Math.max(2, config.playerCount ?? 2));

      this.cells = cells;
      this.killbox = killbox;
      this.fortress = fortress;
      this.deployZone = [d0, d1];
      this.startPositions = seats;
      // Override piecesPerPlayer to match start tiles
      this.config = {
        ...config,
        piecesPerPlayer: Math.max(...seats.map((s) => s.length)),
        deployEnabled: d0.size > 0 || d1.size > 0,
      };
      return;
    }

    // --- Radius-based board ---
    this.config = config;
    this.cells = hexDisk(config.boardRadius);
    this.killbox = hexDisk(config.killboxRadius);
    this.fortress = new Set(
      hexRing(config.fortressRing).map((h) => hexKey(h.q, h.r))
    );
    // Starting positions
    const ring = hexRing(config.boardRadius);
    const half = Math.floor(ring.length / 2);
    const p0: Hex[] = [];
    const p1: Hex[] = [];
    const n = config.piecesPerPlayer;

    if (config.promotionMode) {
      // Promotion starts: the n outer-ring hexes closest in angle to
      // east (seat 0) and west (seat 1). This is the sim's placement
      // (hexring_promotion_v1.py _place_tokens); at radius 5, n=6 it
      // reproduces the rulesheet's six-token arcs exactly.
      // Island + Slide (D2) starts one ring in from the edge.
      const closer = config.closerStarts ?? !!config.islandMode;
      const [s0, s1] = promotionStartPositions(
        config.boardRadius,
        n,
        closer ? config.boardRadius - 1 : config.boardRadius
      );
      p0.push(...s0);
      p1.push(...s1);
    } else if (config.startLayout === "spread") {
      for (let i = 0; i < n; i++) {
        p0.push(ring[(i * 2) % ring.length]);
        p1.push(ring[(half + i * 2) % ring.length]);
      }
    } else {
      const groupStart0 = Math.floor(half / 2 - n / 2);
      const groupStart1 = half + Math.floor(half / 2 - n / 2);
      for (let i = 0; i < n; i++) {
        p0.push(ring[(groupStart0 + i) % ring.length]);
        p1.push(ring[(groupStart1 + i) % ring.length]);
      }
    }
    this.startPositions = [p0, p1];

    // Deploy zones
    if (config.deployEnabled) {
      const dRing = hexRing(config.deployZone);
      const dHalf = Math.floor(dRing.length / 2);
      const d0 = new Set<string>();
      const d1 = new Set<string>();
      for (let i = 0; i < dRing.length; i++) {
        const key = hexKey(dRing[i].q, dRing[i].r);
        if (i < dHalf) d0.add(key);
        else d1.add(key);
      }
      this.deployZone = [d0, d1];
    } else {
      this.deployZone = [new Set(), new Set()];
    }
  }

  onBoard(q: number, r: number): boolean {
    return this.cells.has(hexKey(q, r));
  }

  isKillbox(q: number, r: number): boolean {
    return this.killbox.has(hexKey(q, r));
  }

  /** Pit Trail: a Safe hex never becomes a Pit (config.safeCells). */
  isSafe(q: number, r: number): boolean {
    return !!this.config.safeCells?.includes(hexKey(q, r));
  }

  isFortress(q: number, r: number): boolean {
    return this.fortress.has(hexKey(q, r));
  }

  isDeployZone(q: number, r: number, player?: 0 | 1): boolean {
    const key = hexKey(q, r);
    if (player !== undefined) return this.deployZone[player].has(key);
    return this.deployZone[0].has(key) || this.deployZone[1].has(key);
  }
}

/** Promotion start arcs (see Board): outer-ring hexes nearest east / west. */
export function promotionStartPositions(
  radius: number,
  count: number,
  ringRadius: number = radius
): [Hex[], Hex[]] {
  const outer = hexRing(ringRadius);
  const ang = (h: Hex): number =>
    Math.atan2(1.5 * h.r, Math.sqrt(3) * h.q + (Math.sqrt(3) / 2) * h.r);
  const angDist = (a: number, center: number): number => {
    const d = Math.abs(a - center) % (2 * Math.PI);
    return Math.min(d, 2 * Math.PI - d);
  };
  const pick = (center: number, taken: Set<string>): Hex[] => {
    const ordered = [...outer].sort(
      (a, b) => angDist(ang(a), center) - angDist(ang(b), center)
    );
    const chosen: Hex[] = [];
    for (const h of ordered) {
      if (chosen.length >= count) break;
      const k = hexKey(h.q, h.r);
      if (taken.has(k)) continue;
      taken.add(k);
      chosen.push(h);
    }
    return chosen;
  };
  const taken = new Set<string>();
  const east = pick(0, taken);
  const west = pick(Math.PI, taken);
  return [east, west];
}
