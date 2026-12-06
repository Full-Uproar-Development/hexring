// Core types for the HexRing game engine

export interface Hex {
  q: number;
  r: number;
}

export type PieceKind = "soldier" | "scout" | "hopper";

// Seat index. Standard HexRing and 2-player Trail only ever use 0 and 1;
// Trail free-for-all (playerCount 3-4) also uses 2 and 3.
export type PlayerId = 0 | 1 | 2 | 3;

export interface Piece {
  id: number;
  player: PlayerId;
  q: number;
  r: number;
  kind?: PieceKind; // Trail piece types; absent = soldier
  // Promotion mode: rank 0 = Pawn, 1 = Soldier, 2 = Champion; power is
  // the home-grown chips under the token (promotion is permanent).
  promotionRank?: 0 | 1 | 2;
  promotionPower?: number;
  // Pit Trail: this piece's move number (Scout 1, Runner 2, Strider 3).
  // Absent = the config's trailMoveRange.
  steps?: number;
}

export type MoveType =
  | "MOVE"
  | "PUSH"
  | "JUMP"
  | "CHAIN_JUMP"
  | "DEPLOY"
  | "CHARGE" // Promotion: straight move + shove the enemy just past the stop hex
  | "LAND_CAPTURE" // Promotion: Soldier/Champion moves onto an enemy hex, removing it
  | "PASS" // Promotion: a seat with no legal move passes its turn
  | "SLIDE"; // Island: Soldier/Champion slides straight until blocked (movement only, unless slideKill)

export interface ChainHop {
  q: number;
  r: number;
  targetId: number;
  isEnemy: boolean;
}

export interface FollowUpPush {
  targetId: number;
  pushDest: [number, number];
  chainPushIds?: number[]; // if chain push, all pieces shifted
}

export interface Move {
  type: MoveType;
  pieceId: number;
  destQ: number;
  destR: number;
  // PUSH
  targetId?: number;
  pushDest?: [number, number];
  chainPushIds?: number[]; // chain push: all pieces shifted (closest to farthest)
  // JUMP
  isCapture?: boolean;
  jumpOver?: [number, number];
  sacrifice?: boolean;
  // CHAIN_JUMP
  chainHops?: ChainHop[];
  chainTargets?: number[];
  enemyKills?: number;
  // Push after jump
  followUpPush?: FollowUpPush;
}

export type Winner = PlayerId | "draw" | null;

export interface GameState {
  pieces: Record<number, Piece>;
  nextPieceId: number;
  currentPlayer: PlayerId;
  winner: Winner;
  winReason?: string;
  positionHistory: Record<string, number>;
  turnCount: number;
  reservePieces: number[]; // undeployed pieces per player (index = seat)
  totalDeployed: number[]; // how many pieces each player has deployed from reserve
  deadCells: string[]; // Trail mode: hexes ("q,r") that died when a piece left them; permanently unplayable
  // Trail (no_move_loses): seats knocked out, in the order they went out.
  // An eliminated seat never moves again; its pieces stay on the board
  // as neutral obstacles. In a 2-player game the loser ends up here.
  eliminated: PlayerId[];
  // Fair Start (Trail): the first move of the game, recorded so the
  // next seat's first move can be checked against its mirror image.
  firstMove?: {
    player: PlayerId;
    srcQ: number;
    srcR: number;
    destQ: number;
    destR: number;
  };
  // Promotion mode: full rounds with no capture (a round = both seats
  // have moved), and whether a capture happened in the current round.
  promotionQuietRounds?: number;
  promotionRoundHadCapture?: boolean;
  // Pit Trail draw clock (trailDrawPlies): plies in a row with no new
  // trapped piece, and every piece that has been trapped so far.
  trailQuietPlies?: number;
  trailTrapped?: number[];
}

// What executeTurn reports back to the caller.
export interface TurnResult {
  winner: Winner;
  winReason?: string;
  // Trail: seats eliminated while settling whose turn it is next
  eliminated?: PlayerId[];
}

export type WinCondition =
  | "first_to_kills"
  | "last_standing"
  | "eliminate_all"
  | "no_move_loses";
export type StartLayout = "clustered" | "spread";
export type TileType =
  | "normal"
  | "killbox"
  | "fortress"
  | "deploy0"
  | "deploy1"
  | "start0"
  | "start1"
  | "start2" // seat 3 start (Trail free-for-all)
  | "start3"; // seat 4 start (Trail free-for-all)

