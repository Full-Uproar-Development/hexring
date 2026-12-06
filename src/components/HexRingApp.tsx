"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import GamePage from "./GamePage";
import CoronaGame from "./CoronaGame";
import SetupsPanel from "./SetupsPanel";
import VariantSettingsPanel from "./VariantSettingsPanel";
import {
  DEFAULT_CONFIGS,
  FAMILIES,
  VARIANTS,
  familyInfo,
  isPlayable,
  loadAppState,
  loadSetups,
  sameSetup,
  saveAppState,
  saveSetups,
  tagConfig,
  variantInfo,
} from "@/lib/variants";
import type {
  AppState,
  MovementVariant,
  SavedSetup,
  SetupConfig,
  ShownId,
  StatusTone,
  VariantId,
  VariantInfo,
} from "@/lib/variants";
import { changedSettings, settingsOf } from "@/lib/variantSettings";
import type { GameConfig } from "@/lib/engine";
import type { CoronaConfig } from "@/lib/corona";

// Saved setups and the last setup per variant live in localStorage, so
// the app renders only in the browser (the server sends a placeholder).
const noSubscribe = () => () => {};
export default function HexRingApp() {
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (!inBrowser) {
    return <div className="min-h-screen bg-[#1a1a2e]" />;
  }
  return <App />;
}

const TONE: Record<StatusTone, string> = {
  lead: "bg-emerald-500/15 text-emerald-300 border-emerald-500/60",
  control: "bg-sky-500/15 text-sky-300 border-sky-500/60",
  compare: "bg-gray-500/15 text-gray-300 border-gray-500/60",
  candidate: "bg-violet-500/15 text-violet-300 border-violet-500/60",
  base: "bg-gray-500/15 text-gray-300 border-gray-500/60",
  pending: "bg-orange-500/10 text-orange-300 border-orange-500/60",
  classic: "bg-gray-500/10 text-gray-400 border-gray-600",
};

function StatusBadge({ v, small }: { v: VariantInfo; small?: boolean }) {
  return (
    <span
      className={`inline-block border rounded font-bold uppercase tracking-wider align-middle ${TONE[v.status.tone]} ${
        small ? "text-[9px] px-1 py-px" : "text-[10px] px-1.5 py-0.5"
      }`}
    >
      {v.status.label}
    </span>
  );
}

const label = (v: VariantInfo) => (v.number ? `${v.number} · ${v.name}` : v.name);

