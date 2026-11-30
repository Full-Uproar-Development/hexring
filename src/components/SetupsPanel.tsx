"use client";

import { useEffect, useRef, useState } from "react";
import type { GameConfig } from "@/lib/engine";
import type { CoronaConfig } from "@/lib/corona";
import {
  DEFAULT_CONFIGS,
  VARIANTS,
  parseSetupCode,
  sameSetup,
  setupCode,
  variantInfo,
} from "@/lib/variants";
import type { SavedSetup, SetupConfig, VariantId } from "@/lib/variants";

/** One-line summary of a setup's main numbers. */
export function describeSetup(variant: VariantId, config: SetupConfig): string {
  if (variant === "corona") {
    const c = config as CoronaConfig;
    const pit = c.pit === "none" ? "no pit" : c.pit === "small" ? "1-cell pit" : "7-cell pit";
    return `radius ${c.radius} · ${pit} · ties ${c.ties === "second" ? "to 2nd player" : "drawn"}`;
  }
  const c = config as GameConfig;
  if (variant === "island")
    return `side ${c.boardRadius + 1} · ${c.piecesPerPlayer} pieces · island ${c.islandRing !== false ? "on" : "off"} · slide ${c.slideEnabled !== false ? "on" : "off"}${c.slideKill ? " · slide-kill ON" : ""}`;
  if (variant === "promotion")
    return `side ${c.boardRadius + 1} · ${c.piecesPerPlayer} pieces · Soldier ${c.promotionSoldierAt ?? 4} / Champion ${c.promotionChampionAt ?? 8}`;
  if (variant === "trail") {
    const players = c.playerCount ?? 2;
    return `radius ${c.boardRadius} · ${players} players · move ${c.trailMoveRange ?? 2}${c.trailPieces && c.trailPieces !== "uniform" ? ` · ${c.trailPieces}` : ""}`;
  }
  const win =
    c.winCondition === "first_to_kills" ? `first to ${c.killTarget} kills` : c.winCondition.replace(/_/g, " ");
  return `radius ${c.boardRadius} · ${c.piecesPerPlayer} pieces · ${win}${c.customTiles ? " · custom board" : ""}`;
}

const btn =
  "px-3 py-1.5 text-sm cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-200 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all disabled:opacity-40 disabled:cursor-default disabled:hover:bg-[#1a1a2e] disabled:hover:border-[#555]";
const primary =
  "px-3 py-1.5 text-sm cursor-pointer border-2 border-emerald-700 rounded-md bg-[#1a1a2e] text-emerald-400 hover:bg-emerald-900/30 hover:border-emerald-500 transition-all disabled:opacity-40 disabled:cursor-default";

interface SetupsPanelProps {
  active: VariantId;
  config: SetupConfig;
  currentName?: string;
  setups: SavedSetup[];
  onSave: (name: string) => void;
  onLoad: (setup: { name: string; variant: VariantId; config: SetupConfig }) => void;
  onDelete: (id: string) => void;
  onResetDefault: () => void;
  onClose: () => void;
}

