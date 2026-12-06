"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hexToPixel } from "@/lib/engine";
import {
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
// "About to close": a disc with one empty cell left in its ring
const HOT = "#ff9b3d";

function loadSeats(): { modes: [SeatMode, SeatMode]; level: CoronaLevel } {
  try {
    const raw = JSON.parse(localStorage.getItem(SEATS_KEY) ?? "null");
    if (raw && Array.isArray(raw.modes) && raw.modes.length === 2 && raw.level in CORONA_LEVELS) return raw;
  } catch {
    /* fall through */
  }
  return { modes: ["human", "human"], level: 3 };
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
  /** Settings live in the app's settings panel; a change remounts this. */
  config: CoronaConfig;
}

export default function CoronaGame({ config }: CoronaGameProps) {
  const board = useMemo(() => buildCoronaBoard(config), [config]);
  const [history, setHistory] = useState<CoronaState[]>(() => [initialCoronaState(board)]);
  const state = history[history.length - 1];
  const [seats, setSeats] = useState(loadSeats);
  const [hover, setHover] = useState<number | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  const [lastTurned, setLastTurned] = useState<number[]>([]);
  const [message, setMessage] = useState("Red places first. Click any empty cell.");
  // One line per placement, parallel to history (entry i = move i + 1)
  const [log, setLog] = useState<{ seat: Seat; text: string }[]>([]);
  const thinking = useRef(false);
  const logRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log.length]);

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
      let line = `${NAMES[mover]} (${q},${r})`;
      if (res.judged.length)
        line += ` — closes ${res.judged.length}${res.turned.length ? `, ${res.turned.length} flip${res.turned.length === 1 ? "s" : ""}` : ", no flip"}`;
      if (s.winner !== null) line += s.winner === "draw" ? " — DRAW" : ` — ${NAMES[s.winner]} wins`;
      setLastTurned(res.turned);
      setMessage(msg);
      setHistory((h) => [...h, s]);
      setLog((l) => [...l, { seat: mover, text: line }]);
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
    setLog([]);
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
    setLog((l) => l.slice(0, h.length - 1));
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

  // About to close: unsettled discs with one empty cell left, and the
  // cells that would close them (how many rings each one closes).
  const hotDiscs: number[] = [];
  const closers = new Map<number, number>();
  if (state.winner === null) {
    for (let i = 0; i < state.owner.length; i++) {
      if (state.owner[i] === -1 || state.settled[i] || state.emptyNbrs[i] !== 1) continue;
      hotDiscs.push(i);
      const cell = board.nbrs[i].find((n) => state.owner[n] === -1)!;
      closers.set(cell, (closers.get(cell) ?? 0) + 1);
    }
  }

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
          {/* About to close: orange glow on the disc, orange dot on the closing cell */}
          {hotDiscs.map((i) => {
            const [x, y] = pos(board.cells[i].q, board.cells[i].r);
            return (
              <circle key={`hot${i}`} cx={x} cy={y} r={size * 0.6 + 4} fill="none" stroke={HOT} strokeWidth={2.4} pointerEvents="none">
                <animate attributeName="opacity" values="1;0.45;1" dur="1.6s" repeatCount="indefinite" />
              </circle>
            );
          })}
          {[...closers].map(([cell, n]) => {
            const [x, y] = pos(board.cells[cell].q, board.cells[cell].r);
            return (
              <g key={`cl${cell}`} pointerEvents="none">
                <circle cx={x} cy={y} r={size * (n > 1 ? 0.24 : 0.17)} fill={HOT} opacity={0.85} />
                {n > 1 && (
                  <text x={x} y={y + 0.5} textAnchor="middle" dominantBaseline="central" fontSize={size * 0.3} fontWeight={700} fill="#1a1a2e">
                    {n}
                  </text>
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
            Reset
          </button>
          <button onClick={undo} className={panelBtn} disabled={history.length < 2}>
            Undo
          </button>
        </div>
        <label className="flex items-center justify-between gap-2 text-sm cursor-pointer text-gray-300">
          Show what a placement closes
          <input type="checkbox" checked={showPreview} onChange={(e) => setShowPreview(e.target.checked)} className="w-4 h-4 accent-emerald-500" />
        </label>

        {/* Legend */}
        <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3 text-xs leading-relaxed text-gray-400 flex flex-col gap-1">
          <div className="text-sm text-gray-300 font-bold">Legend</div>
          <div>
            <span className="inline-block w-3 h-3 rounded-full border-2 mr-1.5 align-middle" style={{ borderColor: HOT }} />
            About to close: one empty cell left in its ring. The <span style={{ color: HOT }}>orange dot</span> is the cell that closes
            it (a number = how many rings that cell closes).
          </div>
          <div>
            <span className="inline-block w-3 h-3 rounded-full border-2 mr-1.5 align-middle" style={{ borderColor: CROWN }} />
            Crowned: judged once, never changes again.
          </div>
          <div>The number on an uncrowned disc = empty cells left in its ring.</div>
        </div>

        {/* Move log */}
        <div className="bg-[#16213e] border-2 border-[#333] rounded-xl p-3">
          <div className="flex items-center justify-between">
            <div className="text-xs text-gray-500 uppercase tracking-wider">Move log</div>
            <div className="text-[11px] text-gray-600">{log.length} placed</div>
          </div>
          {log.length === 0 ? (
            <div className="text-xs text-gray-600 mt-1">No moves yet.</div>
          ) : (
            <ol ref={logRef} className="mt-1.5 max-h-[160px] overflow-y-auto flex flex-col gap-0.5 text-xs leading-snug">
              {log.map((l, i) => (
                <li key={i} className="flex gap-1.5">
                  <span className="text-gray-600 w-6 shrink-0 text-right">{i + 1}.</span>
                  <span className={SEAT_COLORS[l.seat].text}>{l.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
