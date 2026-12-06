// Core game logic: state management, move generation, move application

import { DIRS, hexKey, parseKey } from "./hex";
import { Board } from "./board";
import { MAX_PLAYERS, MIN_PLAYERS, seatName } from "./players";
import type {
  GameState,
  GameConfig,
  Piece,
  PlayerId,
  Move,
  ChainHop,
  TurnResult,
  Winner,
} from "./types";
import { DEFAULT_CONFIG } from "./types";

export class Game {
  readonly board: Board;
  state: GameState;

  constructor(config: GameConfig = DEFAULT_CONFIG) {
    this.board = new Board(config);
    validateConfig(this.board);
    this.state = this.createInitialState();
  }

  private createInitialState(): GameState {
    const pieces: Record<number, Piece> = {};
    let id = 0;
    const kinds = this.board.config.pieceKinds ?? {};
    const steps = this.board.config.pieceSteps ?? {};
    const seats = this.board.startPositions.length;
    for (let player = 0; player < seats; player++) {
      for (const pos of this.board.startPositions[player]) {
        const kind = kinds[hexKey(pos.q, pos.r)];
        const n = steps[hexKey(pos.q, pos.r)];
        pieces[id] = {
          id,
          player: player as PlayerId,
          q: pos.q,
          r: pos.r,
          ...(kind ? { kind } : {}),
          ...(n ? { steps: n } : {}),
          // Promotion: every token starts as a Pawn with 0 power.
          ...(this.board.config.promotionMode
            ? { promotionRank: 0 as const, promotionPower: 0 }
            : {}),
        };
        id++;
      }
    }
    const reserve = this.board.config.deployEnabled ? this.board.config.reservePieces : 0;
    const state: GameState = {
      pieces,
      nextPieceId: id,
      currentPlayer: this.turnOrder()[0],
      winner: null,
      positionHistory: {},
      turnCount: 0,
      reservePieces: Array(seats).fill(reserve),
      totalDeployed: Array(seats).fill(0),
      deadCells: [],
      eliminated: [],
      promotionQuietRounds: 0,
      promotionRoundHadCapture: false,
      trailQuietPlies: 0,
      trailTrapped: [],
    };
    // Record initial position
    this.recordPosition(state);
    // Trail: the first seat also "starts its turn" — knock it out if it
    // has no legal move (only possible on a degenerate board)
    if (this.board.config.winCondition === "no_move_loses") {
      this.settleTurnStart(state);
    }
    return state;
  }

  // --- Players / turn order ---

  get playerCount(): number {
    return this.board.startPositions.length;
  }

  /** Seats in turn order (config.turnOrder, or 0, 1, 2, ...). */
  turnOrder(): PlayerId[] {
    return (
      this.board.config.turnOrder ??
      Array.from({ length: this.playerCount }, (_, i) => i as PlayerId)
    );
  }

  isEliminated(state: GameState, player: PlayerId): boolean {
    return (state.eliminated ?? []).includes(player);
  }

  /** Seats still in the game, in turn order. */
  alivePlayers(state: GameState): PlayerId[] {
    return this.turnOrder().filter((p) => !this.isEliminated(state, p));
  }

  /** The next seat after `from` in turn order that is still in the game. */
  nextAlive(state: GameState, from: PlayerId): PlayerId {
    const order = this.turnOrder();
    const at = order.indexOf(from);
    for (let k = 1; k <= order.length; k++) {
      const p = order[(at + k) % order.length];
      if (!this.isEliminated(state, p)) return p;
    }
    return from;
  }

  /**
   * Trail: state.currentPlayer is about to start their turn. Any seat
   * that starts its turn with no legal move is eliminated (pieces stay
   * as obstacles) and play passes on; the last seat standing wins.
   */
  private settleTurnStart(state: GameState): TurnResult {
    const out: PlayerId[] = [];
    while (!this.allMoves(state, state.currentPlayer).length) {
      const loser = state.currentPlayer;
      state.eliminated.push(loser);
      out.push(loser);
      const alive = this.alivePlayers(state);
      // Seats go out one at a time, so exactly one is left at the end
      if (alive.length <= 1) {
        const w = alive[0];
        state.winner = w;
        state.winReason = `${seatName(loser)} has no legal moves — ${seatName(w)} wins!`;
        return { winner: w, winReason: state.winReason, eliminated: out };
      }
      state.currentPlayer = this.nextAlive(state, loser);
    }
    return { winner: null, eliminated: out };
  }

  reset(): void {
    this.state = this.createInitialState();
  }

  // --- Helpers ---

  private piecesAt(
    state: GameState,
    q: number,
    r: number
  ): Piece[] {
    return Object.values(state.pieces).filter(
      (p) => p.q === q && p.r === r
    );
  }

  private occupied(state: GameState, q: number, r: number): boolean {
    return this.piecesAt(state, q, r).length > 0;
  }

  private pieceCount(state: GameState, player: 0 | 1): number {
    return Object.values(state.pieces).filter((p) => p.player === player)
      .length;
  }

  // --- Position history (threefold repetition) ---

  private boardHash(state: GameState): string {
    const pcs = Object.values(state.pieces)
      .map((p) => `${p.player},${p.q},${p.r}`)
      .sort();
    const dead = (state.deadCells ?? []).slice().sort().join(",");
    return pcs.join("|") + ":" + state.currentPlayer + ":" + dead;
  }

  // Trail mode: a cell is unplayable if it died earlier this game
  private isDead(state: GameState, q: number, r: number): boolean {
    return (state.deadCells ?? []).includes(hexKey(q, r));
  }

  private recordPosition(state: GameState): number {
    const h = this.boardHash(state);
    state.positionHistory[h] = (state.positionHistory[h] || 0) + 1;
    return state.positionHistory[h];
  }

  // --- Win condition ---

