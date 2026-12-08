# CeCortex Design System

The homepage (`apps/web/src/components/CeCortexLandingPage.tsx` and its stylesheet) sets the
standard. Every new screen follows it.

## Logo

The logo is Cece winking: her default Glyph look, a dot display behind a glass disc, with one
eye two dots tall and the other closed. Sources are in `docs/brand/logo/`:

| File | Use |
| --- | --- |
| `cecortex-logo.svg` | The logo, 64 px and up. Served to pages as `/brand/cecortex-logo.svg`. |
| `cecortex-logo-small.svg` | 16 to 48 px: fewer, larger dots. The browser tab icon. |
| `cecortex-logo-mono.svg` | One colour: Android themed icons, print. |
| `cecortex-app-icon.svg` | On a black square: iOS, the web manifest, apple-touch-icon. |

Next to the name it sits left of the wordmark **CE**CORTEX (Urbanist, "CE" semibold, the rest
light) at the wordmark's cap height plus a little, with a 10 px gap.

## Colour

| Token | Value | Role |
| --- | --- | --- |
| Canvas | `#000` | Page background |
| Surface | `#0c0c0c` | Cards, inputs |
| Ink | `#fff` | Text |
| Grey | `#9a9a9a` | Supporting text |
| Line | `rgba(255,255,255,.16)` | Hairlines, input borders |
| Line strong | `rgba(255,255,255,.42)` | Pill borders, section rules |
| Iris | `linear-gradient(100deg,#8ffcff,#4a6bff 45%,#8a3dff 75%,#e9dcff)` | Selected states, accents |
| Focus | `#8ffcff` outline, 2 px, 4 px offset | Keyboard focus |

## Type

- Urbanist for text and headings; headings are light (300) and italic, tight tracking (−0.025em).
- Instrument Serif italic for the first line of a heading and for anything Cece says.
- JetBrains Mono only for code and settings values.

## Components

- Pill button: 48 to 52 px tall, fully rounded, 1 px strong line; fills white with black text on
  hover. The primary action is white from the start and inverts on hover.
- Section tag: a small striped marker before a 13.5 px label ("Sign in", "Step one").
- Inputs: 52 px tall, 14 px radius, surface background, hairline border that turns white on focus.
- Selected choice: a pill filled with the iris gradient and black bold text.

## Motion

- Elements enter by rising 28 to 52 px and fading in, with the easing `cubic-bezier(.2,.7,.2,1)`.
- A step in a flow (sign-in identifier to password) slides in from the right.
- Every animation is skipped when `prefers-reduced-motion: reduce` is set.
