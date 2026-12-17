---
name: cecortex-ui-craft
description: Human-crafted, anti-AI-slop UI/UX design system and motion discipline for CeCortex Realty. Synthesizes studio design principles (frontend-design) and deterministic anti-pattern bans (pbakaus/impeccable) with CeCortex's architectural estate palette, spring physics, and bespoke 1.75px vector iconography.
---

# CeCortex Human-Craft UI/UX Skill

Design every CeCortex surface as a calm, living **voice-first personal AI assistant**—never a text-heavy SaaS dashboard or admin table wall.

## Core Rule: Cece Just Talks

- **Presence over text:** Keep 90%+ of the viewport serene and open around Cece's living acoustic orb.
- **Ephemeral spoken captions only:** Never render chat transcript walls, backend jargon (`HMAC`, `Workers AI`, `tokens`, `UUIDs`), or dense card grids on the main screen. Show only the single short sentence Cece is saying right now (fading out naturally when idle).
- **Hide configuration until asked:** Tuck quiet hours, call urgency, and brand swatches into an optional slide-over sheet closed by default.

## Hard Anti-Slop Ban List (Impeccable & Frontend-Design Discipline)

Reject any UI that exhibits these generated defaults:
1. **No AI cliché palettes:** Ban purple/indigo/pink gradients (`#6366F1`, `#8B5CF6`, `#EC4899`), default Bootstrap `#2563EB` card buttons, and generic terracotta `#D97757` highlights.
2. **No uniform SaaS card grids:** Never chop unrelated workflows into identical rounded cards with identical soft drop shadows (`rgba(0,0,0,0.1)`). Never nest cards inside cards. Prefer open architectural bands, hairline ledger tables, master-detail splits, and one clear focal stage.
3. **No template chrome:** Ban tracked-out ALL-CAPS eyebrow labels above every heading, ban fake `01 // 02 // 03` numbering on non-sequential panels, ban highlighting a single italic/colored "magic word" inside headings, and ban trailing `→` arrows appended to button text.
4. **No stock icon soup:** Never mix mismatched icon libraries or fill empty space with decorative rounded-square icon tiles. Use CeCortex's bespoke `20x20` `1.75px` stroke SVG icon set (`apps/web/src/components/icons.tsx`).
5. **No unmotivated animation:** Ban scattered fade-and-slide-up reveals on every section. Spend motion purposefully on state changes, physical spring navigation (`stiffness: 380, damping: 32`), circular View Transitions on surface/workspace morphing, and live acoustic waveforms during Cece's proactive voice calls. Always honor `prefers-reduced-motion`.

## CeCortex Palette & Typography

- **Daylight Travertine (`data-surface="daylight"`):**
  - Canvas: `#F7F6F2` · Primary sheet: `#FFFFFF` · Sunken well: `#EFECE6`
  - Ink: `#141817` (AAA) · Secondary ink: `#4F5855` · Tertiary: `#7D8682`
  - Hairlines: `rgba(20, 24, 23, 0.09)` / strong `rgba(20, 24, 23, 0.18)`
- **Evening Viewing (`data-surface="evening"`):**
  - Canvas: `#0E1110` · Primary sheet: `#151918` · Sunken well: `#0A0C0B`
  - Ink: `#F3F1EC` · Secondary ink: `#A3ACA8` · Tertiary: `#6C7571`
  - Hairlines: `rgba(243, 241, 236, 0.09)` / strong `rgba(243, 241, 236, 0.20)`
- **Typography:**
  - `Plus Jakarta Sans` for UI & headlines (sentence case, `-0.022em` display tracking, `tabular-nums` on figures).
  - `JetBrains Mono` strictly for real telemetry (event IDs, latency ms, token counts, hex codes)—never as decorative uppercase labels.

## Copywriting Rules

- Write from the real-estate agent's perspective in plain, active verbs ("Confirm and send reply", "Quiet hours", "Replay event") rather than backend jargon.
- Every button label keeps the same verb through its toast confirmation ("Replay event" -> "Event replayed").
- Verify WCAG relative-luminance contrast whenever a tenant customizes white-label hex colors.