  checkWinner(state: GameState): Winner {
    // Trail (no_move_loses) is decided in executeTurn / by move
    // availability, not by piece counts — pieces are never captured.
    if (this.board.config.winCondition === "no_move_loses") return null;
    const r = this.pieceCount(state, 0);
    const b = this.pieceCount(state, 1);
    const pp = this.board.config.piecesPerPlayer;
    const wc = this.board.config.winCondition;
    const kt = this.board.config.killTarget;

    if (wc === "eliminate_all") {
      if (r === 0 && b === 0) return "draw";
      if (r === 0) return 1;
      if (b === 0) return 0;
      return null;
    }

    if (wc === "last_standing") {
      // Win when opponent has 0 pieces left
      if (r === 0 && b === 0) return "draw";
      if (r === 0) return 1;
      if (b === 0) return 0;
      return null;
    }

    // first_to_kills (default)
    // Total pieces a player has ever had = starting + deployed from reserve
    const redTotal = pp + (state.totalDeployed?.[0] ?? 0);
    const blueTotal = pp + (state.totalDeployed?.[1] ?? 0);
    const redLost = redTotal - r;
    const blueLost = blueTotal - b;

    // Both eliminated enough — compare who has more
    if (redLost >= kt && blueLost >= kt) {
      if (r > b) return 0;
      if (b > r) return 1;
      return "draw";
    }
    // One side lost enough pieces
    if (r === 0 || redLost >= kt) return 1;
    if (b === 0 || blueLost >= kt) return 0;
    return null;
  }

  private checkThreefoldRepetition(state: GameState): Winner {
    const repeats = this.recordPosition(state);
    if (repeats >= 3) {
      const r = this.pieceCount(state, 0);
      const b = this.pieceCount(state, 1);
      const pp = this.board.config.piecesPerPlayer;
      const redKills = (pp + (state.totalDeployed?.[1] ?? 0)) - b;
      const blueKills = (pp + (state.totalDeployed?.[0] ?? 0)) - r;
      if (redKills > blueKills) return 0;
      if (blueKills > redKills) return 1;
      if (r > b) return 0;
      if (b > r) return 1;
      return "draw";
    }
    return null;
  }

  // --- Move generation ---

  /**
   * Fair Start: the destination banned for this piece, if any. The
   * ban exists only while exactly one move has been played (one dead
   * hex), the mover is not the seat that played it, and this piece is
   * sitting on the mirror image of that move's source hex — its
   * mirror destination is then off limits for this one decision.
   */
  private fairStartBannedDest(
    state: GameState,
    piece: Piece
  ): { q: number; r: number } | null {
    const cfg = this.board.config;
    if (!cfg.fairStart || !cfg.trailMode) return null;
    const fm = state.firstMove;
    if (!fm) return null;
    if ((state.deadCells?.length ?? 0) !== 1) return null;
    if (piece.player !== state.currentPlayer) return null;
    if (piece.player === fm.player) return null;
    if (piece.q !== -fm.srcQ || piece.r !== -fm.srcR) return null;
    return { q: -fm.destQ, r: -fm.destR };
  }

  genMoves(state: GameState, piece: Piece): Move[] {
    const moves = this.genMovesInner(state, piece);
    const banned = this.fairStartBannedDest(state, piece);
    if (!banned || !moves.length) return moves;
    const filtered = moves.filter(
      (m) => !(m.destQ === banned.q && m.destR === banned.r)
    );
    if (filtered.length === moves.length) return moves; // ban not in list
    if (filtered.length > 0) return filtered;
    // The banned move is this piece's only move: the ban lifts if it
    // is also the mover's only move anywhere on the board.
    const mover = piece.player;
    const anyOther = Object.values(state.pieces).some(
      (p) =>
        p.player === mover &&
        p.id !== piece.id &&
        this.genMovesInner(state, p).length > 0
    );
    return anyOther ? filtered : moves;
  }

  // --- Promotion mode ---

  /**
   * Promotion (sim-validated 2026-11-27): tokens ending a round on
   * their own half (seat 0: q > 0, seat 1: q < 0; q == 0 counts for
   * neither) gain power and promote — Soldier at promotionSoldierAt,
   * Champion at promotionChampionAt. Promotion is permanent. Public
   * so the AI can score a simulated round-end the same way.
   */
  applyPromotionGrowth(state: GameState): void {
    const cfg = this.board.config;
    // Island / invasion: ranks come from where moves end and captures.
    if (this.promotionRule !== "growth") return;
    const soldierAt = cfg.promotionSoldierAt ?? 4;
    const championAt = cfg.promotionChampionAt ?? 8;
    const gain = cfg.promotionGrowthPerRound ?? 1;
    for (const piece of Object.values(state.pieces)) {
      const home = piece.player === 0 ? piece.q > 0 : piece.q < 0;
      if (!home) continue;
      const power = (piece.promotionPower ?? 0) + gain;
      piece.promotionPower = power;
      if (power >= championAt) piece.promotionRank = 2;
      else if (power >= soldierAt) piece.promotionRank = 1;
    }
  }

  // --- Island + Slide (see GameConfig.islandMode) ---

  /** Island ring on: Pawns promote on the island, Soldiers by capturing. */
  get islandPromotion(): boolean {
    return this.promotionRule === "island";
  }

  /**
   * How tokens rank up. growth: Promotion v1 home-half power. island:
   * Island + Slide. invasion: D2 (Pawn ends on the enemy outer ring).
   */
  get promotionRule(): "growth" | "island" | "invasion" | null {
    const cfg = this.board.config;
    if (!cfg.promotionMode) return null;
    if (cfg.islandMode && cfg.islandRing !== false) return "island";
    if (cfg.invasionRing) return "invasion";
    return "growth";
  }

  /** D2: the enemy outer ring for this seat (edge ring, enemy half). */
  isInvasionHex(player: PlayerId, q: number, r: number): boolean {
    const d = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
    return d === this.board.config.boardRadius && Game.onEnemyHalf(player, q);
  }

  /** The island ring: the hexes just outside the Pit. */
  isIslandHex(q: number, r: number): boolean {
    const d = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
    return d === this.board.config.killboxRadius + 1 && this.board.onBoard(q, r);
  }

  /** Seat 0's home is q > 0 and seat 1's is q < 0; the enemy half is the other. */
  static onEnemyHalf(player: PlayerId, q: number): boolean {
    return player === 0 ? q < 0 : q > 0;
  }

  /**
   * Slides a promoted piece could make, one per direction: it travels
   * until the next hex is off the board, the Pit, or a piece, and stops
   * before it. `blocker` is the enemy it stopped at, if any (with
   * slideKill on, that slide lands on it instead).
   */
  slideLines(
    state: GameState,
    piece: Piece
  ): { dest: [number, number]; path: [number, number][]; blocker?: Piece }[] {
    const cfg = this.board.config;
    if (!cfg.islandMode || cfg.slideEnabled === false || (piece.promotionRank ?? 0) < 1) return [];
    const out: { dest: [number, number]; path: [number, number][]; blocker?: Piece }[] = [];
    for (const [dq, dr] of DIRS) {
      const path: [number, number][] = [];
      let cq = piece.q;
      let cr = piece.r;
      for (;;) {
        const nq = cq + dq;
        const nr = cr + dr;
        if (!this.promotionPlayable(state, nq, nr)) break;
        cq = nq;
        cr = nr;
        path.push([cq, cr]);
      }
      const blocker = this.promotionEnemyAt(state, piece.player, cq + dq, cr + dr);
      out.push({ dest: [cq, cr], path, blocker });
    }
    return out;
  }

