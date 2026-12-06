// Corona: a placement game on a hex board with a pit.
//
// Rules
// - Players alternate placing one disc of their colour on any empty cell.
// - A disc's ring is its set of on-board neighbours (pit cells and
//   off-board cells are not neighbours). A ring "closes" when every cell
//   in it holds a disc.
// - A disc is judged exactly once: at the moment its ring closes. That is
//   either when the disc is placed into an already-full ring, or when the
//   placement fills the last empty cell around it. When judged, it turns
//   to the colour holding a strict majority of its ring; a tie leaves it.
// - All discs judged by one placement are judged together, on the board
//   as it stands after the placement and before any of them turn. Turning
//   never re-judges anything (no cascades). A judged disc is settled and
//   never changes again.
// - When the board is full, the player with more discs wins. A tie goes
//   to the second player, or is a draw, per the config.

import { DIRS, hexKey } from "../engine/hex";

export type Seat = 0 | 1;
export type CoronaPit = "none" | "small" | "large";

export interface CoronaConfig {
  /** Board radius: 3 (37 cells) to 6 (127 cells) before the pit. */
  radius: 3 | 4 | 5 | 6;
  /** Centre pit: none, the centre cell, or the centre plus its ring (7). */
  pit: CoronaPit;
  /** Equal disc counts at the end: the second player wins, or a draw. */
  ties: "second" | "draw";
}

// Buster's registry: R5 (side 6, 84 playable cells) with the 7-hex Pit.
export const CORONA_DEFAULTS: CoronaConfig = { radius: 5, pit: "large", ties: "second" };

export interface CoronaBoard {
  config: CoronaConfig;
  cells: { q: number; r: number }[];
  index: Map<string, number>;
  /** Ring of each cell: indices of its on-board neighbours. */
  nbrs: number[][];
  /** Pit cells, for drawing only. */
  pit: { q: number; r: number }[];
}

export interface CoronaState {
  /** -1 empty, else the seat whose disc is there. */
  owner: Int8Array;
  /** Empty cells in each cell's ring. */
  emptyNbrs: Int8Array;
  /** 1 once a disc has been judged (its ring closed). */
  settled: Uint8Array;
  toMove: Seat;
  empties: number;
  lastMove: number;
  winner: Seat | "draw" | null;
}

export interface CoronaMoveResult {
  state: CoronaState;
  /** Discs judged by this placement (including ones that kept colour). */
  judged: number[];
  /** Judged discs that changed colour. */
  turned: number[];
}

function pitRadius(pit: CoronaPit): number {
  return pit === "none" ? -1 : pit === "small" ? 0 : 1;
}

export function normalizeCoronaConfig(raw: unknown): CoronaConfig {
  const r = (raw ?? {}) as Partial<CoronaConfig>;
  return {
    radius: [3, 4, 5, 6].includes(r.radius as number) ? (r.radius as CoronaConfig["radius"]) : CORONA_DEFAULTS.radius,
    pit: r.pit === "none" || r.pit === "small" || r.pit === "large" ? r.pit : CORONA_DEFAULTS.pit,
    ties: r.ties === "draw" || r.ties === "second" ? r.ties : CORONA_DEFAULTS.ties,
  };
}

export function buildCoronaBoard(config: CoronaConfig): CoronaBoard {
  const R = config.radius, P = pitRadius(config.pit);
  const dist = (q: number, r: number) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
  const cells: { q: number; r: number }[] = [], pit: { q: number; r: number }[] = [];
  const index = new Map<string, number>();
  for (let q = -R; q <= R; q++)
    for (let r = -R; r <= R; r++) {
      const d = dist(q, r);
      if (d > R) continue;
      if (d <= P) { pit.push({ q, r }); continue; }
      index.set(hexKey(q, r), cells.length);
      cells.push({ q, r });
    }
  const nbrs = cells.map(({ q, r }) =>
    DIRS.map(([dq, dr]) => index.get(hexKey(q + dq, r + dr))).filter((i): i is number => i !== undefined)
  );
  return { config, cells, index, nbrs, pit };
}

export function initialCoronaState(board: CoronaBoard): CoronaState {
  const n = board.cells.length;
  return {
    owner: new Int8Array(n).fill(-1),
    emptyNbrs: Int8Array.from(board.nbrs, (ns) => ns.length),
    settled: new Uint8Array(n),
    toMove: 0,
    empties: n,
    lastMove: -1,
    winner: null,
  };
}

export function legalCoronaMoves(state: CoronaState): number[] {
  if (state.winner !== null) return [];
  const out: number[] = [];
  for (let i = 0; i < state.owner.length; i++) if (state.owner[i] === -1) out.push(i);
  return out;
}

/** The discs a placement at `cell` would judge, and the colour each ends up. */
export function previewCoronaMove(
  board: CoronaBoard,
  state: CoronaState,
  cell: number
): { judged: number[]; result: Seat[] } {
  const judged: number[] = [];
  if (state.emptyNbrs[cell] === 0) judged.push(cell);
  for (const n of board.nbrs[cell]) if (state.owner[n] !== -1 && state.emptyNbrs[n] === 1) judged.push(n);
  const result = judged.map((c) => {
    let mine = 0, theirs = 0;
    const colour = c === cell ? state.toMove : (state.owner[c] as Seat);
    for (const n of board.nbrs[c]) {
      const o = n === cell ? state.toMove : state.owner[n];
      if (o === colour) mine++;
      else theirs++;
    }
    return (theirs > mine ? 1 - colour : colour) as Seat;
  });
  return { judged, result };
}

export function applyCoronaMove(board: CoronaBoard, state: CoronaState, cell: number): CoronaMoveResult {
  if (state.winner !== null || state.owner[cell] !== -1) throw new Error("Illegal Corona move");
  const { judged, result } = previewCoronaMove(board, state, cell);
  const owner = state.owner.slice(), emptyNbrs = state.emptyNbrs.slice(), settled = state.settled.slice();
  owner[cell] = state.toMove;
  for (const n of board.nbrs[cell]) emptyNbrs[n]--;
  const turned: number[] = [];
  judged.forEach((c, k) => {
    if (owner[c] !== result[k]) turned.push(c);
    owner[c] = result[k];
    settled[c] = 1;
  });
  const empties = state.empties - 1;
  let winner: CoronaState["winner"] = null;
  if (empties === 0) {
    const [a, b] = countDiscs(owner);
    winner = a > b ? 0 : b > a ? 1 : board.config.ties === "second" ? 1 : "draw";
  }
  return {
    state: { owner, emptyNbrs, settled, toMove: (1 - state.toMove) as Seat, empties, lastMove: cell, winner },
    judged,
    turned,
  };
}

export function countDiscs(owner: Int8Array): [number, number] {
  let a = 0, b = 0;
  for (let i = 0; i < owner.length; i++) if (owner[i] === 0) a++; else if (owner[i] === 1) b++;
  return [a, b];
}

export function countSettled(state: CoronaState): [number, number] {
  let a = 0, b = 0;
  for (let i = 0; i < state.owner.length; i++)
    if (state.settled[i]) { if (state.owner[i] === 0) a++; else if (state.owner[i] === 1) b++; }
  return [a, b];
}
