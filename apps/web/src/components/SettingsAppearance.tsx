"use client";
import { useState } from "react";
import { LOOKS } from "../lib/ceceLooks";
import { CeceLook } from "./CeceLook";
import { CheckIcon } from "./icons";
import { SettingsWaves } from "./SettingsWaves";
import type { StudioDeskProps } from "./StudioDesk";

const BRAND_SWATCHES: Array<{
  name: "Green and gold" | "Navy and teal" | "Ink and bronze" | "Wine and amber";
  primary: string;
  accent: string;
}> = [
  { name: "Green and gold", primary: "#184E3B", accent: "#C89B3C" },
  { name: "Navy and teal", primary: "#132A3A", accent: "#0F766E" },
  { name: "Ink and bronze", primary: "#222624", accent: "#A37234" },
  { name: "Wine and amber", primary: "#4A1D24", accent: "#B45309" },
];
const previews = [
  ["idle", "Idle"],
  ["listening", "Listening"],
  ["thinking", "Thinking"],
  ["talking", "Speaking"],
] as const;
type Props = Pick<StudioDeskProps, "surface" | "onTheme" | "assistantName" | "chooseLook" | "lookId"> & {
  branding: { primaryColor: string; accentColor: string };
  onPalette: (primary: string, accent: string) => void;
};

export function SettingsAppearance({
  assistantName,
  branding,
  surface,
  onTheme,
  chooseLook,
  lookId,
  onPalette,
}: Props) {
  const [preview, setPreview] = useState<(typeof previews)[number][0]>("idle");
  const light = surface === "daylight";
  const selected = BRAND_SWATCHES.find(
    (s) =>
      s.primary.toLowerCase() === branding.primaryColor.toLowerCase() &&
      s.accent.toLowerCase() === branding.accentColor.toLowerCase(),
  );
  return (
    <div className="appearance-editor">
      <div className="appearance-heading">
        <h3 className="settings-title">Appearance</h3>
        <button
          type="button"
          onClick={(e) => {
            chooseLook("halo");
            onPalette(BRAND_SWATCHES[0]!.primary, BRAND_SWATCHES[0]!.accent);
            setPreview("idle");
            if (light) onTheme("evening", e.clientX, e.clientY);
          }}
        >
          ↺ Reset
        </button>
      </div>
      <div className="appearance-stage" aria-hidden="true">
        <SettingsWaves accent={branding.accentColor} state={preview} light={light} />
        <CeceLook
          look={lookId}
          state={preview}
          primaryColor={branding.primaryColor}
          accentColor={branding.accentColor}
          size={300}
          light={light}
        />
      </div>
      <div className="appearance-motion" role="group" aria-label="Preview animation">
        {previews.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={preview === value} onClick={() => setPreview(value)}>
            {label}
          </button>
        ))}
      </div>
      <div className="appearance-heading">
        <strong>{assistantName}’s look</strong>
        <small>Visual preview · No audio</small>
      </div>
      <div className="appearance-looks" role="group" aria-label={`${assistantName}’s look`}>
        {LOOKS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={lookId === option.id}
            title={option.one}
            onClick={() => chooseLook(option.id)}
          >
            <CeceLook
              look={option.id}
              state="idle"
              primaryColor={branding.primaryColor}
              accentColor={branding.accentColor}
              size={64}
              light={light}
            />
            {option.name}
          </button>
        ))}
      </div>
      <div className="appearance-row">
        <strong>Theme</strong>
        <div className="appearance-themes" role="group" aria-label="Theme">
          {(["daylight", "evening"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={surface === mode}
              onClick={(e) => onTheme(mode, e.clientX, e.clientY)}
            >
              <svg
                aria-hidden="true"
                width="17"
                height="17"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <path
                  d={
                    mode === "daylight"
                      ? "M10 6a4 4 0 1 0 .001 0M10 1v2m0 14v2M1 10h2m14 0h2M4 4l1 1m10 10 1 1m0-12-1 1M5 15l-1 1"
                      : "M17 12A7.6 7.6 0 1 1 8 2a7.7 7.7 0 0 0 9 10Z"
                  }
                />
              </svg>
              {mode === "daylight" ? "Light" : "Dark"}
            </button>
          ))}
        </div>
      </div>
      <div className="appearance-row">
        <div>
          <strong>Color palette</strong>
          <small>{selected?.name ?? "Workspace colors"}</small>
        </div>
        <div className="appearance-colors" role="group" aria-label="Color palette">
          {BRAND_SWATCHES.map((sw) => (
            <button
              key={sw.name}
              type="button"
              title={sw.name}
              aria-label={sw.name}
              aria-pressed={selected === sw}
              onClick={() => onPalette(sw.primary, sw.accent)}
            >
              <span style={{ background: `linear-gradient(135deg,${sw.primary} 50%,${sw.accent} 50%)` }}>
                {selected === sw && <CheckIcon size={16} />}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