  /** Promotion: a hex a token may stand on — on the board, not the Pit. */
  private promotionPlayable(state: GameState, q: number, r: number): boolean {
    return (
      this.board.onBoard(q, r) &&
      !this.board.isKillbox(q, r) &&
      !this.occupied(state, q, r)
    );
  }

  private promotionEnemyAt(
    state: GameState,
    player: PlayerId,
    q: number,
    r: number
  ): Piece | undefined {
    const p = this.piecesAt(state, q, r)[0];
    return p && p.player !== player ? p : undefined;
  }

  /**
   * Promotion move generation, ported from hexring_promotion_v1.py
   * (legal_moves), minus the surround rule the rulesheet cut
   * (~0 captures everywhere) and with Charge / landing capture as
   * the config toggles say:
   * - MOVE: BFS up to rank+1 hexes through empty playable hexes.
   * - LAND_CAPTURE (Soldier/Champion, toggle on): move onto an enemy
   *   hex within range, path clear, and remove it.
   * - PUSH (any rank): shove an adjacent enemy 1 hex straight away
   *   and step into its hex; Pit / off-board destroys it.
   * - CHARGE (Soldier/Champion, toggle on): straight 1..range, then
   *   shove the enemy just past the stopping hex the same way.
   */
  private genPromotionMoves(state: GameState, piece: Piece): Move[] {
    const cfg = this.board.config;
    const moves: Move[] = [];
    const pid = piece.player;
    const rank = piece.promotionRank ?? 0;
    const range = rank + 1;

    // Plain moves: BFS through empty playable hexes.
    const seen = new Set<string>([hexKey(piece.q, piece.r)]);
    let frontier: [number, number][] = [[piece.q, piece.r]];
    for (let step = 0; step < range; step++) {
      const next: [number, number][] = [];
      for (const [cq, cr] of frontier) {
        for (const [dq, dr] of DIRS) {
          const nq = cq + dq;
          const nr = cr + dr;
          const key = hexKey(nq, nr);
          if (seen.has(key) || !this.promotionPlayable(state, nq, nr)) continue;
          seen.add(key);
          next.push([nq, nr]);
          moves.push({ type: "MOVE", pieceId: piece.id, destQ: nq, destR: nr });
        }
      }
      frontier = next;
    }

    // Landing capture: BFS again, enemy hexes are terminal destinations.
    if (cfg.promotionLandingEnabled && rank >= 1) {
      const seen2 = new Set<string>([hexKey(piece.q, piece.r)]);
      let frontier2: [number, number][] = [[piece.q, piece.r]];
      for (let step = 0; step < range; step++) {
        const next2: [number, number][] = [];
        for (const [cq, cr] of frontier2) {
          for (const [dq, dr] of DIRS) {
            const nq = cq + dq;
            const nr = cr + dr;
            const key = hexKey(nq, nr);
            if (
              seen2.has(key) ||
              !this.board.onBoard(nq, nr) ||
              this.board.isKillbox(nq, nr)
            )
              continue;
            seen2.add(key);
            const foe = this.promotionEnemyAt(state, pid, nq, nr);
            if (foe) {
              moves.push({
                type: "LAND_CAPTURE",
                pieceId: piece.id,
                destQ: nq,
                destR: nr,
                targetId: foe.id,
                isCapture: true,
              });
            } else if (!this.occupied(state, nq, nr)) {
              next2.push([nq, nr]);
            }
          }
        }
        frontier2 = next2;
      }
    }

    // Push: adjacent enemy, shove 1 hex straight away.
    for (const [dq, dr] of DIRS) {
      const aq = piece.q + dq;
      const ar = piece.r + dr;
      const foe = this.promotionEnemyAt(state, pid, aq, ar);
      if (!foe) continue;
      const bq = aq + dq;
      const br = ar + dr;
      const offBoard = !this.board.onBoard(bq, br);
      const intoPit = !offBoard && this.board.isKillbox(bq, br);
      if (offBoard || intoPit || this.promotionPlayable(state, bq, br)) {
        moves.push({
          type: "PUSH",
          pieceId: piece.id,
          destQ: aq,
          destR: ar,
          targetId: foe.id,
          pushDest: [bq, br],
          isCapture: offBoard || intoPit,
        });
      }
    }

    // Charge: straight line, stop, shove the enemy just past the stop.
    if (cfg.promotionChargeEnabled && rank >= 1) {
      for (const [dq, dr] of DIRS) {
        let cq = piece.q;
        let cr = piece.r;
        for (let step = 0; step < range; step++) {
          cq += dq;
          cr += dr;
          if (!this.promotionPlayable(state, cq, cr)) break;
          const fq = cq + dq;
          const fr = cr + dr;
          const foe = this.promotionEnemyAt(state, pid, fq, fr);
          if (!foe) continue;
          const bq = fq + dq;
          const br = fr + dr;
          const offBoard = !this.board.onBoard(bq, br);
          const intoPit = !offBoard && this.board.isKillbox(bq, br);
          if (offBoard || intoPit || this.promotionPlayable(state, bq, br)) {
            moves.push({
              type: "CHARGE",
              pieceId: piece.id,
              destQ: cq,
              destR: cr,
              targetId: foe.id,
              pushDest: [bq, br],
              isCapture: offBoard || intoPit,
            });
          }
        }
      }
    }

    // Island: Soldier/Champion slide. Movement only — a slide that
    // stops next to an enemy does not take it (unless slideKill, the
    // comparison toggle). Hexes a walk already reaches stay plain moves.
    if (cfg.islandMode) {
      const walkable = new Set(moves.filter((m) => m.type === "MOVE").map((m) => hexKey(m.destQ, m.destR)));
      for (const line of this.slideLines(state, piece)) {
        const [dq, dr] = line.dest;
        if (cfg.slideKill && line.blocker) {
          moves.push({
            type: "SLIDE",
            pieceId: piece.id,
            destQ: line.blocker.q,
            destR: line.blocker.r,
            targetId: line.blocker.id,
            isCapture: true,
          });
        }
        if (line.path.length > 0 && !walkable.has(hexKey(dq, dr))) {
          moves.push({ type: "SLIDE", pieceId: piece.id, destQ: dq, destR: dr });
        }
      }
    }

    return moves;
  }

