# CeCortex Design System — Voice-First Assistant Presence

CeCortex is experienced first as a living voice assistant that speaks to you—not a wall of text or tables. The primary surface is a full-viewport Travertine Daylight / Evening Viewing canvas centered on **Cece's living 60fps acoustic orb**, paired with real browser speech synthesis, microphone listening, tactile incoming-call controls, and a single ephemeral spoken caption. Settings live quietly in an optional slide-over sheet.

## Visual Surfaces

| Token | Daylight Travertine | Evening Viewing | Role |
| --- | --- | --- | --- |
| `--canvas` | `#F7F6F2` | `#0E1110` | Outer desk background |
| `--surface` | `#FFFFFF` | `#151918` | Primary workspace sheet |
| `--surface-sunken` | `#EFECE6` | `#0A0C0B` | Tracks, quiet-hours well, code/telemetry insets |
| `--ink` | `#141817` | `#F3F1EC` | Primary headings & body copy |
| `--ink-secondary` | `#4F5855` | `#A3ACA8` | Supporting descriptions & metadata |
| `--ink-tertiary` | `#7D8682` | `#6C7571` | Hairline labels & timestamps |
| `--cecortex-primary` | Tenant brand (e.g. `#184E3B`, `#132A3A`) | Tenant brand | Active workspace identity & live call handset header |
| `--cecortex-accent` | Tenant accent (e.g. `#B88428`, `#0F766E`) | Tenant accent | Active stage pulses, meters, primary actions |

## Motion & Micro-UX Grammar

- **Surface & workspace transitions:** Circular `document.startViewTransition` clip-path reveal originating from the exact pointer click coordinates (`520ms`, `cubic-bezier(0.22, 1, 0.36, 1)`), bypassed automatically when `prefers-reduced-motion: reduce` is active.
- **Navigation & tab glides:** Shared-element `motion` spring (`stiffness: 380, damping: 32`) on the active indicator pill.
- **Mobile call handset:** `AnimatePresence` spring morph (`stiffness: 290, damping: 24`) between `Ringing`, `Live Briefing`, `Declined`, and `Quiet Hours Suppressed`, paired with an organic multi-bar SVG acoustic waveform.
- **Keyboard ergonomics:** `Ctrl+K` / `⌘K` opens the Command Palette for instant workspace switching, surface toggling, and scenario triggering.

## Custom Vector Iconography

All icons live in `apps/web/src/components/icons.tsx` on a unified `20x20` optical grid with `strokeWidth={1.75}`, `strokeLinecap="round"`, and `strokeLinejoin="round"`.