export interface GameConfig {
  // Players. 2 = standard head-to-head (every mode). 3-4 = Trail
  // free-for-all only: requires trailMode, winCondition "no_move_loses"
  // and customTiles with start tiles for every seat (start0..start3).
  playerCount: number;
  // Seat order for turns, e.g. [0, 2, 1, 3]. Omitted = 0, 1, 2, ...
  // Eliminated seats are skipped.
  turnOrder?: PlayerId[];

  // Board geometry
  boardRadius: number;
  killboxRadius: number;
  fortressRing: number;

  // Pieces
  piecesPerPlayer: number;
  startLayout: StartLayout;

  // Win condition
  winCondition: WinCondition;
  killTarget: number;

  // Rules toggles
  pushEnabled: boolean;
  pushOffBoard: boolean;
  pushIntoKillbox: boolean;
  fortressBlocksPush: boolean;
  fortressBlocksJump: boolean;
  sacrificeJumps: boolean;
  chainJumps: boolean;
  maxChainLength: number;
  jumpOverFriendly: boolean;
  jumpOverEnemy: boolean;
  captureOnJump: boolean;
  chainPush: boolean; // push shifts entire line of pieces
  pushAfterJump: boolean; // can push an adjacent enemy after landing from a jump
  threefoldRepetition: boolean;
  turnLimit: number; // 0 = no limit

  // Trail variant: move up to 2 hexes through empty hexes; the hex a
  // piece leaves dies permanently; no captures; a player who starts
  // their turn with no legal move loses (winCondition: no_move_loses)
  trailMode: boolean;
  trailMoveRange: number; // hexes a soldier may travel per turn in Trail mode

  // Trail piece types (setting): uniform = all soldiers;
  // scouts = slots {0,2} are scouts (range 3); hoppers = slots {0,2}
  // are hoppers (soldier move, or a straight 2-hex hop over anything
  // to a live empty hex); hopper1 = only slot {2} is a hopper.
  // pieceKinds maps a start hex "q,r" to its kind (both players).
  trailPieces: "uniform" | "scouts" | "hoppers" | "hopper1";
  pieceKinds?: Record<string, PieceKind>;

  // Fair Start (Trail, founder ruling 2026-10-22): the next seat's
  // first move may not be the 180-degree mirror of the first move of
  // the game. One forced deviation breaks the copycat permanently;
  // sims (TRAIL_PROBE.md addendum 8) show the mirror attempt falls to
  // exactly the ordinary second-seat win rate on every terrain, with
  // ordinary balance undisturbed. The ban lifts if it would leave
  // the mover with no legal move at all. On in all Trail presets.
  fairStart: boolean;

  // Promotion mode (sim-validated 2026-11-27, hexring_promotion_v1.py):
  // everyone starts as a Pawn on a ring board with a central Pit;
  // tokens ending a round on their own half gain power and promote
  // (Soldier, then Champion); promoted pieces capture by landing on
  // an enemy. Local play only, like Trail — party/ online rooms
  // hardcode the standard config and are untouched.
  promotionMode: boolean;
  // Power a token needs to reach Soldier (default 4) / Champion (8).
  // Champion must stay above Soldier; the UI enforces that.
  promotionSoldierAt: number;
  promotionChampionAt: number;
  // Power gained per round by a token standing on its own half (1,
  // or 2 for the faster-growth test).
  promotionGrowthPerRound: number;
  // Ablation toggles: Charge (default on) and landing capture
  // (default on — off reproduces the old stall, by design).
  promotionChargeEnabled: boolean;
  promotionLandingEnabled: boolean;
  // Consecutive quiet rounds (no capture by either side) that end
  // the game in a draw. Default 50, as simmed.
  promotionStalemateRounds: number;

  // Island + Slide (Buster's D2 variation, simmed 2026-11-30; not yet
  // human-playtested). Requires promotionMode. Optional so every
  // existing config, Promotion v1 included, plays exactly as before.
  // - islandMode: the D2 rule set. Starts move one ring in from the
  //   edge (the n hexes of ring R-1 nearest east / west).
  // - islandRing (default on): a Pawn ending its move on the island
  //   ring (the ring just outside the Pit) becomes a Soldier at once;
  //   a Soldier that captures on the enemy half, or from the island
  //   ring, becomes a Champion at once. No round-end growth. Off =
  //   plain D2: Promotion v1's home-half growth decides ranks.
  // - slideEnabled (default on): a Soldier/Champion may instead slide
  //   in a straight line until the next hex is the edge, the Pit or a
  //   piece. Movement only.
  // - slideKill (default OFF, comparison only): a slide that stops at
  //   an enemy lands on it and captures. Sims: 46.7% blowouts with it,
  //   16.7% without — do not default it on.
  islandMode?: boolean;
  islandRing?: boolean;
  slideEnabled?: boolean;
  slideKill?: boolean;