  private genMovesInner(state: GameState, piece: Piece): Move[] {
    const moves: Move[] = [];
    const pid = piece.player;
    const cfg = this.board.config;

    // PROMOTION — its own move set (above); nothing else applies.
    if (cfg.promotionMode) {
      return this.genPromotionMoves(state, piece);
    }

    // TRAIL — the only move: travel up to trailMoveRange hexes through
    // empty, live, non-pit hexes (BFS; pieces, pits and dead hexes all
    // block the path, not just the destination). Piece kinds:
    // scout = range 3; hopper = soldier move plus a straight 2-hex
    // hop over anything to a live empty hex.
    if (cfg.trailMode) {
      const kind = piece.kind ?? "soldier";
      // Pit Trail pieces carry their own number (Scout 1, Runner 2, Strider 3)
      const range = piece.steps ?? (kind === "scout" ? 3 : cfg.trailMoveRange);
      const seen = new Set<string>([hexKey(piece.q, piece.r)]);
      let frontier: [number, number][] = [[piece.q, piece.r]];
      if (cfg.trailExact) {
        // Pit Trail: exactly `range` steps, turning allowed, never the
        // same hex twice (the start included), every hex on the way and
        // the end live, empty and not a Pit.
        const open = (q: number, r: number) =>
          this.board.onBoard(q, r) &&
          !this.board.isKillbox(q, r) &&
          !this.isDead(state, q, r) &&
          !this.occupied(state, q, r);
        const path = new Set<string>([hexKey(piece.q, piece.r)]);
        const ends = new Set<string>();
        const walk = (q: number, r: number, left: number) => {
          if (left === 0) {
            ends.add(hexKey(q, r));
            return;
          }
          for (const [dq, dr] of DIRS) {
            const nq = q + dq;
            const nr = r + dr;
            const key = hexKey(nq, nr);
            if (path.has(key) || !open(nq, nr)) continue;
            path.add(key);
            walk(nq, nr, left - 1);
            path.delete(key);
          }
        };
        walk(piece.q, piece.r, range);
        for (const key of ends) {
          const { q, r } = parseKey(key);
          seen.add(key);
          moves.push({ type: "MOVE", destQ: q, destR: r, pieceId: piece.id });
        }
        frontier = [];
      }
      for (let step = 0; step < (cfg.trailExact ? 0 : range); step++) {
        const next: [number, number][] = [];
        for (const [cq, cr] of frontier) {
          for (const [dq, dr] of DIRS) {
            const nq = cq + dq;
            const nr = cr + dr;
            const key = hexKey(nq, nr);
            if (seen.has(key)) continue;
            if (!this.board.onBoard(nq, nr)) continue;
            if (this.board.isKillbox(nq, nr)) continue;
            if (this.isDead(state, nq, nr)) continue;
            if (this.occupied(state, nq, nr)) continue;
            seen.add(key);
            next.push([nq, nr]);
            moves.push({
              type: "MOVE",
              destQ: nq,
              destR: nr,
              pieceId: piece.id,
            });
          }
        }
        frontier = next;
      }
      if (kind === "hopper") {
        for (const [dq, dr] of DIRS) {
          const nq = piece.q + 2 * dq;
          const nr = piece.r + 2 * dr;
          const key = hexKey(nq, nr);
          if (seen.has(key)) continue; // already reachable on foot
          if (!this.board.onBoard(nq, nr)) continue;
          if (this.board.isKillbox(nq, nr)) continue;
          if (this.isDead(state, nq, nr)) continue;
          if (this.occupied(state, nq, nr)) continue;
          // The hex in between may be anything: piece, pit, dead hex.
          moves.push({
            type: "MOVE",
            destQ: nq,
            destR: nr,
            pieceId: piece.id,
          });
        }
      }
      // Founder's rule: a move may not both start and end on Safe.
      if (cfg.trailSafeToSafeBan && this.board.isSafe(piece.q, piece.r)) {
        return moves.filter((m) => !this.board.isSafe(m.destQ, m.destR));
      }
      return moves;
    }

    for (const [dq, dr] of DIRS) {
      const nq = piece.q + dq;
      const nr = piece.r + dr;
      if (!this.board.onBoard(nq, nr)) continue;

      const occ = this.piecesAt(state, nq, nr);

      // MOVE — step to empty, non-killbox hex
      if (!occ.length && !this.board.isKillbox(nq, nr)) {
        moves.push({ type: "MOVE", destQ: nq, destR: nr, pieceId: piece.id });
      }

      // PUSH — shove adjacent enemy (simple push always available; chain push as extra option)
      if (cfg.pushEnabled && occ.length && occ[0].player !== pid) {
        const target = occ[0];
        const blocked = cfg.fortressBlocksPush && this.board.isFortress(nq, nr);
        if (!blocked) {
          // Simple push — always available as an option
          const pq = nq + dq;
          const pr = nr + dr;
          const offBoard = !this.board.onBoard(pq, pr);
          const intoKillbox = !offBoard && this.board.isKillbox(pq, pr);
          const pushable =
            (offBoard && cfg.pushOffBoard) ||
            (intoKillbox && cfg.pushIntoKillbox) ||
            (!offBoard && !intoKillbox && !this.occupied(state, pq, pr));
          if (pushable) {
            moves.push({
              type: "PUSH",
              destQ: nq,
              destR: nr,
              pieceId: piece.id,
              targetId: target.id,
              pushDest: [pq, pr],
            });
          }

          // Chain push — additional option when there's a line of 2+ pieces
          if (cfg.chainPush) {
            const chainIds: number[] = [];
            let cq = nq, cr = nr;
            let chainBlocked = false;
            while (true) {
              const cp = this.piecesAt(state, cq, cr);
              if (!cp.length) break;
              if (cfg.fortressBlocksPush && this.board.isFortress(cq, cr) && chainIds.length > 0) {
                chainBlocked = true; break;
              }
              chainIds.push(cp[0].id);
              cq += dq;
              cr += dr;
              if (!this.board.onBoard(cq, cr)) break;
            }
            // Only generate chain push if there are 2+ pieces in the line
            // (single piece is already covered by simple push above)
            if (!chainBlocked && chainIds.length >= 2) {
              const cOffBoard = !this.board.onBoard(cq, cr);
              const cIntoKillbox = !cOffBoard && this.board.isKillbox(cq, cr);
              const cPushable =
                (cOffBoard && cfg.pushOffBoard) ||
                (cIntoKillbox && cfg.pushIntoKillbox) ||
                (!cOffBoard && !cIntoKillbox && !this.occupied(state, cq, cr));
              if (cPushable) {
                moves.push({
                  type: "PUSH",
                  destQ: nq,
                  destR: nr,
                  pieceId: piece.id,
                  targetId: target.id,
                  pushDest: [nq + dq, nr + dr],
                  chainPushIds: chainIds,
                });
              }
            }
          }
        }
      }

      // JUMP — leap over adjacent piece
      if (occ.length) {
        const isEnemy = occ[0].player !== pid;
        const canJumpThis =
          (isEnemy && cfg.jumpOverEnemy) || (!isEnemy && cfg.jumpOverFriendly);
        if (canJumpThis) {
          const lq = nq + dq;
          const lr = nr + dr;
          const landable = this.board.onBoard(lq, lr) && !this.occupied(state, lq, lr);
          const fortressBlocked = cfg.fortressBlocksJump && this.board.isFortress(nq, nr);
          if (landable && !fortressBlocked) {
            const isSacrifice = this.board.isKillbox(lq, lr);
            if (!isSacrifice || cfg.sacrificeJumps) {
              const capture = isEnemy && cfg.captureOnJump;
              moves.push({
                type: "JUMP",
                destQ: lq,
                destR: lr,
                pieceId: piece.id,
                targetId: occ[0].id,
                isCapture: capture,
                jumpOver: [nq, nr],
                sacrifice: isSacrifice,
              });
            }
          }
        }
      }
    }

    // CHAIN JUMP (DFS)
    if (cfg.chainJumps) {
      const maxLen = cfg.maxChainLength;
      const chainResults: ChainHop[][] = [];
      const chainDFS = (
        q: number,
        r: number,
        visited: Set<number>,
        hops: ChainHop[]
      ) => {
        // Record current position as a valid chain stop
        if (hops.length >= 2) {
          chainResults.push(hops);
        }
        for (const [dq, dr] of DIRS) {
          const nq = q + dq;
          const nr = r + dr;
          const lq = nq + dq;
          const lr = nr + dr;
          if (!this.board.onBoard(nq, nr) || !this.board.onBoard(lq, lr))
            continue;
          const occ = this.piecesAt(state, nq, nr);
          if (!occ.length) continue;
          const isEnemy = occ[0].player !== pid;
          const canJumpThis =
            (isEnemy && cfg.jumpOverEnemy) || (!isEnemy && cfg.jumpOverFriendly);
          if (!canJumpThis) continue;
          if (cfg.fortressBlocksJump && this.board.isFortress(nq, nr)) continue;
          const jid = occ[0].id;
          if (visited.has(jid)) continue;
          if (
            this.occupied(state, lq, lr) &&
            !(lq === piece.q && lr === piece.r)
          )
            continue;
          if (hops.length >= maxLen) continue;

          const nv = new Set(visited);
          nv.add(jid);
          const newHops: ChainHop[] = [
            ...hops,
            { q: lq, r: lr, targetId: jid, isEnemy },
          ];

          if (this.board.isKillbox(lq, lr)) {
            // Sacrifice — ends chain
            if (cfg.sacrificeJumps && newHops.length >= 2)
              chainResults.push(newHops);
          } else {
            chainDFS(lq, lr, nv, newHops);
          }
        }
      };

      chainDFS(piece.q, piece.r, new Set(), []);

      for (const chain of chainResults) {
        const last = chain[chain.length - 1];
        const enemyKills = cfg.captureOnJump
          ? chain.filter((h) => h.isEnemy).length
          : 0;
        moves.push({
          type: "CHAIN_JUMP",
          destQ: last.q,
          destR: last.r,
          pieceId: piece.id,
          chainTargets: chain.map((h) => h.targetId),
          chainHops: chain,
          enemyKills,
          sacrifice: this.board.isKillbox(last.q, last.r),
        });
      }
    }

    // Push after jump — generate variants with a follow-up push
    if (cfg.pushAfterJump && cfg.pushEnabled) {
      const jumpMoves = moves.filter(
        (m) => (m.type === "JUMP" || m.type === "CHAIN_JUMP") && !m.sacrifice
      );
      for (const jm of jumpMoves) {
        const pushVariants = this.genFollowUpPushes(state, jm, piece);
        moves.push(...pushVariants);
      }
    }

    return moves;
  }