function App() {
  const [app, setApp] = useState<AppState>(loadAppState);
  const [setups, setSetups] = useState<SavedSetup[]>(loadSetups);
  const [showSetups, setShowSetups] = useState(false);
  // Bumped whenever a variant or setup is applied, so the game restarts.
  const [gen, setGen] = useState(0);

  useEffect(() => saveAppState(app), [app]);
  useEffect(() => saveSetups(setups), [setups]);

  const active = app.active;
  const info = variantInfo(active);
  const family = familyInfo(info.family);
  const playable = isPlayable(active) ? active : null;
  const config = playable ? app.configs[playable] : null;
  const defaults = playable ? DEFAULT_CONFIGS[playable] : null;
  const currentName = playable ? app.names[playable] : undefined;
  const isDefault = !!config && !!defaults && sameSetup(config, defaults);
  const changes = playable && config && defaults ? changedSettings(playable, config, defaults) : [];

  useEffect(() => {
    document.title = `Hex Ring · ${info.name}`;
  }, [info.name]);

  const apply = useCallback((variant: VariantId, next: SetupConfig, name?: string) => {
    const tagged = variant === "corona" ? next : tagConfig(variant as MovementVariant, next as GameConfig);
    setApp((a) => ({
      active: variant,
      configs: { ...a.configs, [variant]: tagged },
      names: { ...a.names, [variant]: name },
    }));
    setGen((g) => g + 1);
  }, []);

  // Switching always starts a fresh game of the new variant with its own
  // setup: nothing (pieces, settings, a half-played game) carries over.
  const switchTo = (variant: ShownId) => {
    if (variant === active) return;
    setApp((a) => ({ ...a, active: variant }));
    setGen((g) => g + 1);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="min-h-screen bg-[#1a1a2e] text-gray-200 flex flex-col items-center px-3 sm:px-4 py-4 gap-3">
      <header className="w-full max-w-[960px] flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-[4px] text-[#e8dcc8]">HEXRING</h1>
          <button
            onClick={() => setShowSetups(true)}
            disabled={!playable}
            className="flex items-center gap-2 py-1.5 pl-3 pr-2 text-sm cursor-pointer border-2 border-[#555] rounded-md bg-[#16213e] text-gray-300 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all disabled:opacity-40 disabled:cursor-default"
          >
            <span className="text-gray-500">Setup:</span>
            <span className="font-bold text-gray-200 max-w-[140px] truncate">
              {!playable ? "—" : (currentName ?? (isDefault ? "Default" : "Custom"))}
            </span>
            <span className="text-xs border border-[#555] rounded px-1.5 py-0.5 text-gray-400">Save / load</span>
          </button>
        </div>

        {/* Variant picker. Phone: one dropdown. Wider: every variant, grouped by family. */}
        <label className="sm:hidden flex flex-col gap-1">
          <span className="text-xs text-gray-500 uppercase tracking-wider">Variant</span>
          <select
            value={active}
            onChange={(e) => switchTo(e.target.value as ShownId)}
            className="w-full bg-[#16213e] text-gray-100 border-2 rounded-md px-3 py-2.5 text-base font-bold"
            style={{ borderColor: family.accent }}
          >
            {FAMILIES.map((f) => (
              <optgroup key={f.id} label={f.name}>
                {VARIANTS.filter((v) => v.family === f.id).map((v) => (
                  <option key={v.id} value={v.id}>
                    {label(v)} — {v.status.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <nav aria-label="Game variants" className="hidden sm:flex flex-col gap-1.5">
          {FAMILIES.map((f) => (
            <div key={f.id} className="flex items-center gap-1.5 flex-wrap">
              <span className="w-[86px] shrink-0 text-[11px] uppercase tracking-wider font-bold" style={{ color: f.accent }}>
                {f.name}
              </span>
              {VARIANTS.filter((v) => v.family === f.id).map((v) => {
                const on = v.id === active;
                return (
                  <button
                    key={v.id}
                    onClick={() => switchTo(v.id)}
                    aria-pressed={on}
                    className={`px-2.5 py-1 text-[13px] rounded-md border-2 cursor-pointer transition-all flex items-center gap-1.5 ${
                      on
                        ? "bg-[#2d3a5c] text-white font-bold"
                        : `border-[#2f3448] bg-[#16213e] hover:text-gray-100 hover:border-gray-500 ${v.kind === "pending" ? "text-gray-500" : "text-gray-300"}`
                    }`}
                    style={on ? { borderColor: f.accent } : undefined}
                  >
                    {label(v)}
                    {(v.status.tone === "lead" || v.status.tone === "pending") && <StatusBadge v={v} small />}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* What you're playing */}
        <section
          className="rounded-xl border-2 bg-[#141b33] p-3 sm:p-4 flex flex-col gap-2"
          style={{ borderColor: family.accent }}
          aria-label="Current variant"
        >
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] uppercase tracking-wider font-bold" style={{ color: family.accent }}>
              {family.name}
              {info.number ? ` · #${info.number}` : ""}
            </span>
            <StatusBadge v={info} />
            {playable && (
              <span
                className={`text-[10px] uppercase tracking-wider border rounded px-1.5 py-0.5 ${
                  isDefault ? "text-gray-500 border-[#3a3f55]" : "text-amber-300 border-amber-600/70"
                }`}
                title={changes.join(" · ")}
              >
                {isDefault ? "Default settings" : `Custom settings${changes.length ? ` (${changes.length} changed)` : ""}`}
              </span>
            )}
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-[#f3ead9] leading-tight">{info.name}</h2>
          <p className="text-[15px] text-gray-200 leading-snug">{info.pitch}</p>
          {info.playtest && (
            <div className="text-xs text-amber-200 border-l-2 border-amber-500 pl-2 leading-relaxed">
              <b className="text-amber-300">Playtest question:</b> {info.playtest}
            </div>
          )}
          <details className="text-sm" open={info.kind === "pending" || undefined}>
            <summary className="cursor-pointer select-none font-bold text-gray-300 hover:text-white">How to play</summary>
            <ol className="mt-2 flex flex-col gap-1.5 list-decimal pl-5 text-gray-300 leading-relaxed">
              {info.rules(config).map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ol>
          </details>
          {(info.sims.length > 0 || info.statusNote) && (
            <div className="text-[11px] text-gray-500 leading-relaxed flex flex-col gap-0.5">
              {info.sims.length > 0 && (
                <div>
                  <span className="uppercase tracking-wider text-gray-600">Sims: </span>
                  {info.sims.join(" ")}
                </div>
              )}
              {info.statusNote && (
                <div>
                  <span className="uppercase tracking-wider text-gray-600">Status: </span>
                  {info.statusNote}
                </div>
              )}
            </div>
          )}
        </section>
      </header>

      {!playable || !config || !defaults ? (
        <PendingVariant v={info} />
      ) : (
        <>
          {playable === "corona" ? (
            <CoronaGame key={`corona-${gen}`} config={config as CoronaConfig} />
          ) : (
            <GamePage
              key={`${active}-${gen}`}
              config={config as GameConfig}
              defaultConfig={defaults as GameConfig}
              managed={!!settingsOf(playable)}
              onConfigChange={(c: GameConfig) => apply(playable, c)}
            />
          )}
          <VariantSettingsPanel
            variant={playable}
            config={config}
            defaults={defaults}
            accent={family.accent}
            onChange={(c) => apply(playable, c)}
          />
        </>
      )}

      {showSetups && playable && config && (
        <SetupsPanel
          active={playable}
          config={config}
          currentName={currentName}
          setups={setups}
          onClose={() => setShowSetups(false)}
          onSave={(name) => {
            setSetups((list) => {
              const existing = list.find((s) => s.variant === playable && s.name === name);
              const entry: SavedSetup = {
                id: existing?.id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
                name,
                variant: playable,
                config,
                savedAt: Date.now(),
              };
              return existing ? list.map((s) => (s.id === existing.id ? entry : s)) : [entry, ...list];
            });
            setApp((a) => ({ ...a, names: { ...a.names, [playable]: name } }));
          }}
          onLoad={(s) => {
            apply(s.variant, s.config, s.name);
            setShowSetups(false);
          }}
          onDelete={(id) => setSetups((list) => list.filter((s) => s.id !== id))}
          onResetDefault={() => apply(playable, DEFAULT_CONFIGS[playable])}
        />
      )}
    </div>
  );
}

function PendingVariant({ v }: { v: VariantInfo }) {
  return (
    <div className="w-full max-w-[960px] rounded-xl border-2 border-dashed border-orange-500/60 bg-[#16213e] p-5 flex flex-col gap-2 text-sm text-gray-300">
      <div className="text-base font-bold text-orange-300">Not playable yet: the rules haven&apos;t arrived</div>
      <p>
        {v.name}&apos;s movement and scoring rules are in Buster&apos;s <code className="text-orange-200">story_sweep_v2_design_note.md</code>,
        which this build doesn&apos;t have. The brief says not to guess them, so the board isn&apos;t built. Send the note and this
        variant becomes one more entry in the list, with its own settings.
      </p>
      <p className="text-gray-500 text-xs">
        Planned settings from the brief:{" "}
        {v.id === "ember"
          ? "board side, ember crawl on/off, ember speed."
          : "lantern start position (centre / toward P0 / toward P1), light radius."}
      </p>
    </div>
  );
}
