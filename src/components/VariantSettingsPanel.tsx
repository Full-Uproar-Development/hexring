"use client";

import { useState } from "react";
import { changedSettings, settingsOf } from "@/lib/variantSettings";
import type { SettingDef } from "@/lib/variantSettings";
import { sameSetup, variantInfo } from "@/lib/variants";
import type { SetupConfig, VariantId } from "@/lib/variants";

interface Props {
  variant: VariantId;
  config: SetupConfig;
  defaults: SetupConfig;
  accent: string;
  /** Apply a new setup: the app starts a fresh game with it. */
  onChange: (config: SetupConfig) => void;
}

/**
 * The selected variant's settings, and only those, as rows of buttons.
 * Every change starts a new game with the new setting applied.
 */
export default function VariantSettingsPanel({ variant, config, defaults, accent, onChange }: Props) {
  const settings = settingsOf(variant);
  const [error, setError] = useState("");
  if (!settings) return null;
  const changed = changedSettings(variant, config, defaults);
  const isDefault = sameSetup(config, defaults);

  const pick = (def: SettingDef, value: SettingDef["options"][number]["value"]) => {
    if (def.get(config) === value) return;
    try {
      setError("");
      onChange(def.set(config, value));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const row = (def: SettingDef) => {
    const current = def.get(config);
    const reasons = def.options.map((o) => (o.value === current ? null : (def.blocked?.(config, o.value) ?? null)));
    const warn = def.warn?.(config);
    const blockedNote = def.options
      .map((o, i) => (reasons[i] ? `${o.label}: ${reasons[i]}` : null))
      .filter(Boolean);
    return (
      <div key={def.id} className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <span className="text-sm text-gray-200">{def.label}</span>
          {def.help && <span className="text-[11px] text-gray-500">{def.help}</span>}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={def.label}>
          {def.options.map((o, i) => {
            const on = o.value === current;
            const blocked = !!reasons[i];
            return (
              <button
                key={String(o.value)}
                onClick={() => pick(def, o.value)}
                disabled={blocked}
                aria-pressed={on}
                title={reasons[i] ?? undefined}
                className={`px-3 py-1.5 text-sm rounded-md border-2 transition-all ${
                  on
                    ? "text-[#10131f] font-bold cursor-default"
                    : blocked
                      ? "border-[#2c3042] text-gray-600 cursor-not-allowed line-through decoration-gray-700"
                      : "border-[#3a3f55] text-gray-300 bg-[#1a1a2e] hover:border-gray-400 hover:text-white cursor-pointer"
                }`}
                style={on ? { background: accent, borderColor: accent } : undefined}
              >
                {o.label}
              </button>
            );
          })}
        </div>
        {blockedNote.length > 0 && <div className="text-[11px] text-gray-500">Not with this setup — {blockedNote.join("; ")}.</div>}
        {warn && <div className="text-xs text-amber-400">{warn}</div>}
      </div>
    );
  };

  return (
    <section
      aria-label={`${variantInfo(variant).name} settings`}
      className="w-full max-w-[960px] bg-[#16213e] border-2 border-[#333] rounded-xl p-4 flex flex-col gap-4"
    >
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="text-sm font-bold tracking-wide" style={{ color: accent }}>
            {variantInfo(variant).name} settings
          </div>
          <div className="text-xs text-gray-500">Changing a setting starts a new game with it.</div>
        </div>
        <button
          onClick={() => onChange(defaults)}
          disabled={isDefault}
          className="px-3 py-1.5 text-sm cursor-pointer border-2 border-[#555] rounded-md bg-[#1a1a2e] text-gray-300 hover:bg-[#2d3a5c] hover:border-gray-400 transition-all disabled:opacity-40 disabled:cursor-default"
        >
          Reset to defaults
        </button>
      </div>
      {changed.length > 0 && (
        <div className="text-xs text-amber-300 border border-amber-700/50 bg-amber-900/10 rounded-md px-3 py-2">
          Changed from default: {changed.join(" · ")}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">{settings.main.map(row)}</div>
      {settings.more.length > 0 && (
        <details className="group" open={settings.more.some((d) => d.get(config) !== d.get(defaults)) || undefined}>
          <summary className="cursor-pointer text-sm text-gray-400 hover:text-gray-200 select-none">
            More options ({settings.more.length})
          </summary>
          <div className="grid gap-4 sm:grid-cols-2 mt-3">{settings.more.map(row)}</div>
        </details>
      )}
      {error && <div className="text-xs text-red-400">Can&apos;t use that: {error}</div>}
    </section>
  );
}