  private genFollowUpPushes(state: GameState, jumpMove: Move, piece: Piece): Move[] {
    const results: Move[] = [];
    const cfg = this.board.config;
    const landQ = jumpMove.destQ;
    const landR = jumpMove.destR;

    // Simulate the jump to see what pieces are left
    // (captures remove enemies, chain jumps remove multiple)
    const removedIds = new Set<number>();
    if (jumpMove.type === "JUMP" && jumpMove.isCapture) {
      removedIds.add(jumpMove.targetId!);
    } else if (jumpMove.type === "CHAIN_JUMP" && jumpMove.chainTargets) {
      for (const tid of jumpMove.chainTargets) {
        const t = state.pieces[tid];
        if (t && t.player !== piece.player) removedIds.add(tid);
      }
    }

    for (const [dq, dr] of DIRS) {
      const nq = landQ + dq;
      const nr = landR + dr;
      if (!this.board.onBoard(nq, nr)) continue;

      // Find enemy at adjacent position (not removed by the jump)
      const target = Object.values(state.pieces).find(
        (p) => p.q === nq && p.r === nr && p.player !== piece.player && !removedIds.has(p.id)
      );
      if (!target) continue;
      if (cfg.fortressBlocksPush && this.board.isFortress(nq, nr)) continue;

      if (cfg.chainPush) {
        // Chain push from the follow-up
        const chainIds: number[] = [];
        let cq = nq, cr = nr;
        let blocked = false;
        while (true) {
          // Skip the jumping piece's original position (it will have moved)
          const cp = Object.values(state.pieces).find(
            (p) => p.q === cq && p.r === cr && !removedIds.has(p.id) && p.id !== piece.id
          );
          if (!cp) break;
          if (cfg.fortressBlocksPush && this.board.isFortress(cq, cr) && chainIds.length > 0) {
            blocked = true; break;
          }
          chainIds.push(cp.id);
          cq += dq;
          cr += dr;
          if (!this.board.onBoard(cq, cr)) break;
        }
        if (blocked || !chainIds.length) continue;
        const offBoard = !this.board.onBoard(cq, cr);
        const intoKillbox = !offBoard && this.board.isKillbox(cq, cr);
        // Check the end position isn't occupied (excluding removed/moved pieces)
        const endOccupied = !offBoard && !intoKillbox && Object.values(state.pieces).some(
          (p) => p.q === cq && p.r === cr && !removedIds.has(p.id) && p.id !== piece.id
        );
        const pushable =
          (offBoard && cfg.pushOffBoard) ||
          (intoKillbox && cfg.pushIntoKillbox) ||
          (!offBoard && !intoKillbox && !endOccupied);
        if (pushable) {
          results.push({
            ...jumpMove,
            followUpPush: {
              targetId: target.id,
              pushDest: [nq + dq, nr + dr],
              chainPushIds: chainIds,
            },
          });
        }
      } else {
        // Simple push
        const pq = nq + dq;
        const pr = nr + dr;
        const offBoard = !this.board.onBoard(pq, pr);
        const intoKillbox = !offBoard && this.board.isKillbox(pq, pr);
        // Check destination isn't occupied (excluding pieces removed by jump and the jumping piece itself)
        const destOccupied = !offBoard && !intoKillbox && Object.values(state.pieces).some(
          (p) => p.q === pq && p.r === pr && !removedIds.has(p.id) && p.id !== piece.id
        );
        const pushable =
          (offBoard && cfg.pushOffBoard) ||
          (intoKillbox && cfg.pushIntoKillbox) ||
          (!offBoard && !intoKillbox && !destOccupied);
        if (pushable) {
          results.push({
            ...jumpMove,
            followUpPush: {
              targetId: target.id,
              pushDest: [pq, pr],
            },
          });
        }
      }
    }
    return results;
  }