  // D2, promotion by invasion (Buster, promotion_v2). Requires
  // promotionMode; D2 configs also set islandMode (the D2 family flag).
  // - closerStarts: start on ring R-1 instead of the outer ring.
  //   Absent = islandMode (Island + Slide always started closer).
  // - invasionRing: a Pawn that ends its move on the enemy's outer ring
  //   (the edge ring on the enemy half) becomes a Soldier; a Soldier
  //   that captures on the enemy half becomes a Champion. No growth.
  //   islandRing wins if both are on.
  closerStarts?: boolean;
  invasionRing?: boolean;

  // Pit Trail family (Buster, pit_trail design notes). Require trailMode.
  // - trailExact: a move is a path of exactly N steps (turns allowed,
  //   no hex visited twice) instead of up to N.
  // - pieceSteps: start hex "q,r" -> that piece's N; others use
  //   trailMoveRange.
  // - safeCells: hexes ("q,r") that never become Pits.
  // - trailSafeToSafeBan: founder's rule, a move may not both start and
  //   end on Safe.
  // - trailDrawPlies: draw after this many plies in a row in which no
  //   piece became trapped (no legal move of its own). 0 = off.
  trailExact?: boolean;
  pieceSteps?: Record<string, number>;
  safeCells?: string[];
  trailSafeToSafeBan?: boolean;
  trailDrawPlies?: number;
  // The parameters a Pit Trail board was built from (pitTrailConfig), so
  // the settings panel can read them back. The engine reads only the
  // fields derived from them.
  pitTrail?: PitTrailParams;

  // The variant this config was built for, by its id in the app's
  // variant list (src/lib/variants.ts). UI only: the engine ignores it.
  variant?: string;

  // Which named Trail board this config is, for UI selectors:
  // "trail" (fixed radius-5), "mini" (fixed radius-3), "gen-<radius>"
  // (generated). Undefined for standard/custom games.
  trailBoardKind?: string;

  // Deploy / reinforcement
  deployEnabled: boolean;
  deployZone: number; // which ring new pieces deploy onto (0 = center)
  reservePieces: number; // how many reserve pieces each player starts with

  // Custom board (overrides radius-based generation when set)
  customTiles?: Record<string, TileType>;
}

export type PitSize = 0 | 1 | 7 | 19;
export type SafeLayout = "none" | "centre" | "six" | "ring1" | "ring2" | "ring3";

export interface PitTrailParams {
  /** Hexes per board side, 4-7 (radius side - 1). */
  side: number;
  /** Central Pit: 0, 1, 7 or 19 hexes. */
  pit: PitSize;
  /** Safe hexes: none, the centre, six on ring 2 (its corners), or a whole ring. */
  safe: SafeLayout;
  /** Pieces per side, 2-4. */
  piecesPerSide: number;
  /** uniform: every piece moves moveLen; asym: Scout 1, Runner 2, Strider 3. */
  pieceSet: "uniform" | "asym";
  /** Uniform pieces' move number, 1-4. */
  moveLen: number;
  /** Move up to the number instead of exactly it. */
  upTo: boolean;
  /** alternating: spread round the rim, colours alternating; split: one side's arc each. */
  starts: "alternating" | "split";
  /** Founder's rule: a move may not both start and end on Safe. */
  safeToSafeBan: boolean;
  /** Draw after this many plies with no new trapped piece; 0 = off. */
  drawPlies: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  playerCount: 2,
  boardRadius: 4,
  killboxRadius: 1,
  fortressRing: 2,
  piecesPerPlayer: 5,
  startLayout: "clustered",
  winCondition: "first_to_kills",
  killTarget: 3,
  pushEnabled: true,
  pushOffBoard: true,
  pushIntoKillbox: true,
  fortressBlocksPush: true,
  fortressBlocksJump: false,
  sacrificeJumps: true,
  chainJumps: true,
  maxChainLength: 5,
  jumpOverFriendly: true,
  jumpOverEnemy: true,
  captureOnJump: true,
  chainPush: false,
  pushAfterJump: false,
  threefoldRepetition: true,
  turnLimit: 0,
  trailMode: false,
  trailMoveRange: 2,
  trailPieces: "uniform",
  fairStart: false,
  promotionMode: false,
  promotionSoldierAt: 4,
  promotionChampionAt: 8,
  promotionGrowthPerRound: 1,
  promotionChargeEnabled: true,
  promotionLandingEnabled: true,
  promotionStalemateRounds: 50,
  deployEnabled: false,
  deployZone: 3,
  reservePieces: 0,
};
