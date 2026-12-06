"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import HexBoard from "./HexBoard";
import SettingsPanel from "./SettingsPanel";
import { Game } from "@/lib/engine";
import { DEFAULT_CONFIG, TRAIL_CONFIG, MINI_CONFIG, PROMOTION_CONFIG, withTrailPieces, generatedTrailConfig } from "@/lib/engine";
import { TRAIL_FFA_PRESETS, findTrailFfaPreset, seatName, MAX_PLAYERS } from "@/lib/engine";
import type { TrailPiecesVariant } from "@/lib/engine";
import { aiChooseMove } from "@/lib/engine/ai";
import type { AIDifficulty } from "@/lib/engine/ai";
import type { Move, GameState, GameConfig, Winner, PlayerId } from "@/lib/engine";
import { SEAT_COLORS } from "./seatColors";
import { RANK_NAMES, promoProgress, nextPromotion } from "./promotionInfo";

type PlayerMode = "human" | "ai";

// Human/AI per seat (index = seat). Seats 3-4 only matter in Trail free-for-all.
// Local play first: two humans on one screen.
const DEFAULT_SEAT_MODES: PlayerMode[] = ["human", "human", "ai", "ai"];

interface HistoryEntry {
  state: GameState;
  /** The move made from this position, for the move log. */
  player: PlayerId;
  desc: string;
}

// Pit Trail piece names by move number
const STEP_NAMES: Record<number, string> = { 1: "Scout", 2: "Runner", 3: "Strider" };

const DIFFICULTY_LABELS: Record<AIDifficulty, string> = {
  1: "Beginner",
  2: "Casual",
  3: "Intermediate",
  4: "Advanced",
  5: "Expert",
  6: "Master",
};

const SETTINGS_KEY = "hexring-settings";

function loadSettings(): { config: GameConfig; seatModes: PlayerMode[]; difficulty: AIDifficulty } | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    // Merge with defaults to handle new fields added after save
    let config: GameConfig = { ...DEFAULT_CONFIG, ...saved.config };
    // Fair Start shipped after some saves: a saved Trail config that
    // predates the field gets the rule, as Trail presets carry it
    if (config.trailMode && !("fairStart" in saved.config)) config.fairStart = true;
    // Promotion shipped after some saves: a saved Promotion config
    // predating a field gets the preset's value for it.
    if (config.promotionMode) config = { ...PROMOTION_CONFIG, ...saved.config };
    try {
      new Game(config);
    } catch {
      config = DEFAULT_CONFIG; // a saved config the engine rejects
    }
    // Older saves only have redMode / blueMode
    const seatModes: PlayerMode[] =
      Array.isArray(saved.seatModes) && saved.seatModes.length === MAX_PLAYERS
        ? saved.seatModes
        : [saved.redMode ?? "human", saved.blueMode ?? "ai", ...DEFAULT_SEAT_MODES.slice(2)];
    return {
      config,
      seatModes,
      difficulty: saved.difficulty ?? 4,
    };
  } catch {
    return null;
  }
}

function saveSettings(config: GameConfig, seatModes: PlayerMode[], difficulty: AIDifficulty) {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ config, seatModes, redMode: seatModes[0], blueMode: seatModes[1], difficulty })
    );
  } catch { /* ignore */ }
}

interface GamePageProps {
  /** The setup to play; the app shell remounts this page when it changes. */
  config: GameConfig;
  /** This variant's default setup (Settings → Defaults). */
  defaultConfig: GameConfig;
  onConfigChange: (config: GameConfig) => void;
  /**
   * The variant registry shows this variant's pitch, rules and settings,
   * so the page leaves out its own settings panel, Trail options and
   * rules text.
   */
  managed?: boolean;
}