  allMoves(state: GameState, player?: PlayerId): Move[] {
    const p = player ?? state.currentPlayer;
    // An eliminated seat never moves again (its pieces are just obstacles)
    if (this.isEliminated(state, p)) return [];
    const moves: Move[] = [];
    for (const piece of Object.values(state.pieces)) {
      if (piece.player === p) moves.push(...this.genMoves(state, piece));
    }
    // Promotion: a seat with no legal move passes its turn (the sim's
    // [('pass',)]), so rounds — and growth — keep their shape instead
    // of the turn being skipped outright.
    if (this.board.config.promotionMode && moves.length === 0) {
      moves.push({ type: "PASS", pieceId: -1, destQ: 0, destR: 0 });
    }
    // DEPLOY moves — place a reserve piece on an empty hex in player's deploy zone
    const zone = this.board.deployZone[p];
    if (this.board.config.deployEnabled && zone && state.reservePieces[p] > 0) {
      for (const key of zone) {
        const { q, r } = parseKey(key);
        if (!this.occupied(state, q, r) && !this.board.isKillbox(q, r)) {
          moves.push({
            type: "DEPLOY",
            pieceId: -1, // no existing piece
            destQ: q,
            destR: r,
          });
        }
      }
    }
    return moves;
  }

  // --- Apply move (mutates state) ---

  applyMove(state: GameState, move: Move): void {
    // DEPLOY doesn't use an existing piece
    if (move.type === "DEPLOY") {
      const player = state.currentPlayer;
      const id = state.nextPieceId++;
      state.pieces[id] = {
        id,
        player,
        q: move.destQ,
        r: move.destR,
      };
      state.reservePieces[player]--;
      state.totalDeployed[player]++;
      return;
    }

    const piece = state.pieces[move.pieceId];
    if (!piece) return;

    // Island: promotion happens the moment a move ends, so note the
    // mover's rank, start hex and the enemy count first.
    const rule = this.promotionRule;
    const island = rule === "island" || rule === "invasion"
      ? {
          rank: piece.promotionRank ?? 0,
          fromQ: piece.q,
          fromR: piece.r,
          enemies: this.pieceCount(state, (1 - piece.player) as 0 | 1),
        }
      : null;

    this.applyMoveInner(state, move, piece);

    if (island && state.pieces[piece.id]) {
      const captured = this.pieceCount(state, (1 - piece.player) as 0 | 1) < island.enemies;
      const reached =
        rule === "island"
          ? this.isIslandHex(piece.q, piece.r)
          : this.isInvasionHex(piece.player, piece.q, piece.r);
      if (island.rank === 0 && reached) {
        // Pawn → Soldier: ended its move on the island ring (Island) or
        // on the enemy outer ring (D2).
        piece.promotionRank = 1;
      } else if (
        island.rank === 1 &&
        captured &&
        (Game.onEnemyHalf(piece.player, island.fromQ) ||
          Game.onEnemyHalf(piece.player, piece.q) ||
          (rule === "island" && this.isIslandHex(island.fromQ, island.fromR)))
      ) {
        // Soldier → Champion: a capture made on the enemy half (the
        // capturing piece started or ended there), or (Island) from the
        // island ring.
        piece.promotionRank = 2;
      }
    }
  }

