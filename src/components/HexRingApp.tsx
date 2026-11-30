"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import GamePage from "./GamePage";
import CoronaGame from "./CoronaGame";
import SetupsPanel from "./SetupsPanel";
import {
  DEFAULT_CONFIGS,
  VARIANTS,
  loadAppState,
  loadSetups,
  saveAppState,
  saveSetups,
  variantInfo,
} from "@/lib/variants";
import type { AppState, MovementVariant, SavedSetup, SetupConfig, VariantId } from "@/lib/variants";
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

function App() {
  const [app, setApp] = useState<AppState>(loadAppState);
  const [setups, setSetups] = useState<SavedSetup[]>(loadSetups);
  const [showSetups, setShowSetups] = useState(false);
  // Bumped whenever a setup is applied, so the game restarts with it.
  const [gen, setGen] = useState(0);

  useEffect(() => saveAppState(app), [app]);
  useEffect(() => saveSetups(setups), [setups]);

  const active = app.active;
  const info = variantInfo(active);
  const currentName = app.names[active];

  const apply = useCallback((variant: VariantId, config: SetupConfig, name?: string) => {
    setApp((a) => ({
      active: variant,
      configs: { ...a.configs, [variant]: config },
      names: { ...a.names, [variant]: name },
    }));
    setGen((g) => g + 1);
  }, []);

  const switchTo = (variant: VariantId) => {
    if (variant === active) return;
    setApp((a) => ({ ...a, active: variant }));
    setGen((g) => g + 1);
  };

  return (
    <div className="min-h-screen bg-[#1a1a2e] text-gray-200 flex flex-col items-center px-4 py-4 gap-3">
      <header className="w-full max-w-[960px] flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-3xl font-bold tracking-[4px] text-[#e8dcc8]">HEXRING</h1>
          <button
            onClick={() => setShowSetups(true)}
            className="flex items-center gap-2 py-1.5 pl-3 pr-2 text-sm cursor-pointer border-2 border-[#555] rounded-md bg-[#16213e] text-gray-300 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all"
          >
            <span className="text-gray-500">Setup:</span>
            <span className="font-bold text-gray-200 max-w-[160px] truncate">
              {currentName ?? (JSON.stringify(app.configs[active]) === JSON.stringify(DEFAULT_CONFIGS[active]) ? "Default" : "Custom")}
            </span>
            <span className="text-xs border border-[#555] rounded px-1.5 py-0.5 text-gray-400">
              Save / load
            </span>
          </button>
        </div>
        <nav aria-label="Game variants" className="flex gap-1.5 flex-wrap">
          {VARIANTS.map((v) => {
            const on = v.id === active;
            return (
              <button
                key={v.id}
                onClick={() => switchTo(v.id)}
                aria-pressed={on}
                className={`px-4 py-2 text-sm font-bold tracking-wide rounded-md border-2 cursor-pointer transition-all ${
                  on
                    ? "border-[#e8dcc8] bg-[#2d3a5c] text-[#f3ead9]"
                    : "border-[#3a3f55] bg-[#16213e] text-gray-400 hover:text-gray-200 hover:border-gray-500"
                }`}
              >
                {v.name}
                {v.isNew && (
                  <span className="ml-2 text-[10px] font-bold tracking-wider text-amber-300 border border-amber-500/60 rounded px-1 py-px align-middle">
                    NEW
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <p className="text-sm text-gray-500">{info.tagline}</p>
      </header>

      {active === "corona" ? (
        <CoronaGame
          key={`corona-${gen}`}
          config={app.configs.corona}
          onConfigChange={(c: CoronaConfig) => apply("corona", c)}
        />
      ) : (
        <GamePage
          key={`${active}-${gen}`}
          config={app.configs[active as MovementVariant]}
          defaultConfig={DEFAULT_CONFIGS[active as MovementVariant]}
          onConfigChange={(c: GameConfig) => apply(active, c)}
        />
      )}

      {showSetups && (
        <SetupsPanel
          active={active}
          config={app.configs[active]}
          currentName={currentName}
          setups={setups}
          onClose={() => setShowSetups(false)}
          onSave={(name) => {
            const config = app.configs[active];
            setSetups((list) => {
              const existing = list.find((s) => s.variant === active && s.name === name);
              const entry: SavedSetup = {
                id: existing?.id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
                name,
                variant: active,
                config,
                savedAt: Date.now(),
              };
              return existing ? list.map((s) => (s.id === existing.id ? entry : s)) : [entry, ...list];
            });
            setApp((a) => ({ ...a, names: { ...a.names, [active]: name } }));
          }}
          onLoad={(s) => {
            apply(s.variant, s.config, s.name);
            setShowSetups(false);
          }}
          onDelete={(id) => setSetups((list) => list.filter((s) => s.id !== id))}
          onResetDefault={() => apply(active, DEFAULT_CONFIGS[active])}
        />
      )}
    </div>
  );
}
