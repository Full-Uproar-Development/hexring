"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hexToPixel } from "@/lib/engine";
import {
  CORONA_DEFAULTS,
  CORONA_LEVELS,
  applyCoronaMove,
  buildCoronaBoard,
  coronaChooseMove,
  countDiscs,
  countSettled,
  initialCoronaState,
  previewCoronaMove,
} from "@/lib/corona";
import type { CoronaConfig, CoronaLevel, CoronaState, Seat } from "@/lib/corona";
import { SEAT_COLORS } from "./seatColors";

type SeatMode = "human" | "ai";
const SEATS_KEY = "hexring-corona-seats";
const NAMES = ["Red", "Blue"] as const;
const CROWN = "#ffd75e";

function loadSeats(): { modes: [SeatMode, SeatMode]; level: CoronaLevel } {
  try {
    const raw = JSON.parse(localStorage.getItem(SEATS_KEY) ?? "null");
    if (raw && Array.isArray(raw.modes) && raw.modes.length === 2 && raw.level in CORONA_LEVELS) return raw;
  } catch {
    /* fall through */
  }
  return { modes: ["human", "ai"], level: 3 };
}

function hexPoints(cx: number, cy: number, size: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + size * Math.cos(a)).toFixed(2)},${(cy + size * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(" ");
}

const panelBtn =
  "flex-1 py-2.5 text-base cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-200 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all";
const selectCls = "bg-[#1a1a2e] text-gray-200 border border-[#555] rounded px-1 py-0.5";

interface CoronaGameProps {
  config: CoronaConfig;
  onConfigChange: (c: CoronaConfig) => void;
}

export default function CoronaGame({ config, onConfigChange }: CoronaGameProps) {
  const board = useMemo(() => buildCoronaBoard(config), [config]);
  const [history, setHistory] = useState<CoronaState[]>(() => [initialCoronaState(board)]);
  const state = history[history.length - 1];
  const [seats, setSeats] = useState(loadSeats);
  const [hover, setHover] = useState<number | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  const [lastTurned, setLastTurned] = useState<number[]>([]);
  const [message, setMessage] = useState("Red places first. Click any empty cell.");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<CoronaConfig>(config);
  const thinking = useRef(false);

  const isAI = useCallback((s: Seat) => seats.modes[s] === "ai", [seats]);
  const name = useCallback((s: Seat) => (isAI(s) ? `AI ${NAMES[s]}` : NAMES[s]), [isAI]);

  useEffect(() => {
    try {
      localStorage.setItem(SEATS_KEY, JSON.stringify(seats));
    } catch {
      /* ignore */
    }
  }, [seats]);

  const play = useCallback(
    (cell: number, from: CoronaState) => {
      const res = applyCoronaMove(board, from, cell);
      const mover = from.toMove;
      const { q, r } = board.cells[cell];
      let msg = `${name(mover)} places at (${q},${r}).`;
      if (res.judged.length) {
        const turnedTo = res.turned.map((c) => NAMES[res.state.owner[c] as Seat]);
        msg += ` Closes ${res.judged.length} ring${res.judged.length === 1 ? "" : "s"}`;
        msg += res.turned.length
          ? `: ${res.turned.length} disc${res.turned.length === 1 ? "" : "s"} turn${res.turned.length === 1 ? "s" : ""} ${[...new Set(turnedTo)].join(" and ")}.`
          : ", nothing turns.";
      }
      const s = res.state;
      if (s.winner !== null) {
        const [a, b] = countDiscs(s.owner);
        msg +=
          s.winner === "draw"
            ? ` Board full, ${a}–${b}: DRAW.`
            : a === b
              ? ` Board full, tied ${a}–${b}: ties go to the second player. ${NAMES[s.winner].toUpperCase()} WINS!`
              : ` Board full, ${a}–${b}. ${NAMES[s.winner].toUpperCase()} WINS!`;
      } else {
        msg += isAI(s.toMove) ? ` ${name(s.toMove)} is thinking…` : ` ${name(s.toMove)} to place.`;
      }
      setLastTurned(res.turned);
      setMessage(msg);
      setHistory((h) => [...h, s]);
    },
    [board, isAI, name]
  );

  // AI turn
  useEffect(() => {
    if (state.winner !== null || !isAI(state.toMove) || thinking.current) return;
    thinking.current = true;
    const lvl = CORONA_LEVELS[seats.level];
    const timer = setTimeout(() => {
      const m = coronaChooseMove(board, state, { depth: lvl.depth, timeMs: lvl.timeMs, noise: lvl.noise });
      thinking.current = false;
      if (m >= 0) play(m, state);
    }, 350);
    return () => {
      clearTimeout(timer);
      thinking.current = false;
    };
  }, [state, isAI, seats.level, board, play]);

  const humanTurn = state.winner === null && !isAI(state.toMove);

  const newGame = (msg = "New game. Red places first.") => {
    thinking.current = false;
    setHistory([initialCoronaState(board)]);
    setLastTurned([]);
    setMessage(msg);
  };

  const undo = () => {
    if (history.length < 2) return;
    let h = history.slice(0, -1);
    // Against the AI, step back to the last position where a human was to move.
    while (h.length > 1 && isAI(h[h.length - 1].toMove)) h = h.slice(0, -1);
    thinking.current = false;
    setHistory(h);
    setLastTurned([]);
    setMessage(`Move undone. ${name(h[h.length - 1].toMove)} to place.`);
  };

  // Geometry
  const R = config.radius;
  const size = R <= 3 ? 40 : R === 4 ? 34 : R === 5 ? 28 : 24;
  const spanX = size * Math.sqrt(3) * (2 * R + 1) + 16;
  const spanY = size * (3 * R + 2) + 16;
  const pos = (q: number, r: number) => hexToPixel(q, r, size);

  const preview =
    showPreview && humanTurn && hover !== null && state.owner[hover] === -1
      ? previewCoronaMove(board, state, hover)
      : null;

  const [discsA, discsB] = countDiscs(state.owner);
  const [setA, setB] = countSettled(state);

  let previewText = "";
  if (preview) {
    if (!preview.judged.length) previewText = "This placement closes no rings.";
    else {
      const parts = preview.judged.map((c, k) => {
        const was = c === hover ? state.toMove : (state.owner[c] as Seat);
        const { q, r } = board.cells[c];
        const who = c === hover ? "your new disc" : `${NAMES[was]} (${q},${r})`;
        return preview.result[k] === was ? `${who} stays ${NAMES[was]}` : `${who} turns ${NAMES[preview.result[k]]}`;
      });
      previewText = `Closes ${preview.judged.length} ring${preview.judged.length === 1 ? "" : "s"}: ${parts.join("; ")}.`;
    }
  }

  let turnText: string, turnColor: string;
  if (state.winner !== null) {
    turnText = state.winner === "draw" ? "DRAW!" : `${NAMES[state.winner].toUpperCase()} WINS!`;
    turnColor = "border-yellow-500 text-yellow-500";
  } else {
    turnText = isAI(state.toMove) ? `${NAMES[state.toMove].toUpperCase()} AI THINKING...` : `${NAMES[state.toMove].toUpperCase()}'S TURN`;
    turnColor = `${SEAT_COLORS[state.toMove].border} ${SEAT_COLORS[state.toMove].text}`;
  }

  return (
    <div className="flex gap-5 items-start flex-wrap justify-center w-full">
      {/* Board */}
      <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3 w-full max-w-[620px]">
        <svg
          viewBox={`${-spanX / 2} ${-spanY / 2} ${spanX} ${spanY}`}
          className="w-full h-auto select-none"
          onMouseLeave={() => setHover(null)}
          role="img"
          aria-label="Corona board"
        >
          {board.pit.map(({ q, r }) => {
            const [x, y] = pos(q, r);
            return (
              <g key={`pit${q},${r}`}>
                <polygon points={hexPoints(x, y, size - 1)} fill="#07070f" stroke="#000" />
                <circle cx={x} cy={y} r={size * 0.45} fill="#000" opacity={0.6} />
              </g>
            );
          })}
          {board.cells.map(({ q, r }, i) => {
            const [x, y] = pos(q, r);
            const empty = state.owner[i] === -1;
            const canPlace = humanTurn && empty;
            return (
              <polygon
                key={i}
                points={hexPoints(x, y, size - 1)}
                fill={hover === i && canPlace ? "#2d3d63" : "#1f2a47"}
                stroke="#34446e"
                strokeWidth={1}
                className={canPlace ? "cursor-pointer" : ""}
                onMouseEnter={() => setHover(i)}
                onClick={() => canPlace && play(i, state)}
              />
            );
          })}
          {/* Discs */}
          {board.cells.map(({ q, r }, i) => {
            const o = state.owner[i];
            if (o === -1) return null;
            const [x, y] = pos(q, r);
            const d = size * 0.6;
            return (
              <g key={`d${i}`} pointerEvents="none">
                {state.settled[i] ? (
                  <circle cx={x} cy={y} r={d + 3.5} fill="none" stroke={CROWN} strokeWidth={2.2} opacity={0.9} />
                ) : null}
                <circle cx={x} cy={y} r={d} fill={SEAT_COLORS[o].piece} style={{ transition: "fill 450ms" }} />
                {i === state.lastMove && <circle cx={x} cy={y} r={d - 3} fill="none" stroke="#fff" strokeWidth={1.6} opacity={0.85} />}
                {!state.settled[i] && (
                  <text x={x} y={y + 0.5} textAnchor="middle" dominantBaseline="central" fontSize={size * 0.42} fill="#fff" opacity={0.85} fontWeight={700}>
                    {state.emptyNbrs[i]}
                  </text>
                )}
                {lastTurned.includes(i) && (
                  <circle cx={x} cy={y} r={d} fill="none" stroke="#fff" strokeWidth={2}>
                    <animate attributeName="r" from={d} to={d + 10} dur="0.9s" fill="freeze" />
                    <animate attributeName="opacity" from="0.9" to="0" dur="0.9s" fill="freeze" />
                  </circle>
                )}
              </g>
            );
          })}
          {/* Ghost disc and what this placement would close */}
          {humanTurn && hover !== null && state.owner[hover] === -1 && (() => {
            const [x, y] = pos(board.cells[hover].q, board.cells[hover].r);
            return <circle cx={x} cy={y} r={size * 0.6} fill={SEAT_COLORS[state.toMove].piece} opacity={0.45} pointerEvents="none" />;
          })()}
          {preview?.judged.map((c, k) => {
            const [x, y] = pos(board.cells[c].q, board.cells[c].r);
            const was = c === hover ? state.toMove : state.owner[c];
            const turns = preview.result[k] !== was;
            return (
              <g key={`p${c}`} pointerEvents="none">
                <circle cx={x} cy={y} r={size * 0.6 + 5} fill="none" stroke={SEAT_COLORS[preview.result[k]].piece} strokeWidth={turns ? 3 : 1.5} strokeDasharray="4 3" />
                {turns && (
                  <circle cx={x} cy={y} r={size * 0.22} fill={SEAT_COLORS[preview.result[k]].piece} stroke="#fff" strokeWidth={1.2} />
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Panel */}
      <div className="w-full max-w-[300px] flex flex-col gap-3">
        <div className={`bg-[#16213e] border-2 rounded-xl p-3 text-center text-lg font-bold ${turnColor}`}>{turnText}</div>

        <div className="flex gap-2">
          {([0, 1] as Seat[]).map((s) => (
            <label key={s} className="flex-1 text-sm text-gray-400">
              {NAMES[s]}:{" "}
              <select
                value={seats.modes[s]}
                onChange={(e) => {
                  const modes = [...seats.modes] as [SeatMode, SeatMode];
                  modes[s] = e.target.value as SeatMode;
                  setSeats({ ...seats, modes });
                  newGame(`New game. ${modes[0] === "ai" ? "AI Red" : "Red"} places first.`);
                }}
                className={selectCls}
              >
                <option value="human">Human</option>
                <option value="ai">AI</option>
              </select>
            </label>
          ))}
        </div>
        {(seats.modes[0] === "ai" || seats.modes[1] === "ai") && (
          <label className="text-sm text-gray-400">
            AI Level:{" "}
            <select
              value={seats.level}
              onChange={(e) => setSeats({ ...seats, level: Number(e.target.value) as CoronaLevel })}
              className={selectCls}
            >
              {([1, 2, 3, 4, 5] as CoronaLevel[]).map((l) => (
                <option key={l} value={l}>
                  {l} — {CORONA_LEVELS[l].label}
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Scoreboard */}
        <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-4 flex justify-around">
          {([0, 1] as Seat[]).map((s) => (
            <div key={s} className="text-center">
              <div className={`text-sm font-bold ${SEAT_COLORS[s].text}`}>{name(s)}</div>
              <div className={`text-4xl font-bold ${SEAT_COLORS[s].text}`}>{s === 0 ? discsA : discsB}</div>
              <div className="text-xs text-gray-500">{s === 0 ? setA : setB} settled</div>
            </div>
          ))}
        </div>
        <div className="text-xs text-gray-500 text-center -mt-1">
          {state.empties} empty cell{state.empties === 1 ? "" : "s"} left ·{" "}
          {config.ties === "second" ? "a tie goes to Blue (second player)" : "a tie is a draw"}
        </div>

        {/* Status */}
        <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-4 min-h-[70px]">
          <div className="text-xs text-gray-500 uppercase tracking-wider">Status</div>
          <div className="text-sm mt-1 leading-relaxed">{previewText || message}</div>
        </div>

        <div className="flex gap-2">
          <button onClick={() => newGame()} className={panelBtn}>
            New Game
          </button>
          <button onClick={undo} className={panelBtn} disabled={history.length < 2}>
            Undo
          </button>
        </div>
        <label className="flex items-center justify-between gap-2 text-sm cursor-pointer text-gray-300">
          Show what a placement closes
          <input type="checkbox" checked={showPreview} onChange={(e) => setShowPreview(e.target.checked)} className="w-4 h-4 accent-emerald-500" />
        </label>

        {/* Settings */}
        {!settingsOpen ? (
          <button
            onClick={() => {
              setDraft(config);
              setSettingsOpen(true);
            }}
            className="w-full py-2 text-sm cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-400 hover:bg-[#2d3a5c] hover:border-gray-400 hover:text-gray-200 transition-all"
          >
            Settings
          </button>
        ) : (
          <div className="bg-[#16213e] border-2 border-[#555] rounded-xl p-4 space-y-3">
            <div className="text-sm font-bold text-gray-300">Corona Settings</div>
            <label className="flex items-center justify-between gap-2 text-sm">
              <span className="text-gray-300">Board radius</span>
              <select value={draft.radius} onChange={(e) => setDraft({ ...draft, radius: Number(e.target.value) as CoronaConfig["radius"] })} className={`${selectCls} text-xs`}>
                {[3, 4, 5, 6].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center justify-between gap-2 text-sm">
              <span className="text-gray-300">Pit</span>
              <select value={draft.pit} onChange={(e) => setDraft({ ...draft, pit: e.target.value as CoronaConfig["pit"] })} className={`${selectCls} text-xs`}>
                <option value="none">None</option>
                <option value="small">1 cell</option>
                <option value="large">7 cells</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-2 text-sm">
              <span className="text-gray-300">Tied disc count</span>
              <select value={draft.ties} onChange={(e) => setDraft({ ...draft, ties: e.target.value as CoronaConfig["ties"] })} className={`${selectCls} text-xs`}>
                <option value="second">Second player wins</option>
                <option value="draw">Draw</option>
              </select>
            </label>
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => {
                  setSettingsOpen(false);
                  onConfigChange(draft);
                }}
                className="flex-1 py-2 text-sm cursor-pointer border-2 border-emerald-700 rounded-md bg-[#1a1a2e] text-emerald-400 hover:bg-emerald-900/30 hover:border-emerald-500 transition-all"
              >
                Apply & Reset
              </button>
              <button onClick={() => setDraft(CORONA_DEFAULTS)} className="py-2 px-3 text-sm cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-400 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all">
                Defaults
              </button>
              <button onClick={() => setSettingsOpen(false)} className="py-2 px-3 text-sm cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-400 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* How to play */}
        <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3 text-xs leading-relaxed text-gray-400">
          <div className="text-sm text-gray-300 font-bold mb-1">How to Play</div>
          <p>
            Take turns placing one disc of your colour on any empty cell. A disc&apos;s <b className="text-gray-300">ring</b> is
            the cells around it (the pit and the board edge don&apos;t count).
          </p>
          <p className="mt-1.5">
            A disc is judged once, the moment its ring <b className="text-gray-300">closes</b> (fills up): it turns to
            whichever colour holds more of its ring. A tie leaves it alone. Every disc closed by one placement is judged
            together, and judging never sets off more judging.
          </p>
          <p className="mt-1.5">
            A judged disc is <span style={{ color: CROWN }}>crowned</span> (gold ring) and never changes again. The number
            on an uncrowned disc is how many empty cells are left in its ring.
          </p>
          <p className="mt-1.5">When the board is full, more discs wins.</p>
        </div>
      </div>
    </div>
  );
}