  private applyMoveInner(state: GameState, move: Move, piece: Piece): void {
    if (move.type === "SLIDE") {
      // Island: straight slide. Only slideKill slides carry a target.
      if (move.targetId !== undefined) delete state.pieces[move.targetId];
      piece.q = move.destQ;
      piece.r = move.destR;
    } else if (move.type === "MOVE") {
      // Trail: the hex the piece leaves dies permanently (Pit Trail:
      // unless it is Safe)
      if (this.board.config.trailMode && !this.board.isSafe(piece.q, piece.r)) {
        const key = hexKey(piece.q, piece.r);
        state.deadCells = state.deadCells ?? [];
        if (!state.deadCells.includes(key)) state.deadCells.push(key);
      }
      piece.q = move.destQ;
      piece.r = move.destR;
      if (this.board.isKillbox(piece.q, piece.r)) {
        delete state.pieces[piece.id];
      }
    } else if (move.type === "PUSH") {
      piece.q = move.destQ;
      piece.r = move.destR;
      this.applyPush(state, move.targetId!, move.pushDest!, move.chainPushIds);
    } else if (move.type === "LAND_CAPTURE") {
      // Promotion: the enemy on the destination hex is removed.
      delete state.pieces[move.targetId!];
      piece.q = move.destQ;
      piece.r = move.destR;
    } else if (move.type === "CHARGE") {
      // Promotion: move to the stopping hex, then shove the enemy
      // just past it (Pit / off-board destroys it, via applyPush).
      piece.q = move.destQ;
      piece.r = move.destR;
      this.applyPush(state, move.targetId!, move.pushDest!);
    } else if (move.type === "PASS") {
      // Promotion: a seat with no legal move passes; nothing moves.
    } else if (move.type === "JUMP") {
      piece.q = move.destQ;
      piece.r = move.destR;
      if (move.isCapture) delete state.pieces[move.targetId!];
      if (this.board.isKillbox(piece.q, piece.r)) {
        delete state.pieces[piece.id];
      }
      if (move.followUpPush && state.pieces[piece.id]) {
        const fup = move.followUpPush;
        const target = state.pieces[fup.targetId];
        if (target) {
          // Pusher moves into the target's hex
          const tq = target.q, tr = target.r;
          this.applyPush(state, fup.targetId, fup.pushDest, fup.chainPushIds);
          piece.q = tq;
          piece.r = tr;
        }
      }
    } else if (move.type === "CHAIN_JUMP") {
      piece.q = move.destQ;
      piece.r = move.destR;
      for (const tid of move.chainTargets!) {
        const t = state.pieces[tid];
        if (t && t.player !== piece.player) delete state.pieces[tid];
      }
      if (this.board.isKillbox(piece.q, piece.r)) {
        delete state.pieces[piece.id];
      }
      if (move.followUpPush && state.pieces[piece.id]) {
        const fup = move.followUpPush;
        const target = state.pieces[fup.targetId];
        if (target) {
          // Pusher moves into the target's hex
          const tq = target.q, tr = target.r;
          this.applyPush(state, fup.targetId, fup.pushDest, fup.chainPushIds);
          piece.q = tq;
          piece.r = tr;
        }
      }
    }
  }

  private applyPush(
    state: GameState,
    targetId: number,
    pushDest: [number, number],
    chainPushIds?: number[]
  ): void {
    if (chainPushIds && chainPushIds.length > 1) {
      // Chain push: shift all pieces in the chain, from farthest to closest
      // Derive direction from first target and its push dest
      const first = state.pieces[chainPushIds[0]];
      if (!first) return;
      const dq = pushDest[0] - first.q;
      const dr = pushDest[1] - first.r;

      // Process from the end of the chain backward
      for (let i = chainPushIds.length - 1; i >= 0; i--) {
        const p = state.pieces[chainPushIds[i]];
        if (!p) continue;
        const newQ = p.q + dq;
        const newR = p.r + dr;
        if (!this.board.onBoard(newQ, newR)) {
          delete state.pieces[p.id];
        } else if (this.board.isKillbox(newQ, newR)) {
          delete state.pieces[p.id];
        } else {
          p.q = newQ;
          p.r = newR;
        }
      }
    } else {
      // Simple push
      const target = state.pieces[targetId];
      if (target) {
        const [pq, pr] = pushDest;
        if (!this.board.onBoard(pq, pr) || this.board.isKillbox(pq, pr)) {
          delete state.pieces[target.id];
        } else {
          target.q = pq;
          target.r = pr;
        }
      }
    }
  }

  // --- Execute a full turn (apply + check win + switch player) ---

  executeTurn(move: Move): TurnResult {
    // Promotion: enemy count before the move, so the round-end code
    // below can tell whether this move captured anything.
    const moverBefore = this.state.currentPlayer;
    const enemyBefore = this.board.config.promotionMode
      ? this.pieceCount(this.state, (1 - moverBefore) as 0 | 1)
      : 0;
    // Fair Start: remember the first move of the game (Trail only).
    if (
      this.board.config.trailMode &&
      this.board.config.fairStart &&
      !this.state.firstMove &&
      move.type === "MOVE"
    ) {
      const piece = this.state.pieces[move.pieceId];
      if (piece) {
        this.state.firstMove = {
          player: this.state.currentPlayer,
          srcQ: piece.q,
          srcR: piece.r,
          destQ: move.destQ,
          destR: move.destR,
        };
      }
    }
    this.applyMove(this.state, move);
    this.state.turnCount++;

    // Check for captures/elimination win
    const w = this.checkWinner(this.state);
    if (w !== null) {
      this.state.winner = w;
      this.state.winReason =
        w === 0 ? "Red wins!" : w === 1 ? "Blue wins!" : "Draw!";
      return { winner: w, winReason: this.state.winReason };
    }

    // Promotion: after seat 1 moves the round ends — home tokens grow,
    // the quiet-round clock advances, and a long quiet stretch draws.
    // (A capture anywhere in the round resets the clock.) Turns are
    // never skipped in Promotion: a seat with no moves passes.
    if (this.board.config.promotionMode) {
      const mover = this.state.currentPlayer;
      const enemyAfter = this.pieceCount(this.state, (1 - mover) as 0 | 1);
      if (enemyAfter < enemyBefore) this.state.promotionRoundHadCapture = true;
      if (mover === 1) {
        this.applyPromotionGrowth(this.state);
        this.state.promotionQuietRounds = this.state.promotionRoundHadCapture
          ? 0
          : (this.state.promotionQuietRounds ?? 0) + 1;
        this.state.promotionRoundHadCapture = false;
        const quiet = this.state.promotionQuietRounds ?? 0;
        if (quiet >= (this.board.config.promotionStalemateRounds ?? 50)) {
          this.state.winner = "draw";
          this.state.winReason = `No capture for ${quiet} rounds — Draw!`;
          return { winner: "draw", winReason: this.state.winReason };
        }
      }
      this.state.currentPlayer = (1 - this.state.currentPlayer) as 0 | 1;
      return { winner: null };
    }

    // Trail: play passes to the next seat still in the game; a seat that
    // starts its turn with no legal move is eliminated, last one left wins
    if (this.board.config.winCondition === "no_move_loses") {
      this.state.currentPlayer = this.nextAlive(this.state, this.state.currentPlayer);
      const settled = this.settleTurnStart(this.state);
      if (settled.winner !== null) return settled;
      // Pit Trail draw clock: plies in a row in which no piece became
      // trapped for the first time. A piece that is boxed in by another
      // piece, freed, and boxed in again does not restart it (otherwise
      // two pieces chasing round a Safe ring never end).
      const limit = this.board.config.trailDrawPlies ?? 0;
      if (limit > 0) {
        const ever = new Set(this.state.trailTrapped ?? []);
        const fresh = this.trappedPieces(this.state).filter((id) => !ever.has(id));
        this.state.trailTrapped = [...ever, ...fresh];
        this.state.trailQuietPlies = fresh.length ? 0 : (this.state.trailQuietPlies ?? 0) + 1;
        if (this.state.trailQuietPlies >= limit) {
          this.state.winner = "draw";
          this.state.winReason = `${limit} plies with no new trap — Draw!`;
          return { winner: "draw", winReason: this.state.winReason, eliminated: settled.eliminated };
        }
      }
      return settled;
    }

    // Switch player
    this.state.currentPlayer = (1 - this.state.currentPlayer) as 0 | 1;

    // Check turn limit
    const tl = this.board.config.turnLimit;
    if (tl > 0 && this.state.turnCount >= tl) {
      const r = this.pieceCount(this.state, 0);
      const b = this.pieceCount(this.state, 1);
      const tw: Winner = r > b ? 0 : b > r ? 1 : "draw";
      this.state.winner = tw;
      this.state.winReason = `Turn limit (${tl}) — ${tw === 0 ? "Red wins!" : tw === 1 ? "Blue wins!" : "Draw!"}`;
      return { winner: tw, winReason: this.state.winReason };
    }

    // Check threefold repetition
    if (this.board.config.threefoldRepetition) {
      const rep = this.checkThreefoldRepetition(this.state);
      if (rep !== null) {
        this.state.winner = rep;
        const reason =
          rep === 0
            ? "Threefold repetition — Red wins!"
            : rep === 1
              ? "Threefold repetition — Blue wins!"
              : "Threefold repetition — Draw!";
        this.state.winReason = reason;
        return { winner: rep, winReason: reason };
      }
    }

    // Check if next player has moves; if not, skip
    const nextMoves = this.allMoves(this.state);
    if (!nextMoves.length) {
      this.state.currentPlayer = (1 - this.state.currentPlayer) as 0 | 1;
      if (this.board.config.threefoldRepetition) {
        const rep2 = this.checkThreefoldRepetition(this.state);
        if (rep2 !== null) {
          this.state.winner = rep2;
          this.state.winReason = "Threefold repetition!";
          return { winner: rep2, winReason: this.state.winReason };
        }
      }
    }

    return { winner: null };
  }