export default function SetupsPanel({
  active,
  config,
  currentName,
  setups,
  onSave,
  onLoad,
  onDelete,
  onResetDefault,
  onClose,
}: SetupsPanelProps) {
  const [name, setName] = useState(currentName ?? "");
  const [filter, setFilter] = useState<"variant" | "all">("variant");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [copied, setCopied] = useState<"" | "copied" | "manual">("");
  const nameRef = useRef<HTMLInputElement>(null);
  const exportRef = useRef<HTMLTextAreaElement>(null);
  const variant = variantInfo(active);
  const isDefault = sameSetup(config, DEFAULT_CONFIGS[active]);
  const trimmed = name.trim();
  const match = setups.find((s) => s.variant === active && s.name === trimmed);
  const upToDate = !!match && sameSetup(match.config, config);
  const replacing = !!match && !upToDate;
  const shown = filter === "all" ? setups : setups.filter((s) => s.variant === active);
  const exportText = setupCode(currentName ?? `${variant.name} setup`, active, config);

  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportText);
      setCopied("copied");
    } catch {
      setCopied("manual");
      setTimeout(() => exportRef.current?.select(), 0);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center overflow-y-auto p-4 sm:pt-16"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="setups-title"
        className="w-full max-w-[560px] bg-[#16213e] border-2 border-[#444] rounded-xl p-5 flex flex-col gap-5 text-gray-200"
      >
        <div className="flex items-center justify-between">
          <h2 id="setups-title" className="text-lg font-bold tracking-wide text-[#e8dcc8]">
            Setups
          </h2>
          <button onClick={onClose} className={btn} aria-label="Close setups">
            Close
          </button>
        </div>

        {/* Current */}
        <section className="flex flex-col gap-2">
          <div className="text-xs text-gray-500 uppercase tracking-wider">Current setup</div>
          <div className="text-sm">
            <span className="font-bold">{variant.name}</span>
            <span className="text-gray-400">
              {" "}
              — {currentName ? currentName : isDefault ? "Default" : "Unsaved changes"}
            </span>
          </div>
          <div className="text-xs text-gray-500">{describeSetup(active, config)}</div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (trimmed) onSave(trimmed);
            }}
          >
            <input
              id="setup-name"
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`Name this ${variant.name} setup`}
              maxLength={40}
              className="flex-1 min-w-0 bg-[#1a1a2e] text-gray-200 border-2 border-[#555] rounded-md px-2 py-1.5 text-sm focus:outline-none focus:border-gray-300"
            />
            <button type="submit" className={primary} disabled={!trimmed || upToDate}>
              {upToDate ? "Saved" : replacing ? "Replace" : "Save"}
            </button>
          </form>
          {replacing && (
            <div className="text-xs text-amber-400">
              A {variant.name} setup called “{trimmed}” exists. Saving replaces it.
            </div>
          )}
          <div>
            <button className={btn} onClick={onResetDefault} disabled={isDefault}>
              Reset {variant.name} to default
            </button>
          </div>
        </section>

        {/* Saved */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-xs text-gray-500 uppercase tracking-wider">Saved setups</div>
            <div className="flex border-2 border-[#444] rounded-md overflow-hidden text-xs" role="group" aria-label="Show">
              {(["variant", "all"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  aria-pressed={filter === f}
                  className={`px-2.5 py-1 cursor-pointer ${filter === f ? "bg-[#2d3a5c] text-gray-100" : "text-gray-400 hover:text-gray-200"}`}
                >
                  {f === "variant"
                    ? `${variant.name} (${setups.filter((s) => s.variant === active).length})`
                    : `All (${setups.length})`}
                </button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="text-sm text-gray-500 border-2 border-dashed border-[#333] rounded-md p-3">
              No saved {filter === "all" ? "" : `${variant.name} `}setups yet. Name the current setup above and save it.
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {shown.map((s) => (
                <li
                  key={s.id}
                  className={`flex items-center gap-3 border-2 rounded-md px-3 py-2 ${s.variant === active && s.name === currentName ? "border-emerald-800" : "border-[#333]"}`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold truncate">
                      {s.name}
                      {s.variant !== active && (
                        <span className="ml-2 text-[10px] uppercase tracking-wider text-gray-400 border border-[#555] rounded px-1 py-px align-middle">
                          {variantInfo(s.variant).name}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-gray-500 truncate">{describeSetup(s.variant, s.config)}</div>
                  </div>
                  {confirmDelete === s.id ? (
                    <div className="flex gap-1.5 items-center">
                      <span className="text-xs text-gray-400">Delete?</span>
                      <button
                        className="px-2 py-1 text-xs cursor-pointer border-2 border-red-800 rounded-md text-red-400 hover:bg-red-900/30"
                        onClick={() => {
                          onDelete(s.id);
                          setConfirmDelete(null);
                        }}
                      >
                        Delete
                      </button>
                      <button className="px-2 py-1 text-xs cursor-pointer border-2 border-[#555] rounded-md text-gray-300" onClick={() => setConfirmDelete(null)}>
                        Keep
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-1.5">
                      <button className={primary} onClick={() => onLoad(s)}>
                        Load
                      </button>
                      <button className={btn} onClick={() => setConfirmDelete(s.id)} aria-label={`Delete ${s.name}`}>
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Share */}
        <section className="flex flex-col gap-2">
          <div className="text-xs text-gray-500 uppercase tracking-wider">Share a setup</div>
          <div className="text-xs text-gray-500">
            A setup code is a line of text. Send it to someone; they paste it below to play the same setup.
          </div>
          <div className="flex gap-2 items-center flex-wrap">
            <button className={btn} onClick={copy}>
              Copy code for the current setup
            </button>
            {copied === "copied" && <span className="text-xs text-emerald-400">Copied.</span>}
          </div>
          {copied === "manual" && (
            <>
              <div className="text-xs text-amber-400">Your browser blocked copying. The code is selected below: copy it yourself.</div>
              <textarea
                ref={exportRef}
                readOnly
                value={exportText}
                rows={3}
                className="w-full bg-[#1a1a2e] text-gray-300 border-2 border-[#555] rounded-md p-2 text-xs font-mono"
              />
            </>
          )}
          <label htmlFor="setup-code" className="text-sm text-gray-300 mt-1">
            Paste a setup code
          </label>
          <textarea
            id="setup-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setCodeError("");
            }}
            rows={3}
            placeholder='{"hexringSetup":1,…}'
            className="w-full bg-[#1a1a2e] text-gray-300 border-2 border-[#555] rounded-md p-2 text-xs font-mono focus:outline-none focus:border-gray-300"
          />
          {codeError && <div className="text-xs text-red-400">{codeError}</div>}
          <div>
            <button
              className={primary}
              disabled={!code.trim()}
              onClick={() => {
                const parsed = parseSetupCode(code);
                if ("error" in parsed) setCodeError(parsed.error);
                else onLoad(parsed);
              }}
            >
              Load code
            </button>
          </div>
        </section>

        <div className="text-[11px] text-gray-600">
          Setups are kept in this browser. {VARIANTS.length} variants: {VARIANTS.map((v) => v.name).join(", ")}.
        </div>
      </div>
    </div>
  );
}