export default function GamePage({ config, defaultConfig, onConfigChange, managed = false }: GamePageProps) {
  const gameRef = useRef(new Game(config));
  const [state, setState] = useState<GameState>(() => gameRef.current.state);
  const [selectedPieceId, setSelectedPieceId] = useState<number | null>(null);
  const [validMoves, setValidMoves] = useState<Move[]>([]);
  const [message, setMessage] = useState("Red goes first — select a piece.");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [animOverride, setAnimOverride] = useState<{ pieceId: number; q: number; r: number } | null>(null);
  const animating = useRef(false);
  const [seatModes, setSeatModes] = useState<PlayerMode[]>(() => {
    if (typeof window !== "undefined") {
      const saved = loadSettings();
      if (saved) return saved.seatModes;
    }
    return DEFAULT_SEAT_MODES;
  });
  const redMode = seatModes[0];
  const blueMode = seatModes[1];
  // 3-4 = Trail free-for-all
  const playerCount = config.playerCount ?? 2;
  const seatsInPlay = Array.from({ length: playerCount }, (_, i) => i as PlayerId);
  const ffaPreset = findTrailFfaPreset(config);
  // Rules-only engine instance for render-time queries (legal-move counts)
  const rules = useMemo(() => new Game(config), [config]);
  const [difficulty, setDifficulty] = useState<AIDifficulty>(() => {
    if (typeof window !== "undefined") {
      const saved = loadSettings();
      if (saved) return saved.difficulty;
    }
    return 4;
  });
  const aiThinking = useRef(false);

  // Persist settings to localStorage
  useEffect(() => {
    saveSettings(config, seatModes, difficulty);
  }, [config, seatModes, difficulty]);

  const isAI = useCallback(
    (player: PlayerId) => seatModes[player] === "ai",
    [seatModes]
  );

  const playerName = useCallback(
    (player: PlayerId) => {
      const color = seatName(player);
      return isAI(player) ? `AI ${color}` : color;
    },
    [isAI]
  );

  const [deployMode, setDeployMode] = useState(false);
  // Pending follow-up push: after a jump lands, player picks which enemy to push (or skips)
  const [pendingPush, setPendingPush] = useState<{
    baseMove: Move; // the jump/chain_jump move WITHOUT followUpPush
    pushMoves: Move[]; // variants WITH followUpPush (one per push target)
  } | null>(null);
  const killTarget = config.killTarget;
  const piecesPerPlayer = config.piecesPerPlayer;
  // Island + Slide: island-ring promotion (vs plain-D2 growth) and slides
  const islandPromo = rules.promotionRule === "island";
  // D2: Pawns promote on the enemy outer ring (no growth)
  const invasionPromo = rules.promotionRule === "invasion";
  // Pit Trail: exact moves, piece numbers, Safe hexes, trapped pieces
  const pitTrail = !!config.pitTrail;
  const stepsOf = (p: { steps?: number }) => p.steps ?? config.trailMoveRange;
  const pieceLabel = (p: { steps?: number }) => STEP_NAMES[stepsOf(p)] ?? `${stepsOf(p)}-step piece`;
  const trapped = pitTrail && state.winner === null ? rules.trappedPieces(state) : [];
  const mobileText = (seat: 0 | 1) => {
    const mine = Object.values(state.pieces).filter((p) => p.player === seat);
    const stuck = mine.filter((p) => trapped.includes(p.id)).length;
    return `${mine.length - stuck} of ${mine.length} can move`;
  };
  // Keep the newest move in view
  const logRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [history.length]);
  const slidesOn = !!config.islandMode && config.slideEnabled !== false;
  // Enemies the selected piece's slide stops at (slides don't capture)
  const [slideBlocks, setSlideBlocks] = useState<{ q: number; r: number }[]>([]);
  // "Promoted to Soldier" labels over pieces that just promoted
  const [promoFlash, setPromoFlash] = useState<{ pieceId: number; text: string }[]>([]);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  const redCount = Object.values(state.pieces).filter(
    (p) => p.player === 0
  ).length;
  const blueCount = Object.values(state.pieces).filter(
    (p) => p.player === 1
  ).length;
  const redTotalDeployed = state.totalDeployed?.[0] ?? 0;
  const blueTotalDeployed = state.totalDeployed?.[1] ?? 0;
  const redKills = (piecesPerPlayer + blueTotalDeployed) - blueCount;
  const blueKills = (piecesPerPlayer + redTotalDeployed) - redCount;

  // Promotion scoreboard: ranks and power per seat, plus the round.
  const promoSummary = (player: 0 | 1) => {
    const pcs = Object.values(state.pieces).filter((p) => p.player === player);
    const soldiers = pcs.filter((p) => (p.promotionRank ?? 0) === 1).length;
    const champions = pcs.filter((p) => (p.promotionRank ?? 0) === 2).length;
    const power = pcs.reduce((s, p) => s + (p.promotionPower ?? 0), 0);
    if (islandPromo || invasionPromo) return `${pcs.length - soldiers - champions} Pawn · ${soldiers} Sld · ${champions} Chp`;
    return `${soldiers} Sld · ${champions} Chp · ${power} pow`;
  };
  const promoRound = Math.max(1, Math.ceil(state.turnCount / 2));
  const promoQuiet = state.promotionQuietRounds ?? 0;

  // --- Finalize a move (apply game state, update messages) ---
  const finishMove = useCallback(
    (move: Move, desc: string, game: Game) => {
      // Promotion: remember ranks and power so the round-end growth and
      // any promotions it causes can be announced.
      const before = new Map(
        Object.values(game.state.pieces).map((p) => [
          p.id,
          { rank: p.promotionRank ?? 0, power: p.promotionPower ?? 0 },
        ])
      );
      const result = game.executeTurn(move);
      setSelectedPieceId(null);
      setValidMoves([]);
      setAnimOverride(null);
      animating.current = false;

      // Free-for-all: name any seats knocked out by this move
      let out =
        game.playerCount > 2 && result.eliminated?.length
          ? ` — ${result.eliminated.map(seatName).join(" & ")} out of moves, eliminated`
          : "";

      if (game.board.config.promotionMode) {
        const grew = [0, 0];
        const promoted: string[] = [];
        const flashes: { pieceId: number; text: string }[] = [];
        for (const p of Object.values(game.state.pieces)) {
          const b = before.get(p.id);
          if (!b) continue;
          if ((p.promotionPower ?? 0) > b.power) grew[p.player]++;
          const rank = p.promotionRank ?? 0;
          if (rank > b.rank) {
            promoted.push(`${seatName(p.player)} ${RANK_NAMES[b.rank]} → ${RANK_NAMES[rank]}`);
            flashes.push({ pieceId: p.id, text: `Promoted to ${RANK_NAMES[rank]}` });
          }
        }
        if (flashes.length) {
          setPromoFlash(flashes);
          if (flashTimer.current) clearTimeout(flashTimer.current);
          flashTimer.current = setTimeout(() => setPromoFlash([]), 2400);
        }
        if (grew[0] + grew[1] > 0) {
          const gain = game.board.config.promotionGrowthPerRound ?? 1;
          out += ` — Round ends: +${gain} power to ${grew[0]} Red and ${grew[1]} Blue token${grew[0] + grew[1] === 1 ? "" : "s"} on home`;
        }
        if (promoted.length) out += ` — PROMOTED: ${promoted.join(", ")}!`;
      }

      if (out || result.winner !== null) {
        const tail = result.winner !== null ? (result.winner === "draw" ? " — DRAW" : ` — ${seatName(result.winner)} wins`) : "";
        setHistory((h) => (h.length ? [...h.slice(0, -1), { ...h[h.length - 1], desc: h[h.length - 1].desc + out + tail }] : h));
      }
      if (result.winner !== null) {
        const winMsg =
          result.winner === "draw"
            ? "DRAW!"
            : `${seatName(result.winner).toUpperCase()} WINS!`;
        setMessage(`${desc}${out} — ${winMsg}`);
        setState({ ...game.state });
        return;
      }

      const nextName = playerName(game.state.currentPlayer);
      const nextIsAI = seatModes[game.state.currentPlayer] === "ai";
      if (nextIsAI) {
        setMessage(`${desc}${out} — ${nextName} is thinking...`);
      } else {
        setMessage(`${desc}${out} — ${nextName}'s turn.`);
      }
      setState({ ...game.state });
    },
    [playerName, seatModes]
  );

  // --- Execute a move (human or AI) ---
  const executeMove = useCallback(
    (move: Move, game: Game, currentState: GameState) => {
      // Save history
      const snap = game.snapshot(currentState);

      const name = playerName(currentState.currentPlayer);
      const mover = currentState.pieces[move.pieceId];
      let desc = "";
      if (move.type === "MOVE")
        desc = mover && game.board.config.pitTrail
          ? `${name} ${pieceLabel(mover)} (${mover.q},${mover.r}) → (${move.destQ},${move.destR})${game.board.isSafe(mover.q, mover.r) ? "" : " — the hex behind falls"}`
          : mover
            ? `${name} moves (${mover.q},${mover.r}) → (${move.destQ},${move.destR})`
            : `${name} moves to (${move.destQ},${move.destR})`;
      else if (move.type === "PUSH") {
        const [pq, pr] = move.pushDest!;
        if (!game.board.onBoard(pq, pr))
          desc = `${name} PUSHES enemy OFF THE BOARD!`;
        else if (game.board.isKillbox(pq, pr))
          desc = config.promotionMode
            ? `${name} PUSHES enemy INTO THE PIT!`
            : `${name} PUSHES enemy INTO KILLBOX!`;
        else desc = `${name} pushes enemy to (${pq},${pr})`;
      } else if (move.type === "JUMP") {
        desc = move.isCapture
          ? `${name} JUMP CAPTURES enemy!`
          : `${name} jumps over friendly`;
        if (move.sacrifice) desc += " (SACRIFICE!)";
        if (move.followUpPush) desc += " + PUSH!";
      } else if (move.type === "CHAIN_JUMP") {
        desc = `${name} CHAIN JUMPS (${move.chainTargets!.length} hops)`;
        if (move.enemyKills) desc += ` — ${move.enemyKills} CAPTURED!`;
        if (move.followUpPush) desc += " + PUSH!";
      } else if (move.type === "LAND_CAPTURE") {
        desc = `${name} LANDS ON the enemy and CAPTURES it!`;
      } else if (move.type === "CHARGE") {
        const [pq, pr] = move.pushDest!;
        if (!game.board.onBoard(pq, pr))
          desc = `${name} CHARGES and shoves the enemy OFF THE BOARD!`;
        else if (game.board.isKillbox(pq, pr))
          desc = `${name} CHARGES and shoves the enemy INTO THE PIT!`;
        else desc = `${name} CHARGES and shoves the enemy to (${pq},${pr})`;
      } else if (move.type === "SLIDE") {
        desc = move.targetId !== undefined
          ? `${name} SLIDES onto the enemy and CAPTURES it (slide-kill)!`
          : `${name} slides to (${move.destQ},${move.destR})`;
      } else if (move.type === "PASS") {
        desc = `${name} has no moves and passes`;
      } else if (move.type === "DEPLOY") {
        desc = `${name} DEPLOYS reinforcement to (${move.destQ},${move.destR})`;
      }
      // Read the mover now: the updater runs after the turn has passed.
      const seat = currentState.currentPlayer;
      setHistory((prev) => [...prev, { state: snap, player: seat, desc }]);

      setSelectedPieceId(null);
      setValidMoves([]);
      setSlideBlocks([]);

      // Island: animate a slide hex by hex along its straight line
      if (move.type === "SLIDE") {
        const piece = currentState.pieces[move.pieceId];
        const n = piece ? Math.max(Math.abs(move.destQ - piece.q), Math.abs(move.destR - piece.r), Math.abs(move.destQ + move.destR - piece.q - piece.r)) : 0;
        if (piece && n > 1) {
          animating.current = true;
          const dq = (move.destQ - piece.q) / n;
          const dr = (move.destR - piece.r) / n;
          let step = 1;
          const stepThrough = () => {
            if (step <= n) {
              setAnimOverride({ pieceId: piece.id, q: piece.q + dq * step, r: piece.r + dr * step });
              step++;
              setTimeout(stepThrough, 90);
            } else {
              finishMove(move, desc, game);
            }
          };
          setTimeout(stepThrough, 30);
          return;
        }
      }

      // Animate chain jumps through intermediate hops
      if (move.type === "CHAIN_JUMP" && move.chainHops && move.chainHops.length > 1) {
        animating.current = true;
        const piece = currentState.pieces[move.pieceId];
        if (!piece) {
          finishMove(move, desc, game);
          return;
        }
        // Build hop positions: start -> hop1 -> hop2 -> ... -> final
        const hops = move.chainHops;
        let step = 0;

        // Start at piece's current position
        setAnimOverride({ pieceId: piece.id, q: piece.q, r: piece.r });

        const stepThrough = () => {
          if (step < hops.length) {
            setAnimOverride({ pieceId: piece.id, q: hops[step].q, r: hops[step].r });
            step++;
            setTimeout(stepThrough, 280);
          } else {
            finishMove(move, desc, game);
          }
        };
        // Start first hop after a brief delay for the transition to pick up the start position
        setTimeout(stepThrough, 50);
        return;
      }

      finishMove(move, desc, game);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playerName, finishMove, config.promotionMode, config.pitTrail]
  );

  // --- Promotion: a human seat with no legal move passes automatically
  // (the engine offers a single PASS move); without this the human
  // would be stuck clicking a board with no valid destination.
  const passing = useRef(false);
  useEffect(() => {
    if (!config.promotionMode || state.winner !== null) return;
    if (isAI(state.currentPlayer)) return;
    const game = gameRef.current;
    const moves = game.allMoves(game.state);
    if (moves.length !== 1 || moves[0].type !== "PASS") return;
    if (passing.current) return;
    passing.current = true;
    const timer = setTimeout(() => {
      executeMove(moves[0], game, game.state);
      passing.current = false;
    }, 400);
    return () => {
      clearTimeout(timer);
      passing.current = false;
    };
  }, [state, config.promotionMode, isAI, executeMove]);

  // --- AI turn ---
  useEffect(() => {
    if (state.winner !== null) return;
    if (!isAI(state.currentPlayer)) return;
    if (aiThinking.current) return;
    if (animating.current) return;

    aiThinking.current = true;
    const timer = setTimeout(() => {
      const game = gameRef.current;
      const move = aiChooseMove(game, game.state, difficulty);
      aiThinking.current = false;
      if (move) {
        executeMove(move, game, game.state);
      } else {
        // No moves — skip
        const stuck = game.state.currentPlayer;
        game.state.currentPlayer = game.nextAlive(game.state, stuck);
        setMessage(
          `${playerName(stuck)} has no moves. ${playerName(game.state.currentPlayer)}'s turn.`
        );
        setState({ ...game.state });
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      aiThinking.current = false;
    };
  }, [state, isAI, difficulty, executeMove, playerName]);

  // --- Click handler ---
  const handleHexClick = useCallback(
    (q: number, r: number) => {
      if (state.winner !== null) return;
      if (isAI(state.currentPlayer)) return;
      if (animating.current) return;

      const game = gameRef.current;

      // --- Handle pending push-after-jump ---
      if (pendingPush) {
        // Check if clicking a push target
        const pushMatch = pendingPush.pushMoves.find((m) => {
          const fup = m.followUpPush!;
          const target = game.state.pieces[fup.targetId];
          return target && target.q === q && target.r === r;
        });
        if (pushMatch) {
          // Execute the jump+push combo
          setPendingPush(null);
          executeMove(pushMatch, game, game.state);
          return;
        }
        // Clicking elsewhere — execute base jump without push
        setPendingPush(null);
        executeMove(pendingPush.baseMove, game, game.state);
        return;
      }

      // Check if clicking a valid move destination (including deploy targets)
      // For jumps with push options: prefer the base jump (no followUpPush)
      // so we can enter pending push mode
      const matchingMoves = validMoves.filter(
        (m) => m.destQ === q && m.destR === r
      );
      // Separate base moves from follow-up push variants
      const baseMoves = matchingMoves.filter((m) => !m.followUpPush);
      const pushVariants = matchingMoves.filter((m) => !!m.followUpPush);

      // Pick the best base move (prefer chain push over simple push).
      // Promotion: several move types can share one destination hex
      // (a landing capture, a charge and a push all end on the enemy
      // or past it), and a click cannot tell them apart — take the
      // strongest action there: capture, then charge, then push, then
      // a plain move. The How to Play text says so.
      const typeRank = (m: Move) =>
        m.type === "LAND_CAPTURE"
          ? 0
          : m.type === "CHARGE"
            ? 1
            : m.type === "PUSH"
              ? 2
              : m.type === "MOVE"
                ? 3
                : 4;
      const clickedMove = baseMoves.length > 1
        ? [...baseMoves].sort((a, b) => {
            const byType = typeRank(a) - typeRank(b);
            if (byType !== 0) return byType;
            const scoreA = (a.chainPushIds && a.chainPushIds.length > 1 ? 2 : 0);
            const scoreB = (b.chainPushIds && b.chainPushIds.length > 1 ? 2 : 0);
            return scoreB - scoreA;
          })[0]
        : baseMoves[0];

      if (clickedMove) {
        setDeployMode(false);
        // If this is a jump/chain_jump and push variants exist, enter pending push mode
        if (
          (clickedMove.type === "JUMP" || clickedMove.type === "CHAIN_JUMP") &&
          !clickedMove.sacrifice &&
          pushVariants.length > 0
        ) {
          setPendingPush({ baseMove: clickedMove, pushMoves: pushVariants });
          setSelectedPieceId(null);
          setValidMoves([]);
          setMessage("Click an adjacent enemy to PUSH, or click elsewhere to skip.");
          return;
        }
        executeMove(clickedMove, game, game.state);
        return;
      }
      // If only push variants matched (no base move), just execute the first
      if (pushVariants.length > 0 && baseMoves.length === 0) {
        setDeployMode(false);
        executeMove(pushVariants[0], game, game.state);
        return;
      }

      // Island: clicking an enemy that a slide only stops in front of
      if (slideBlocks.some((b) => b.q === q && b.r === r)) {
        setMessage(
          "Slides don't capture: the slide stops on the hex before this enemy. To take it, land on it by walking, push it, or charge it."
        );
        return;
      }

      // Check if clicking own piece (exit deploy mode)
      const clickedPiece = Object.values(state.pieces).find(
        (p) => p.q === q && p.r === r && p.player === state.currentPlayer
      );
      if (clickedPiece) {
        setDeployMode(false);
        setSelectedPieceId(clickedPiece.id);
        const moves = game.genMoves(game.state, clickedPiece);
        setValidMoves(moves);
        // Island: enemies this piece's slides stop at, unless another move
        // already targets them (then the click takes that move instead)
        setSlideBlocks(
          slidesOn && !config.slideKill
            ? game
                .slideLines(game.state, clickedPiece)
                .flatMap((l) => (l.blocker ? [{ q: l.blocker.q, r: l.blocker.r }] : []))
                .filter((b) => !moves.some((m) => m.destQ === b.q && m.destR === b.r))
            : []
        );
        const captures = moves.filter(
          (m) =>
            (m.type === "JUMP" && m.isCapture) ||
            (m.type === "CHAIN_JUMP" && (m.enemyKills ?? 0) > 0) ||
            m.type === "LAND_CAPTURE" ||
            (m.type === "CHARGE" && m.isCapture) ||
            (m.type === "PUSH" && m.isCapture)
        ).length;
        const pushes = moves.filter(
          (m) => m.type === "PUSH" || m.type === "CHARGE"
        ).length;
        let msg = `Selected piece. ${moves.length} moves.`;
        if (pitTrail) {
          const n = stepsOf(clickedPiece);
          const onSafe = game.board.isSafe(clickedPiece.q, clickedPiece.r);
          msg = moves.length
            ? `${pieceLabel(clickedPiece)} — moves ${config.trailExact ? "exactly" : "up to"} ${n}. ${moves.length} place${moves.length === 1 ? "" : "s"} to go.${onSafe ? (config.trailSafeToSafeBan ? " It's on Safe: the founder's rule says it must end off Safe, and this hex won't fall." : " It's on Safe: this hex won't fall when it leaves.") : " The hex it leaves will fall."}`
            : `${pieceLabel(clickedPiece)} is TRAPPED — no legal move of exactly ${n}.`;
        } else if (invasionPromo) {
          const rank = clickedPiece.promotionRank ?? 0;
          msg =
            rank === 0
              ? `Pawn — moves 1. End a move on the enemy's outer ring (outlined in your colour, far side) to become a Soldier. ${moves.length} moves.`
              : rank === 1
                ? `Soldier — walks up to 2. Capture on the enemy half to become a Champion. ${moves.length} moves.`
                : `Champion — walks up to 3. ${moves.length} moves.`;
        } else if (islandPromo) {
          const rank = clickedPiece.promotionRank ?? 0;
          const slide = slidesOn ? " or slide (cyan) in a straight line — slides don't capture" : "";
          msg =
            rank === 0
              ? `Pawn — moves 1. Step onto the gold ISLAND ring to become a Soldier. ${moves.length} moves.`
              : rank === 1
                ? `Soldier — walks up to 2${slide}. Capture on the enemy half, or from the island, to become a Champion. ${moves.length} moves.`
                : `Champion — walks up to 3${slide}. ${moves.length} moves.`;
        } else if (config.promotionMode) {
          const pr = promoProgress(clickedPiece, config);
          const gain = config.promotionGrowthPerRound ?? 1;
          const growth =
            pr.rank === 2
              ? "fully promoted"
              : pr.home
                ? `on your half: +${gain} power at round end, ${RANK_NAMES[pr.rank + 1]} in ${pr.roundsToNext} round${pr.roundsToNext === 1 ? "" : "s"} if it stays`
                : "off your half: NOT growing — move back to your shaded half to grow";
          msg = `${RANK_NAMES[pr.rank]}, power ${pr.power}${pr.next !== null ? `/${pr.next}` : ""} — ${growth}. ${moves.length} moves.`;
        }
        if (captures) msg += ` ${captures} capture(s)!`;
        if (pushes) msg += ` ${pushes} push(es).`;
        setMessage(msg);
        return;
      }

      // Check if clicking an empty deploy zone hex — auto-deploy
      if (
        config.deployEnabled &&
        (state.reservePieces?.[state.currentPlayer] ?? 0) > 0
      ) {
        const allM = game.allMoves(game.state);
        const deployMove = allM.find(
          (m) => m.type === "DEPLOY" && m.destQ === q && m.destR === r
        );
        if (deployMove) {
          executeMove(deployMove, game, game.state);
          return;
        }
      }

      // Deselect
      setDeployMode(false);
      setSelectedPieceId(null);
      setValidMoves([]);
      setSlideBlocks([]);
      setMessage(`${playerName(state.currentPlayer)}: select a piece.`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, validMoves, isAI, executeMove, playerName, config, slideBlocks, slidesOn, islandPromo, invasionPromo, pitTrail]
  );

  // --- Deploy mode ---
  const handleDeployClick = useCallback(() => {
    if (state.winner !== null) return;
    if (isAI(state.currentPlayer)) return;
    if (animating.current) return;

    const game = gameRef.current;
    const allM = game.allMoves(game.state);
    const deployMoves = allM.filter((m) => m.type === "DEPLOY");
    if (!deployMoves.length) return;

    setDeployMode(true);
    setSelectedPieceId(null);
    setValidMoves(deployMoves);
    setMessage(`Select a deploy zone hex to place a reinforcement.`);
  }, [state, isAI]);

  // --- Undo ---
  const handleUndo = useCallback(() => {
    if (!history.length || state.winner !== null) return;
    const game = gameRef.current;

    if (playerCount > 2) {
      // Free-for-all: on your turn, step back past the AI seats' moves to
      // your own last turn (a human seat's undo never strands you on an AI turn)
      const newHistory = [...history];
      let prev = newHistory.pop()!;
      if (!isAI(state.currentPlayer)) {
        while (isAI(prev.state.currentPlayer) && newHistory.length) {
          prev = newHistory.pop()!;
        }
      }
      game.state = game.snapshot(prev.state);
      setHistory(newHistory);
    } else if (
      // If playing vs AI, undo both moves
      history.length >= 2 &&
      !isAI(state.currentPlayer) &&
      isAI((1 - state.currentPlayer) as 0 | 1)
    ) {
      const newHistory = [...history];
      newHistory.pop(); // AI move
      const prev = newHistory.pop()!; // player move
      game.state = game.snapshot(prev.state);
      setHistory(newHistory);
    } else {
      const newHistory = [...history];
      const prev = newHistory.pop()!;
      game.state = game.snapshot(prev.state);
      setHistory(newHistory);
    }

    setSelectedPieceId(null);
    setValidMoves([]);
    setSlideBlocks([]);
    setMessage(
      `Move undone. ${playerName(game.state.currentPlayer)}'s turn.`
    );
    setState({ ...game.state });
  }, [history, state.winner, state.currentPlayer, isAI, playerName, playerCount]);

  // --- New game ---
  const handleNewGame = useCallback(() => {
    const game = gameRef.current;
    game.reset();
    setHistory([]);
    setSelectedPieceId(null);
    setValidMoves([]);
    setDeployMode(false);
    setPendingPush(null);
    aiThinking.current = false;
    setMessage(`New game! ${playerName(game.state.currentPlayer)}'s turn.`);
    setState({ ...game.state });
  }, [playerName]);

  // --- Apply new config ---
  // The app shell stores it and remounts this page with a fresh game.
  const handleConfigChange = useCallback(
    (newConfig: GameConfig) => {
      try {
        new Game(newConfig);
      } catch (e) {
        // e.g. Settings changes that a 3-4 player board can't support
        setMessage(`Can't use those settings: ${(e as Error).message}`);
        return;
      }
      onConfigChange(newConfig);
    },
    [onConfigChange]
  );

  // Reset game when a seat switches between Human and AI
  const handleSeatModeChange = useCallback(
    (seat: PlayerId, mode: PlayerMode) => {
      setSeatModes((prev) => prev.map((m, i) => (i === seat ? mode : m)));
      // Defer reset to after state update
      setTimeout(() => {
        const game = gameRef.current;
        game.reset();
        setHistory([]);
        setSelectedPieceId(null);
        setValidMoves([]);
        aiThinking.current = false;
        const first = game.state.currentPlayer;
        const firstName =
          seat === first && mode === "ai" ? `AI ${seatName(first)}` : seatName(first);
        setMessage(`New game! ${firstName} goes first.`);
        setState({ ...game.state });
      }, 0);
    },
    []
  );

  // Turn indicator
  let turnText: string;
  let turnColor: string;
  if (state.winner !== null) {
    turnText =
      state.winner === "draw"
        ? "DRAW!"
        : `${seatName(state.winner).toUpperCase()} WINS!`;
    turnColor = "border-yellow-500 text-yellow-500";
  } else {
    const cp = state.currentPlayer;
    const name = seatName(cp).toUpperCase();
    turnText = isAI(cp) ? `${name} AI THINKING...` : `${name}'S TURN`;
    turnColor = `${SEAT_COLORS[cp].border} ${SEAT_COLORS[cp].text}`;
  }

  // Free-for-all only: turn order, and legal-move counts for the scoreboard
  const turnOrder = config.turnOrder ?? seatsInPlay;
  const humanSeats = seatsInPlay.filter((p) => !isAI(p));
  const ffaSubtitle =
    humanSeats.length === 0
      ? `AI free-for-all — ${playerCount} AIs, watch them battle!`
      : humanSeats.length === 1
        ? `You are ${seatName(humanSeats[0])} — ${playerCount}-player free-for-all, last one able to move wins`
        : `${playerCount}-player free-for-all — ${seatName(turnOrder[0])} goes first`;

  return (
    <div className="w-full flex flex-col items-center">
      <p className="text-sm text-gray-400 mb-3">
        {playerCount > 2
          ? ffaSubtitle
          : redMode === "ai" && blueMode === "ai"
            ? "AI vs AI — watch them battle!"
            : redMode === "human" && blueMode === "human"
              ? "2 Player — Red goes first"
              : redMode === "ai"
                ? "You are Blue — click a piece, then click where to move"
                : "You are Red — click a piece, then click where to move"}
      </p>

      <div className="flex gap-5 items-start flex-wrap justify-center w-full">
        {/* Board: sized to its column (the SVG has no width of its own) */}
        <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3 sm:p-4 w-full max-w-[620px] flex justify-center">
          <HexBoard
            pieces={state.pieces}
            validMoves={pendingPush
              ? pendingPush.pushMoves.reduce<Move[]>((acc, m) => {
                  const fup = m.followUpPush!;
                  const target = state.pieces[fup.targetId];
                  if (target) {
                    acc.push({ type: "PUSH", pieceId: m.pieceId, destQ: target.q, destR: target.r, targetId: fup.targetId, pushDest: fup.pushDest });
                  }
                  return acc;
                }, [])
              : validMoves
            }
            selectedPieceId={selectedPieceId}
            currentPlayer={state.currentPlayer}
            isInteractive={!isAI(state.currentPlayer) && state.winner === null && !animating.current}
            onHexClick={handleHexClick}
            config={config}
            animOverride={animOverride}
            deadCells={state.deadCells ?? []}
            eliminated={playerCount > 2 ? state.eliminated : undefined}
            slideBlocks={slideBlocks}
            flash={promoFlash}
            trapped={trapped}
            invasion={invasionPromo}
          />
        </div>

        {/* Info panel */}
        <div className="w-[300px] flex flex-col gap-3">
          {/* Turn indicator */}
          <div
            className={`bg-[#16213e] border-2 rounded-xl p-3 text-center text-lg font-bold ${turnColor}`}
          >
            {turnText}
          </div>

          {/* Mode selectors (one per seat) */}
          <div className={playerCount > 2 ? "grid grid-cols-2 gap-2" : "flex gap-2"}>
            {seatsInPlay.map((seat) => (
              <label key={seat} className="flex-1 text-sm text-gray-400">
                {seatName(seat)}:{" "}
                <select
                  value={seatModes[seat]}
                  onChange={(e) =>
                    handleSeatModeChange(seat, e.target.value as PlayerMode)
                  }
                  className="bg-[#1a1a2e] text-gray-200 border border-[#555] rounded px-1 py-0.5"
                >
                  <option value="human">Human</option>
                  <option value="ai">AI</option>
                </select>
              </label>
            ))}
          </div>

          {/* Free-for-all AI has no levels */}
          {playerCount > 2 && seatsInPlay.some((p) => isAI(p)) && (
            <div className="text-xs text-gray-500">
              AI seats play greedy: the move that leaves them the most moves
              and the strongest rival the fewest.
            </div>
          )}

          {/* AI difficulty */}
          {playerCount === 2 && (redMode === "ai" || blueMode === "ai") && (
            <label className="text-sm text-gray-400">
              AI Level:{" "}
              <select
                value={difficulty}
                onChange={(e) =>
                  setDifficulty(Number(e.target.value) as AIDifficulty)
                }
                className="bg-[#1a1a2e] text-gray-200 border border-[#555] rounded px-1 py-0.5"
              >
                {([1, 2, 3, 4, 5, 6] as AIDifficulty[]).map((d) => (
                  <option key={d} value={d}>
                    {d} — {DIFFICULTY_LABELS[d]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {config.promotionMode && playerCount === 2 && (redMode === "ai" || blueMode === "ai") && (
            <div className="text-xs text-gray-500">
              Promotion AI is greedy (level 1 plays looser); it prefers
              landing captures and charges that destroy, then moves that
              keep pieces growing at home.
            </div>
          )}

          {/* Trail quick options: players, board, piece types */}
          {config.trailMode && !managed && (
          <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3 flex flex-col gap-2">
          <div className="text-xs text-gray-500 uppercase tracking-wider">
            Trail options
          </div>
          {/* Trail piece types (full Trail board only: the special
              slots are defined on the radius-5 starts) */}
          {config.trailMode && config.boardRadius > 3 && playerCount === 2 && (
            <label className="text-sm text-gray-400">
              Pieces:{" "}
              <select
                value={config.trailPieces}
                onChange={(e) =>
                  handleConfigChange(
                    withTrailPieces(config, e.target.value as TrailPiecesVariant)
                  )
                }
                className="bg-[#1a1a2e] text-gray-200 border border-[#555] rounded px-1 py-0.5"
              >
                <option value="uniform">Uniform (all soldiers)</option>
                <option value="scouts">Scouts ×2 (range 3)</option>
                <option value="hoppers">Hoppers ×2</option>
                <option value="hopper1">Hopper ×1</option>
              </select>
            </label>
          )}

          {/* Trail player count: 2-player Trail or a free-for-all board */}
          {config.trailMode && (
            <label className="text-sm text-gray-400">
              Players:{" "}
              <select
                value={playerCount > 2 ? (ffaPreset?.id ?? "custom") : "2p"}
                onChange={(e) => {
                  const preset = TRAIL_FFA_PRESETS.find((p) => p.id === e.target.value);
                  if (e.target.value === "2p") handleConfigChange(TRAIL_CONFIG);
                  else if (preset) handleConfigChange(preset.config);
                }}
                className="bg-[#1a1a2e] text-gray-200 border border-[#555] rounded px-1 py-0.5"
              >
                <option value="2p">2 players (Trail)</option>
                {TRAIL_FFA_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                {playerCount > 2 && !ffaPreset && (
                  <option value="custom" disabled>
                    {playerCount} players (custom board)
                  </option>
                )}
              </select>
            </label>
          )}

          {/* Trail board: fixed layouts or a generated board per radius */}
          {config.trailMode && playerCount === 2 && (
            <label className="text-sm text-gray-400">
              Board:{" "}
              <select
                value={
                  config.trailBoardKind ??
                  (JSON.stringify(config.customTiles) === JSON.stringify(MINI_CONFIG.customTiles)
                    ? "mini"
                    : JSON.stringify(config.customTiles) === JSON.stringify(TRAIL_CONFIG.customTiles)
                      ? "trail"
                      : `gen-${config.boardRadius}`)
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "mini") handleConfigChange(MINI_CONFIG);
                  else if (v === "trail") handleConfigChange(TRAIL_CONFIG);
                  else if (v.startsWith("gen-"))
                    handleConfigChange(
                      generatedTrailConfig(parseInt(v.slice(4), 10), Date.now())
                    );
                }}
                className="bg-[#1a1a2e] text-gray-200 border border-[#555] rounded px-1 py-0.5"
              >
                <option value="mini">Radius 3 · Mini (fixed)</option>
                <option value="gen-3">Radius 3 · generated</option>
                <option value="gen-4">Radius 4 · generated</option>
                <option value="trail">Radius 5 · Trail (fixed)</option>
                <option value="gen-5">Radius 5 · generated</option>
                <option value="gen-6">Radius 6 · generated</option>
              </select>
            </label>
          )}
          </div>
          )}

          {/* Scoreboard */}
          {playerCount > 2 ? (
            <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3 flex flex-col gap-1.5">
              {turnOrder.map((seat) => {
                const outAt = state.eliminated.indexOf(seat);
                const toMove = state.winner === null && state.currentPlayer === seat;
                const pieces = Object.values(state.pieces).filter((p) => p.player === seat).length;
                return (
                  <div
                    key={seat}
                    className={`flex items-center justify-between text-sm ${outAt >= 0 ? "opacity-50" : ""}`}
                  >
                    <span className={`font-bold ${SEAT_COLORS[seat].text}`}>
                      {toMove ? "▶ " : ""}
                      {playerName(seat)}
                    </span>
                    <span className="text-xs text-gray-400">
                      {state.winner === seat
                        ? "WINNER"
                        : outAt >= 0
                          ? `out ${outAt + 1}${["st", "nd", "rd"][outAt] ?? "th"}`
                          : `${pieces} pieces · ${rules.allMoves(state, seat).length} moves`}
                    </span>
                  </div>
                );
              })}
              <div className="text-xs text-gray-500 text-center mt-1">
                {state.deadCells?.length ?? 0} hexes dead · no move = out
              </div>
            </div>
          ) : (
          <>
          <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-4 flex justify-around">
            <div className="text-center">
              <div className="text-sm font-bold text-red-500">
                {isAI(0) ? "AI Red" : "Red"}
              </div>
              <div className="text-4xl font-bold text-red-500">{redCount}</div>
              <div className="text-xs text-gray-500">
                {config.promotionMode
                  ? promoSummary(0)
                  : pitTrail
                    ? mobileText(0)
                    : config.trailMode
                    ? `${state.deadCells?.length ?? 0} hexes dead`
                    : `${redKills}/${killTarget} kills`}
              </div>
              {config.deployEnabled && (
                <div className="text-xs text-cyan-400 mt-0.5">
                  +{state.reservePieces?.[0] ?? 0} reserve
                </div>
              )}
            </div>
            <div className="text-2xl text-gray-600 self-center">vs</div>
            <div className="text-center">
              <div className="text-sm font-bold text-blue-500">
                {isAI(1) ? "AI Blue" : "Blue"}
              </div>
              <div className="text-4xl font-bold text-blue-500">
                {blueCount}
              </div>
              <div className="text-xs text-gray-500">
                {config.promotionMode
                  ? promoSummary(1)
                  : pitTrail
                    ? mobileText(1)
                    : config.trailMode
                    ? "no move = loss"
                    : `${blueKills}/${killTarget} kills`}
              </div>
              {config.deployEnabled && (
                <div className="text-xs text-cyan-400 mt-0.5">
                  +{state.reservePieces?.[1] ?? 0} reserve
                </div>
              )}
            </div>
          </div>
          {pitTrail && (
            <div className="text-xs text-gray-500 text-center -mt-1">
              {state.deadCells?.length ?? 0} hexes fallen · no move at the start of your turn = loss
              {(config.trailDrawPlies ?? 0) > 0 && ` · ${state.trailQuietPlies ?? 0}/${config.trailDrawPlies} plies with no new trap`}
            </div>
          )}
          {config.promotionMode && (
            <div className="text-xs text-gray-500 text-center -mt-1">
              Round {promoRound} · {promoQuiet} quiet round{promoQuiet === 1 ? "" : "s"} (draw at {config.promotionStalemateRounds ?? 50})
            </div>
          )}
          {islandPromo && (
            <div className="bg-[#16213e] border-2 border-[#8a6d1c] rounded-xl p-3 text-xs leading-relaxed text-gray-300">
              <div className="text-sm font-bold text-[#ffd75e] mb-1">
                How Island + Slide works
              </div>
              <ul className="flex flex-col gap-1 list-disc pl-4">
                <li>
                  <span className="text-[#ffd75e] font-bold">Island ring</span> (gold, around the Pit): a Pawn that ends
                  its move there becomes a <b>Soldier</b> at once.
                </li>
                <li>
                  A Soldier that captures on the enemy half (
                  <span className="text-red-400">Red&apos;s enemy half: left</span>,{" "}
                  <span className="text-blue-400">Blue&apos;s: right</span>), or from the island ring, becomes a{" "}
                  <b>Champion</b>.
                </li>
                {slidesOn && (
                  <li>
                    Soldiers and Champions may <span className="text-[#38e1ff] font-bold">slide</span> in a straight
                    line until something blocks them.{" "}
                    {config.slideKill ? (
                      <span className="text-amber-400">Slide-kill is ON: a slide that reaches an enemy captures it.</span>
                    ) : (
                      <>Slides never capture: capture by walking onto an enemy, pushing, or charging.</>
                    )}
                  </li>
                )}
              </ul>
            </div>
          )}
          {invasionPromo && (
            <div className="bg-[#16213e] border-2 border-[#8a3a3a] rounded-xl p-3 text-xs leading-relaxed text-gray-300">
              <div className="text-sm font-bold text-[#ff8a7e] mb-1">How D2 promotion works</div>
              <ul className="flex flex-col gap-1 list-disc pl-4">
                <li>
                  A Pawn that ends its move on the enemy&apos;s outer ring becomes a <b>Soldier</b> at once:{" "}
                  <span className="text-red-400">Red&apos;s ring is the red dashed edge on the left</span>,{" "}
                  <span className="text-blue-400">Blue&apos;s the blue dashed edge on the right</span>.
                </li>
                <li>A Soldier that captures on the enemy half (the other colour&apos;s shading) becomes a <b>Champion</b>.</li>
                <li>No power, no growth: ranks come only from invading and capturing.</li>
              </ul>
            </div>
          )}
          {config.promotionMode && !islandPromo && !invasionPromo && (
            <div className="bg-[#16213e] border-2 border-violet-800 rounded-xl p-3 text-xs leading-relaxed text-gray-300">
              <div className="text-sm font-bold text-violet-300 mb-1">
                How promotion works
              </div>
              Promotion is automatic — there is no promote button. At the end
              of every round, each token standing on its own shaded half
              (<span className="text-red-400">Red: right</span>,{" "}
              <span className="text-blue-400">Blue: left</span>) gains{" "}
              {config.promotionGrowthPerRound ?? 1} power (the gold ring
              fills). {config.promotionSoldierAt ?? 4} power → Soldier (S:
              moves 2, can charge and capture by landing).{" "}
              {config.promotionChampionAt ?? 8} → Champion (C: moves 3).
              Tokens off their half don&apos;t grow (grey ring).
              <div className="mt-1.5 flex flex-col gap-0.5">
                {([0, 1] as const).map((seat) => {
                  const np = nextPromotion(Object.values(state.pieces), seat, config);
                  return (
                    <div key={seat} className={SEAT_COLORS[seat].text}>
                      {seatName(seat)}:{" "}
                      {np
                        ? `${np.count} token${np.count === 1 ? "" : "s"} → ${np.rank} in ${np.rounds} round${np.rounds === 1 ? "" : "s"}`
                        : "nothing growing (no tokens below Champion on home half)"}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </>
          )}

          {/* Status */}
          <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-4 min-h-[70px]">
            <div className="text-xs text-gray-500 uppercase tracking-wider">
              Status
            </div>
            <div className="text-sm mt-1 leading-relaxed">{message}</div>
          </div>

          {/* Buttons */}
          <div className="flex gap-2">
            <button
              onClick={handleNewGame}
              className="flex-1 py-2.5 text-base cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-200 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all"
            >
              Reset
            </button>
            <button
              onClick={handleUndo}
              className="flex-1 py-2.5 text-base cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-200 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all"
            >
              Undo
            </button>
          </div>
          {config.deployEnabled && !isAI(state.currentPlayer) && state.winner === null && (state.reservePieces?.[state.currentPlayer] ?? 0) > 0 && (
            <button
              onClick={handleDeployClick}
              className={`w-full py-2 text-sm cursor-pointer border-2 rounded-md transition-all ${
                deployMode
                  ? "border-cyan-400 bg-cyan-900/30 text-cyan-300"
                  : "border-cyan-700 bg-[#1a1a2e] text-cyan-400 hover:bg-cyan-900/20 hover:border-cyan-500"
              }`}
            >
              Deploy Reinforcement ({state.reservePieces?.[state.currentPlayer] ?? 0} left)
            </button>
          )}
          {/* Move log */}
          <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3">
            <div className="flex items-center justify-between">
              <div className="text-xs text-gray-500 uppercase tracking-wider">Move log</div>
              <div className="text-[11px] text-gray-600">{history.length} move{history.length === 1 ? "" : "s"}</div>
            </div>
            {history.length === 0 ? (
              <div className="text-xs text-gray-600 mt-1">No moves yet.</div>
            ) : (
              <ol ref={logRef} className="mt-1.5 max-h-[160px] overflow-y-auto flex flex-col gap-0.5 text-xs leading-snug">
                {history.map((h, i) => (
                  <li key={i} className="flex gap-1.5">
                    <span className="text-gray-600 w-6 shrink-0 text-right">{i + 1}.</span>
                    <span className={SEAT_COLORS[h.player].text}>{h.desc}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
          {/* Online play uses the Standard rules only */}
          {!config.trailMode && !config.promotionMode && (
            <a
              href={`/play/${Math.random().toString(36).slice(2, 8)}`}
              className="w-full py-2.5 text-base text-center cursor-pointer border-2 border-emerald-700 rounded-md bg-[#1a1a2e] text-emerald-400 hover:bg-emerald-900/30 hover:border-emerald-500 transition-all block"
            >
              Play Online
            </a>
          )}

          {/* Settings */}
          {!managed && <SettingsPanel config={config} defaults={defaultConfig} onApply={handleConfigChange} />}

          {/* Legend */}
          <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3 text-xs leading-relaxed text-gray-400">
            <div className="text-sm text-gray-300 font-bold mb-1">
              {managed ? "Legend" : "How to Play"}
            </div>
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#0d0d1a] border border-[#555] mr-1 align-middle" />{" "}
            {config.promotionMode || pitTrail ? "Pit (no entry)" : "Killbox (death)"}{" "}
            {!config.promotionMode && !config.trailMode && (
              <>
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#5c4d3a] mr-1 align-middle" />{" "}
                Fortress (no push)
              </>
            )}
            {config.promotionMode && (
              <>
                {" "}
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#3a2329] border border-[#6b3a40] mr-1 align-middle" />{" "}
                Red home{" "}
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#1d2c5c] border border-[#3a5aa0] mr-1 align-middle" />{" "}
                Blue home
                {islandPromo && (
                  <>
                    {" "}
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#5a4712] border border-[#f2c744] mr-1 align-middle" />{" "}
                    Island (promote)
                  </>
                )}
                {invasionPromo && (
                  <>
                    {" "}
                    <span className="inline-block w-2.5 h-2.5 rounded-sm border-2 border-[#ff6b5e] mr-1 align-middle" />{" "}
                    <span className="inline-block w-2.5 h-2.5 rounded-sm border-2 border-[#5eb0ff] mr-1 align-middle" />{" "}
                    Invasion ring (Red / Blue promote here)
                  </>
                )}
              </>
            )}
            {pitTrail && (
              <>
                {" "}
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#17101f] border border-[#6b5636] mr-1 align-middle" />{" "}
                Fallen (Pit)
                {(config.safeCells?.length ?? 0) > 0 && (
                  <>
                    {" "}
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#0f3b33] border border-[#3ddc97] mr-1 align-middle" />{" "}
                    Safe
                  </>
                )}{" "}
                <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-dashed border-[#ff4d4d] mr-1 align-middle" />{" "}
                Trapped
              </>
            )}
            {config.deployEnabled && (
              <>
                {" "}
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#2e1a1a] border border-[#6b2d2d] mr-1 align-middle" />{" "}
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#1a1a2e] border border-[#2d2d6b] mr-1 align-middle" />{" "}
                Deploy
              </>
            )}
            <br />
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#4f4] mr-1 align-middle" />{" "}
            Move{" "}
            {!config.trailMode && (<><span className="inline-block w-2.5 h-2.5 rounded-full bg-[#f90] mr-1 align-middle" />{" "}
            Push{" "}</>)}
            {!config.trailMode && (<><span className="inline-block w-2.5 h-2.5 rounded-full bg-[#f44] mr-1 align-middle" />{" "}
            Capture{" "}</>)}
            {!config.trailMode && !config.promotionMode && (<><span className="inline-block w-2.5 h-2.5 rounded-full bg-[#f0f] mr-1 align-middle" />{" "}
            Chain</>)}
            {slidesOn && (
              <>
                {" "}
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#38e1ff] mr-1 align-middle" />{" "}
                Slide
              </>
            )}
            {config.deployEnabled && (
              <>
                {" "}
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#0cf] mr-1 align-middle" />{" "}
                Deploy
              </>
            )}
            {!managed && <br />}
            {managed ? null : islandPromo
              ? `Island + Slide: everyone starts as a Pawn, one ring in from the edge; the centre is the Pit (no piece may enter it). Pawns move 1 and push. End a move on the gold island ring and the Pawn becomes a Soldier at once (walks up to 2). A Soldier that captures on the enemy half, or from the island ring, becomes a Champion (walks up to 3). Soldiers and Champions can also charge (straight move + shove) and capture by landing on an enemy${slidesOn ? `, and may slide in a straight line until the next hex is the edge, the Pit or a piece${config.slideKill ? " — slide-kill is on, so a slide that reaches an enemy captures it" : " — a slide is movement only and never captures"}` : ""}. Push or charge an enemy into the Pit or off the board to destroy it. Destroy all enemy tokens to win; ${config.promotionStalemateRounds ?? 50} rounds with no capture is a draw.`
              : config.promotionMode
              ? `Promotion: everyone starts as a Pawn on the ring (the centre is the Pit — no piece may enter it). End a round on your own half (Red: right, Blue: left; the centre line counts for neither side) to gain ${config.promotionGrowthPerRound ?? 1} power — ${config.promotionSoldierAt ?? 4} power = Soldier (S, moves up to 2), ${config.promotionChampionAt ?? 8} = Champion (C, moves up to 3). Pawns move 1 and push only; Soldiers and Champions can also charge (straight move + shove) and capture by landing on an enemy. Push or charge an enemy into the Pit or off the board to destroy it. Destroy all enemy tokens to win; ${config.promotionStalemateRounds ?? 50} rounds with no capture is a draw. Clicking a highlighted hex takes the strongest action there (capture, then charge, then push, then move).`
              : config.winCondition === "first_to_kills"
              ? `First to ${killTarget} kills wins!`
              : config.winCondition === "last_standing"
                ? "Reduce opponent to 1 piece to win!"
                : config.winCondition === "no_move_loses" && playerCount > 2
                  ? `Trail free-for-all (${playerCount} players): move one of your pieces up to ${config.trailMoveRange} hex${config.trailMoveRange === 1 ? "" : "es"} through empty hexes. The hex it leaves dies forever (✕). Pits cannot be entered. Turns go ${turnOrder.map(seatName).join(" → ")}. Start your turn with no legal move and you are out: your pieces stay as grey obstacles. Last player left wins.` +
                    (config.fairStart
                      ? " Fair Start: your first move cannot be the mirror image of the previous player's first move."
                      : "")
                : config.winCondition === "no_move_loses"
                  ? `Trail: move a piece up to ${config.trailMoveRange} hex${config.trailMoveRange === 1 ? "" : "es"} through empty hexes. The hex it leaves dies forever (✕). Pits cannot be entered. Start your turn with no legal move and you lose.` +
                    (config.fairStart
                      ? " Fair Start: the second player's first move cannot be the mirror image of the first player's."
                      : "") +
                    (config.trailPieces === "scouts"
                      ? " Scouts (S) move up to 3 hexes."
                      : config.trailPieces === "hoppers" || config.trailPieces === "hopper1"
                        ? " Hoppers (H) can also hop exactly 2 hexes in a straight line over anything (piece, pit, or dead hex) to a live empty hex."
                        : "")
                  : "Eliminate all enemy pieces to win!"}
          </div>
        </div>
      </div>
    </div>
  );
}
