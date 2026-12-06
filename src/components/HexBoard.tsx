"use client";

import { useMemo, useCallback } from "react";
import {
  hexToPixel,
  pixelToHex,
  hexDisk,
  hexRing,
  hexKey,
  parseKey,
} from "@/lib/engine";
import type { Piece, Move, GameConfig, PlayerId } from "@/lib/engine";
import { DEFAULT_CONFIG } from "@/lib/engine";
import { SEAT_COLORS, ELIMINATED_PIECE } from "./seatColors";
import { promoProgress, RANK_LETTERS } from "./promotionInfo";

function hexPoints(cx: number, cy: number, size: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${cx + size * Math.cos(a)},${cy + size * Math.sin(a)}`);
  }
  return pts.join(" ");
}

interface HexBoardProps {
  pieces: Record<number, Piece>;
  validMoves: Move[];
  selectedPieceId: number | null;
  currentPlayer: PlayerId;
  isInteractive: boolean;
  onHexClick: (q: number, r: number) => void;
  config?: GameConfig;
  animOverride?: { pieceId: number; q: number; r: number } | null;
  deadCells?: string[]; // Trail mode: hexes ("q,r") that died during the game
  // Trail free-for-all: seats knocked out; their pieces are drawn as neutral obstacles
  eliminated?: PlayerId[];
  // Island: enemies a selected piece's slide would stop at (slides don't capture)
  slideBlocks?: { q: number; r: number }[];
  // Island: short labels over pieces that just promoted
  flash?: { pieceId: number; text: string }[];
  // Pit Trail: pieces with no legal move right now
  trapped?: number[];
  // D2: outline each seat's invasion ring (the enemy outer ring)
  invasion?: boolean;
}

const SLIDE_COLOR = "#38e1ff";
const ISLAND_FILL = "#5a4712";
const ISLAND_STROKE = "#f2c744";
const SAFE_FILL = "#0f3b33";
const SAFE_STROKE = "#3ddc97";
const TRAPPED = "#ff4d4d";
// D2 invasion ring outlines: the colour of the seat that promotes there
const INVADER = ["#ff6b5e", "#5eb0ff"];

export default function HexBoard({
  pieces,
  validMoves,
  selectedPieceId,
  onHexClick,
  config = DEFAULT_CONFIG,
  animOverride = null,
  deadCells = [],
  eliminated = [],
  slideBlocks = [],
  flash = [],
  trapped = [],
  invasion = false,
}: HexBoardProps) {
  const safeCells = config.safeCells ?? [];
  const pitTrail = !!config.pitTrail;
  // Island + Slide: the island ring (just outside the Pit) promotes Pawns,
  // and ranks come from it rather than from home-half growth.
  const islandOn = !!config.promotionMode && !!config.islandMode && config.islandRing !== false;
  const islandDist = config.killboxRadius + 1;
  const isIsland = (q: number, r: number) =>
    islandOn && Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) === islandDist;
  // Pit Trail: Scout / Runner / Strider read by size as well as number
  const pieceR = (p: Piece) =>
    !pitTrail ? 10 : p.steps ? HEX_SIZE * (0.24 + 0.08 * p.steps) : HEX_SIZE * 0.42;
  // Compute effective radius for viewport sizing
  const effectiveRadius = useMemo(() => {
    if (config.customTiles) {
      let maxR = 1;
      for (const key of Object.keys(config.customTiles)) {
        const { q, r } = parseKey(key);
        maxR = Math.max(maxR, Math.abs(q), Math.abs(r), Math.abs(q + r));
      }
      return maxR;
    }
    return config.boardRadius;
  }, [config.customTiles, config.boardRadius]);

  const HEX_SIZE = effectiveRadius <= 3 ? 40 : effectiveRadius <= 5 ? 30 : 22;
  // Fit the view to the board (pointy-top hexes: sqrt3 * size across a
  // column, 1.5 * size down a row), with room for labels round the edge
  // (wider when D2 prints "RED / BLUE PROMOTES" beside it).
  const padX = invasion ? HEX_SIZE * 2.6 : HEX_SIZE * 0.6;
  const WIDTH = HEX_SIZE * Math.sqrt(3) * (effectiveRadius * 2 + 1) + 2 * padX;
  const HEIGHT = HEX_SIZE * (3 * effectiveRadius + 2) + HEX_SIZE * 1.4;

  const handleClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      const svg = e.currentTarget;
      const rect = svg.getBoundingClientRect();
      const svgX = ((e.clientX - rect.left) / rect.width) * WIDTH - WIDTH / 2;
      const svgY =
        ((e.clientY - rect.top) / rect.height) * HEIGHT - HEIGHT / 2;
      const hex = pixelToHex(svgX, svgY, HEX_SIZE);
      onHexClick(hex.q, hex.r);
    },
    [onHexClick, WIDTH, HEIGHT, HEX_SIZE]
  );

  // --- Derive cell sets from custom tiles OR radius-based config ---
  const { cells, killboxList, fortressList, deployZoneList } = useMemo(() => {
    const cellList: { q: number; r: number; fill: string; stroke: string }[] = [];
    const kbList: { q: number; r: number }[] = [];
    const ftList: { q: number; r: number }[] = [];
    const dzList: { q: number; r: number; player: number }[] = [];

    if (config.customTiles) {
      for (const [key, type] of Object.entries(config.customTiles)) {
        const { q, r } = parseKey(key);
        let fill = "#2a2a3e";
        let stroke = "#444";
        if (type === "killbox") { fill = "#0d0d1a"; stroke = "#333"; kbList.push({ q, r }); }
        else if (type === "fortress") { fill = "#5c4d3a"; stroke = "#8B7355"; ftList.push({ q, r }); }
        else if (type === "deploy0") { fill = "#2e1a1a"; stroke = "#6b2d2d"; dzList.push({ q, r, player: 0 }); }
        else if (type === "deploy1") { fill = "#1a1a2e"; stroke = "#2d2d6b"; dzList.push({ q, r, player: 1 }); }
        else if (type === "start0") { fill = "#3d1a1a"; stroke = "#e74c3c"; }
        else if (type === "start1") { fill = "#1a1a3d"; stroke = "#3498db"; }
        else if (type === "start2") { fill = SEAT_COLORS[2].startFill; stroke = SEAT_COLORS[2].piece; }
        else if (type === "start3") { fill = SEAT_COLORS[3].startFill; stroke = SEAT_COLORS[3].piece; }
        cellList.push({ q, r, fill, stroke });
      }
    } else {
      const boardCells = hexDisk(config.boardRadius);
      const killboxCells = hexDisk(config.killboxRadius);
      const fortressCells = new Set(hexRing(config.fortressRing).map((h) => hexKey(h.q, h.r)));
      const redDeploy = new Set<string>();
      const blueDeploy = new Set<string>();
      if (config.deployEnabled) {
        const dRing = hexRing(config.deployZone);
        const dHalf = Math.floor(dRing.length / 2);
        for (let i = 0; i < dRing.length; i++) {
          const key = hexKey(dRing[i].q, dRing[i].r);
          if (i < dHalf) redDeploy.add(key);
          else blueDeploy.add(key);
        }
      }

      for (const ck of boardCells) {
        const { q, r } = parseKey(ck);
        let fill = "#2a2a3e";
        let stroke = "#444";
        if (killboxCells.has(ck)) { fill = "#0d0d1a"; stroke = "#333"; kbList.push({ q, r }); }
        else if (fortressCells.has(ck)) { fill = "#5c4d3a"; stroke = "#8B7355"; }
        else if (redDeploy.has(ck)) { fill = "#2e1a1a"; stroke = "#6b2d2d"; }
        else if (blueDeploy.has(ck)) { fill = "#1a1a2e"; stroke = "#2d2d6b"; }
        // Island + Slide: the island ring, in gold, reads before anything else
        else if (config.promotionMode && config.islandMode && config.islandRing !== false &&
          Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) === config.killboxRadius + 1) {
          fill = ISLAND_FILL; stroke = ISLAND_STROKE;
        }
        // Promotion: shade each seat's home half, where its tokens grow
        else if (config.promotionMode && q > 0) { fill = "#3a2329"; stroke = "#6b3a40"; }
        else if (config.promotionMode && q < 0) { fill = "#1d2c5c"; stroke = "#3a5aa0"; }
        cellList.push({ q, r, fill, stroke });
      }

      // Fortress and deploy icons (separate lists for icon rendering)
      for (const h of hexRing(config.fortressRing)) {
        if (!killboxCells.has(hexKey(h.q, h.r))) ftList.push(h);
      }
      if (config.deployEnabled) {
        const dRing = hexRing(config.deployZone);
        const dHalf = Math.floor(dRing.length / 2);
        for (let i = 0; i < dRing.length; i++) {
          dzList.push({ ...dRing[i], player: i < dHalf ? 0 : 1 });
        }
      }
    }

    return { cells: cellList, killboxList: kbList, fortressList: ftList, deployZoneList: dzList };
  }, [config]);

  return (
    <svg
      viewBox={`${-WIDTH / 2} ${-HEIGHT / 2} ${WIDTH} ${HEIGHT}`}
      className="w-full max-w-[600px] cursor-pointer touch-none"
      onClick={handleClick}
    >
      {/* Board hexes */}
      {cells.map(({ q, r, fill, stroke }) => {
        const [cx, cy] = hexToPixel(q, r, HEX_SIZE);
        return (
          <polygon
            key={`cell-${q},${r}`}
            points={hexPoints(cx, cy, HEX_SIZE - 1)}
            fill={fill}
            stroke={stroke}
            strokeWidth={isIsland(q, r) ? "2" : "1.2"}
          />
        );
      })}

      {/* Island ring label, on its top hexes */}
      {islandOn && (() => {
        const [lx, ly] = hexToPixel(1, -islandDist, HEX_SIZE);
        const [px, py] = hexToPixel(0, 0, HEX_SIZE);
        return (
          <g pointerEvents="none">
            <text x={lx} y={ly + 1} textAnchor="middle" dominantBaseline="central" fontSize="8.5" fontWeight="bold" letterSpacing="1" fill="#ffe08a">
              ISLAND
            </text>
            <text x={px} y={py + 1} textAnchor="middle" dominantBaseline="central" fontSize="8" fontWeight="bold" letterSpacing="1" fill="#6b6b80">
              PIT
            </text>
          </g>
        );
      })()}

      {/* Pit Trail: Safe hexes never fall */}
      {safeCells.map((key) => {
        const { q, r } = parseKey(key);
        const [cx, cy] = hexToPixel(q, r, HEX_SIZE);
        return (
          <g key={`safe-${key}`} pointerEvents="none">
            <polygon points={hexPoints(cx, cy, HEX_SIZE - 1.5)} fill={SAFE_FILL} stroke={SAFE_STROKE} strokeWidth="2" />
            <text x={cx} y={cy - HEX_SIZE * 0.52} textAnchor="middle" dominantBaseline="central" fontSize="6.5" fontWeight="bold" letterSpacing="0.6" fill={SAFE_STROKE}>
              SAFE
            </text>
          </g>
        );
      })}

      {/* D2: each seat's invasion ring, outlined in the colour that promotes there */}
      {invasion && (() => {
        const R = config.boardRadius;
        const out: React.ReactNode[] = [];
        for (const h of hexRing(R)) {
          if (h.q === 0) continue;
          const seat = h.q < 0 ? 0 : 1; // q < 0 is Blue's half: Red invades it
          const [cx, cy] = hexToPixel(h.q, h.r, HEX_SIZE);
          out.push(
            <polygon key={`inv-${h.q},${h.r}`} points={hexPoints(cx, cy, HEX_SIZE - 3.5)} fill="none" stroke={INVADER[seat]} strokeWidth="2.4" strokeDasharray="5,2.5" pointerEvents="none" />
          );
        }
        const [lx, ly] = hexToPixel(-R, Math.ceil(R / 2), HEX_SIZE);
        const [rx, ry] = hexToPixel(R, -Math.ceil(R / 2), HEX_SIZE);
        out.push(
          <g key="inv-labels" pointerEvents="none" fontSize="8" fontWeight="bold" letterSpacing="0.8">
            <text x={lx - HEX_SIZE} y={ly - 5} textAnchor="end" fill={INVADER[0]}>RED</text>
            <text x={lx - HEX_SIZE} y={ly + 6} textAnchor="end" fill={INVADER[0]}>PROMOTES</text>
            <text x={rx + HEX_SIZE} y={ry - 5} textAnchor="start" fill={INVADER[1]}>BLUE</text>
            <text x={rx + HEX_SIZE} y={ry + 6} textAnchor="start" fill={INVADER[1]}>PROMOTES</text>
          </g>
        );
        return out;
      })()}

      {/* Dead hexes (Trail) — scorched and crossed out */}
      {deadCells.map((key) => {
        const { q, r } = parseKey(key);
        const [cx, cy] = hexToPixel(q, r, HEX_SIZE);
        return (
          <g key={`dead-${key}`}>
            <polygon
              points={hexPoints(cx, cy, HEX_SIZE - 1)}
              fill="#17101f"
              stroke="#6b5636"
              strokeWidth="1.2"
            />
            <text
              x={cx}
              y={cy + 1}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize="13"
              fill="#8a6d3b"
            >
              &#x2715;
            </text>
          </g>
        );
      })}

      {/* Killbox skulls */}
      {killboxList.map(({ q, r }) => {
        const [cx, cy] = hexToPixel(q, r, HEX_SIZE);
        return (
          <text
            key={`skull-${q},${r}`}
            x={cx}
            y={cy + 1}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize="14"
            fill="#444"
          >
            &#x2620;
          </text>
        );
      })}

      {/* Fortress icons */}
      {fortressList.map(({ q, r }) => {
        const [cx, cy] = hexToPixel(q, r, HEX_SIZE);
        return (
          <text
            key={`fort-${q},${r}`}
            x={cx}
            y={cy + 1}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize="10"
            fill="#9a8a6a"
          >
            &#x26E8;
          </text>
        );
      })}

      {/* Deploy zone icons */}
      {deployZoneList.map(({ q, r, player }) => {
        const [cx, cy] = hexToPixel(q, r, HEX_SIZE);
        return (
          <text
            key={`deploy-${q},${r}`}
            x={cx}
            y={cy + 1}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize="10"
            fill={player === 0 ? "#8b3d3d" : "#3d3d8b"}
            opacity="0.6"
          >
            +
          </text>
        );
      })}

      {/* Valid move indicators */}
      {validMoves.map((m, i) => {
        const [cx, cy] = hexToPixel(m.destQ, m.destR, HEX_SIZE);
        let color: string;
        if (m.type === "CHAIN_JUMP") {
          color = (m.enemyKills ?? 0) > 0 ? "#f0f" : "#4f4";
        } else if (m.type === "JUMP" && m.isCapture) {
          color = "#f44";
        } else if (m.type === "JUMP") {
          color = "#4f4";
        } else if (m.type === "PUSH") {
          color = "#f90";
        } else if (m.type === "DEPLOY") {
          color = "#0cf";
        } else if (m.type === "CHARGE") {
          color = "#f90";
        } else if (m.type === "LAND_CAPTURE") {
          color = "#f44";
        } else if (m.type === "SLIDE") {
          color = m.isCapture ? "#f44" : SLIDE_COLOR;
        } else {
          color = "#4f4";
        }

        const pushSuffix = m.followUpPush ? "+push" : "";
        const labels: Record<string, string> = {
          MOVE: "move",
          PUSH: m.chainPushIds && m.chainPushIds.length > 1 ? `push(${m.chainPushIds.length})` : "push",
          JUMP: (m.isCapture ? "capture!" : "jump") + pushSuffix,
          CHAIN_JUMP:
            ((m.enemyKills ?? 0) > 0
              ? `chain(${m.enemyKills}kill)`
              : "chain") + pushSuffix,
          DEPLOY: "deploy",
          CHARGE: m.isCapture ? "charge kill!" : "charge",
          LAND_CAPTURE: "capture!",
          PASS: "pass",
          SLIDE: m.isCapture ? "slide kill!" : "slide",
        };

        return (
          <g key={`move-${i}`}>
            <circle
              cx={cx}
              cy={cy}
              r={m.type === "MOVE" ? HEX_SIZE - 8 : HEX_SIZE - 6}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              opacity="0.8"
            />
            <text
              x={cx}
              y={cy + 14}
              textAnchor="middle"
              fontSize="8"
              fill={color}
              opacity="0.9"
            >
              {labels[m.type] || m.type}
            </text>

            {/* Slide path: a straight dashed line from the piece */}
            {m.type === "SLIDE" && pieces[m.pieceId] && (() => {
              const piece = pieces[m.pieceId];
              const [fx, fy] = hexToPixel(piece.q, piece.r, HEX_SIZE);
              return (
                <line x1={fx} y1={fy} x2={cx} y2={cy} stroke={color} strokeWidth="2" strokeDasharray="5,4" opacity="0.55" />
              );
            })()}

            {/* Chain jump path */}
            {m.type === "CHAIN_JUMP" &&
              m.chainHops &&
              (() => {
                const piece = pieces[m.pieceId];
                if (!piece) return null;
                const lines: React.ReactNode[] = [];
                let pq = piece.q,
                  pr = piece.r;
                for (let j = 0; j < m.chainHops.length; j++) {
                  const hop = m.chainHops[j];
                  const [fx, fy] = hexToPixel(pq, pr, HEX_SIZE);
                  const [tx, ty] = hexToPixel(hop.q, hop.r, HEX_SIZE);
                  lines.push(
                    <line
                      key={`chain-${i}-${j}`}
                      x1={fx}
                      y1={fy}
                      x2={tx}
                      y2={ty}
                      stroke="#f0f"
                      strokeWidth="1.5"
                      strokeDasharray="4,3"
                      opacity="0.4"
                    />
                  );
                  pq = hop.q;
                  pr = hop.r;
                }
                return lines;
              })()}
          </g>
        );
      })}

      {/* Enemies a slide stops at: slides don't capture */}
      {slideBlocks.map(({ q, r }) => {
        const [cx, cy] = hexToPixel(q, r, HEX_SIZE);
        return (
          <g key={`block-${q},${r}`} pointerEvents="none">
            <circle cx={cx} cy={cy} r={HEX_SIZE - 6} fill="none" stroke={SLIDE_COLOR} strokeWidth="1.5" strokeDasharray="3,3" opacity="0.8" />
            <text x={cx} y={cy + 19} textAnchor="middle" fontSize="7" fontWeight="bold" fill={SLIDE_COLOR}>
              no slide capture
            </text>
          </g>
        );
      })}

      {/* Selected piece ring */}
      {selectedPieceId !== null && pieces[selectedPieceId] && (() => {
        const p = pieces[selectedPieceId];
        const [cx, cy] = hexToPixel(p.q, p.r, HEX_SIZE);
        return (
          <circle
            cx={cx}
            cy={cy}
            r={HEX_SIZE - 3}
            fill="none"
            stroke="#ff0"
            strokeWidth="3"
            opacity="0.8"
          />
        );
      })()}

      {/* Pieces */}
      {Object.values(pieces).map((p) => {
        const pq = animOverride && animOverride.pieceId === p.id ? animOverride.q : p.q;
        const pr = animOverride && animOverride.pieceId === p.id ? animOverride.r : p.r;
        const [cx, cy] = hexToPixel(pq, pr, HEX_SIZE);
        const out = eliminated.includes(p.player);
        // An eliminated seat's pieces turn grey, keeping a thin ring of their colour
        const color = out ? ELIMINATED_PIECE : SEAT_COLORS[p.player].piece;
        return (
          <g
            key={`piece-${p.id}`}
            transform={`translate(${cx}, ${cy})`}
            style={{ transition: "transform 0.25s ease-in-out" }}
          >
            <circle cx={1} cy={2} r={pieceR(p) + 1} fill="rgba(0,0,0,0.4)" />
            <circle
              cx={0}
              cy={0}
              r={pieceR(p)}
              fill={color}
              stroke={out ? SEAT_COLORS[p.player].piece : "#111"}
              strokeWidth={out ? "2" : "1.5"}
            />
            {/* Pit Trail: the number is how far the piece moves */}
            {pitTrail && (
              <text x={0} y={1} textAnchor="middle" dominantBaseline="central" fontSize={HEX_SIZE * 0.44} fontWeight="bold" fill="#fff" stroke="rgba(0,0,0,0.6)" strokeWidth="0.5">
                {p.steps ?? config.trailMoveRange}
              </text>
            )}
            {trapped.includes(p.id) && (
              <g pointerEvents="none">
                <circle r={pieceR(p) + 4} fill="none" stroke={TRAPPED} strokeWidth="2" strokeDasharray="3,2.5" />
                <text x={0} y={pieceR(p) + 11} textAnchor="middle" fontSize="7" fontWeight="bold" fill={TRAPPED} stroke="#111" strokeWidth="2" paintOrder="stroke">
                  TRAPPED
                </text>
              </g>
            )}
            {p.kind && p.kind !== "soldier" && (
              <text
                x={0}
                y={1}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="10"
                fontWeight="bold"
                fill="#fff"
                stroke="rgba(0,0,0,0.6)"
                strokeWidth="0.4"
              >
                {p.kind === "scout" ? "S" : "H"}
              </text>
            )}
            {/* Promotion mode: rank letter (P/S/C), a ring filling toward
                the next rank (gold while on its home half and growing,
                grey while away), and power/next underneath. */}
            {/* Island + Slide: rank letter, with a silver ring for a
                Soldier and a double gold ring for a Champion. */}
            {(islandOn || invasion) && (() => {
              const rank = p.promotionRank ?? 0;
              return (
                <>
                  {rank >= 1 && <circle r={13.5} fill="none" stroke={rank === 2 ? "#ffd75e" : "#d5dceb"} strokeWidth="2.5" />}
                  {rank === 2 && <circle r={17} fill="none" stroke="#ffd75e" strokeWidth="1.2" opacity="0.8" />}
                  <text
                    x={0}
                    y={1}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={rank === 0 ? "8" : "11"}
                    fontWeight="bold"
                    fill="#fff"
                    stroke="rgba(0,0,0,0.6)"
                    strokeWidth="0.4"
                    opacity={rank === 0 ? 0.75 : 1}
                  >
                    {RANK_LETTERS[rank]}
                  </text>
                </>
              );
            })()}
            {flash.some((f) => f.pieceId === p.id) && (() => {
              const text = flash.find((f) => f.pieceId === p.id)!.text;
              const w = text.length * 5.2 + 12;
              return (
                <g transform="translate(0,-27)" pointerEvents="none">
                  <rect x={-w / 2} y={-8} width={w} height={16} rx={8} fill="#1a1a2e" stroke="#ffd75e" strokeWidth="1.2" />
                  <text x={0} y={0.5} textAnchor="middle" dominantBaseline="central" fontSize="9" fontWeight="bold" fill="#ffe08a">
                    {text}
                  </text>
                  <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.1;0.8;1" dur="2.4s" fill="freeze" />
                </g>
              );
            })()}
            {config.promotionMode && !islandOn && !invasion && (() => {
              const pr = promoProgress(p, config);
              const ringR = 13.5;
              const circ = 2 * Math.PI * ringR;
              const ringColor = pr.rank === 2 ? "#ffd75e" : pr.home ? "#ffd75e" : "#7a7f8c";
              return (
                <>
                  <circle r={ringR} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2.5" />
                  {pr.fraction > 0 && (
                    <circle
                      r={ringR}
                      fill="none"
                      stroke={ringColor}
                      strokeWidth="2.5"
                      strokeDasharray={`${pr.fraction * circ} ${circ}`}
                      transform="rotate(-90)"
                      strokeLinecap="round"
                    />
                  )}
                  <text
                    x={0}
                    y={1}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={pr.rank === 0 ? "8" : "11"}
                    fontWeight="bold"
                    fill="#fff"
                    stroke="rgba(0,0,0,0.6)"
                    strokeWidth="0.4"
                    opacity={pr.rank === 0 ? 0.75 : 1}
                  >
                    {RANK_LETTERS[pr.rank]}
                  </text>
                  <text
                    x={0}
                    y={ringR + 7}
                    textAnchor="middle"
                    fontSize="7"
                    fontWeight="bold"
                    fill={pr.home || pr.rank === 2 ? "#ffe9a8" : "#9aa0ad"}
                  >
                    {pr.next === null ? `${pr.power}` : `${pr.power}/${pr.next}`}
                  </text>
                </>
              );
            })()}
          </g>
        );
      })}
    </svg>
  );
}