  /**
   * Trail: pieces (of seats still in the game) with no legal move of
   * their own right now, whoever is to move.
   */
  trappedPieces(state: GameState): number[] {
    return Object.values(state.pieces)
      .filter((p) => !this.isEliminated(state, p.player))
      .filter((p) => this.genMovesInner(state, p).length === 0)
      .map((p) => p.id);
  }

  // --- Snapshot / restore for AI ---

  snapshot(state: GameState): GameState {
    return {
      pieces: Object.fromEntries(
        Object.entries(state.pieces).map(([k, p]) => [k, { ...p }])
      ),
      nextPieceId: state.nextPieceId,
      currentPlayer: state.currentPlayer,
      winner: state.winner,
      positionHistory: { ...state.positionHistory },
      turnCount: state.turnCount,
      reservePieces: [...state.reservePieces],
      totalDeployed: [...state.totalDeployed],
      deadCells: [...(state.deadCells ?? [])],
      eliminated: [...(state.eliminated ?? [])],
      firstMove: state.firstMove ? { ...state.firstMove } : undefined,
      promotionQuietRounds: state.promotionQuietRounds ?? 0,
      promotionRoundHadCapture: state.promotionRoundHadCapture ?? false,
      trailQuietPlies: state.trailQuietPlies ?? 0,
      trailTrapped: [...(state.trailTrapped ?? [])],
    };
  }
}

/**
 * Reject configs the engine cannot play. Free-for-all (3-4 players) is
 * Trail only, and every seat needs start tiles on a custom board.
 */
function validateConfig(board: Board): void {
  const cfg = board.config;
  const n = cfg.playerCount ?? 2;
  if (!Number.isInteger(n) || n < MIN_PLAYERS || n > MAX_PLAYERS) {
    throw new Error(`playerCount must be ${MIN_PLAYERS}-${MAX_PLAYERS}, got ${n}`);
  }
  if (n > 2) {
    if (!cfg.trailMode || cfg.winCondition !== "no_move_loses") {
      throw new Error("3-4 players is Trail only (trailMode + no_move_loses)");
    }
    if (!cfg.customTiles) {
      throw new Error("3-4 players needs customTiles with start tiles for every seat");
    }
    if (cfg.deployEnabled) {
      throw new Error("deploy is a 2-player mechanic");
    }
  }
  if (board.startPositions.length !== n) {
    throw new Error(`board has starts for ${board.startPositions.length} seats, playerCount is ${n}`);
  }
  if (n > 2) {
    board.startPositions.forEach((s, i) => {
      if (!s.length) throw new Error(`seat ${i} (start${i}) has no start tiles`);
    });
  }
  if (cfg.turnOrder) {
    const sorted = [...cfg.turnOrder].sort((a, b) => a - b);
    if (sorted.length !== n || sorted.some((p, i) => p !== i)) {
      throw new Error(`turnOrder must list each seat 0-${n - 1} exactly once`);
    }
  }
  if (!cfg.trailMode && (cfg.trailExact || cfg.safeCells?.length || cfg.trailSafeToSafeBan || cfg.pieceSteps)) {
    throw new Error("exact moves, Safe hexes and piece numbers are Pit Trail (trailMode) rules");
  }
  if (!cfg.promotionMode && (cfg.invasionRing || cfg.islandMode)) {
    throw new Error("Island and invasion promotion need promotionMode");
  }
  if (cfg.safeCells?.some((k) => !board.cells.has(k) || board.killbox.has(k))) {
    throw new Error("a Safe hex is off the board or inside the Pit");
  }
  if (cfg.promotionMode) {
    if (n !== 2) throw new Error("Promotion is 2-player only");
    if (cfg.trailMode) throw new Error("Promotion and Trail cannot combine");
    if (cfg.winCondition !== "eliminate_all") {
      throw new Error("Promotion needs winCondition eliminate_all");
    }
    if (cfg.deployEnabled) throw new Error("deploy is not a Promotion mechanic");
    if ((cfg.promotionChampionAt ?? 8) <= (cfg.promotionSoldierAt ?? 4)) {
      throw new Error("Promotion Champion threshold must be above Soldier");
    }
  }
}
