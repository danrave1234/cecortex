"""Draws the CeCortex logo, the Tall Eye wink, as SVG files.

The logo is Cece's default look from the app (apps/web/src/lib/ceceLooks.ts, `glyph`): a dot
display behind a glass disc. The glass, rim, highlight and dot sizes below are the numbers that
code uses. She is winking: the open eye is two dots tall and the closed eye is two dots wide.

    python docs/brand/make_logo.py

writes the SVGs into docs/brand/logo/. `node docs/brand/export_logo.mjs` then renders every
PNG, ICO and app icon the web app and the mobile apps use from those SVGs.
"""
from pathlib import Path

OUT = Path(__file__).resolve().parent / "logo"

CX = CY = 60.0
R = 52.0
SPREAD = R * 0.62  # the dot display covers the middle 62% of the disc, as in the app

# The wink on the app's 7 x 7 display ('#' lit, '.' off), and on the 5 x 5 display the app
# switches to when she is drawn small. Both keep the same shape: a tall eye and a closed eye.
TALL_EYE_7 = [".......", ".......", "..#....", "..#.##.", ".......", ".......", "......."]
TALL_EYE_5 = [".....", ".#...", ".#.##", ".....", "....."]

LIT = "#d9f3ff"  # the app lights a dot as white blended 40% toward her accent colour
DIM = "rgb(64,64,64)"

DEFS = f"""<defs>
<radialGradient id="glassBody" gradientUnits="userSpaceOnUse" cx="{CX}" cy="{CY - R * .06}" r="{R}">
<stop offset="0" stop-color="#000"/><stop offset=".62" stop-color="#010101"/><stop offset=".86" stop-color="#0d0d0d"/><stop offset=".96" stop-color="#262626"/><stop offset="1" stop-color="#6a6a6a"/></radialGradient>
<linearGradient id="glassRim" gradientUnits="userSpaceOnUse" x1="{CX - R}" y1="{CY - R}" x2="{CX + R}" y2="{CY + R}">
<stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".45" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#fff" stop-opacity=".75"/></linearGradient>
<radialGradient id="glassCap" gradientUnits="userSpaceOnUse" cx="{CX - R * .2}" cy="{CY - R}" r="{R * 1.4}">
<stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<clipPath id="disc"><circle cx="{CX}" cy="{CY}" r="{R}"/></clipPath>
<filter id="lit" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>"""


def circle_path(x: float, y: float, r: float) -> str:
    return f"M{x - r:.2f} {y:.2f}a{r:.2f} {r:.2f} 0 1 0 {2 * r:.2f} 0a{r:.2f} {r:.2f} 0 1 0 {-2 * r:.2f} 0Z"


def glass(rim_width: float = 1.8, highlight: bool = True) -> str:
    cap = circle_path(CX, CY, R) + circle_path(CX + R * 0.06, CY + R * 0.2, R * 1.03)
    return (
        f'<circle cx="{CX}" cy="{CY}" r="{R}" fill="url(#glassBody)"/>'
        + (f'<path d="{cap}" fill="url(#glassCap)" fill-rule="evenodd" clip-path="url(#disc)"/>' if highlight else "")
        + f'<circle cx="{CX}" cy="{CY}" r="{R - rim_width / 2}" fill="none" stroke="url(#glassRim)" stroke-width="{rim_width}"/>'
    )


def dots(
    rows: list[str], lit_scale: float, show_dim: bool, glow: bool, fill: str = LIT, spread: float = SPREAD
) -> str:
    n = len(rows)
    cell = 2 / (n - 1)
    lit_r = spread * cell * 0.3 * lit_scale
    dim_r = spread * cell * 0.3 * 0.45
    dim_dots, lit_dots = "", ""
    for r, row in enumerate(rows):
        for c, mark in enumerate(row):
            u, v = -1 + c * cell, -1 + r * cell
            if (u * u + v * v) ** 0.5 > 1.12:  # the corners fall outside the round display
                continue
            x, y = CX + u * spread, CY + v * spread
            if mark == "#":
                lit_dots += f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{lit_r:.2f}"/>'
            elif show_dim:
                dim_dots += f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{dim_r:.2f}"/>'
    dim_group = f'<g fill="{DIM}" fill-opacity=".4">{dim_dots}</g>' if dim_dots else ""
    glow_attr = ' filter="url(#lit)"' if glow else ""
    return dim_group + f'<g fill="{fill}"{glow_attr}>{lit_dots}</g>'


def svg(body: str, view: str = "0 0 120 120", size: int = 120) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}" width="{size}" height="{size}">'
        f"<title>CeCortex</title>{DEFS}{body}</svg>\n"
    )


# The full logo: glass, highlight, the unlit dots and the glowing wink. For 64 px and up.
MARK = glass() + dots(TALL_EYE_7, lit_scale=1.0, show_dim=True, glow=True)

# The same wink for 16 to 48 px, such as a browser tab: fewer dots, spread wider and drawn so
# large that neighbours touch, so the eyes read as a tall bar and a flat bar rather than specks.
# No glow or unlit dots, which turn to grey mush at that size. The glass and rim stay so it is
# still recognisably the same disc, and the file is cropped to the disc so it fills the tab.
MARK_SMALL = glass(rim_width=4.0, highlight=False) + dots(
    TALL_EYE_5, lit_scale=1.7, show_dim=False, glow=False, spread=R * 0.72
)

# One colour, no glass: for Android's themed icons, print and anywhere only a silhouette works.
MONO = (
    f'<circle cx="{CX}" cy="{CY}" r="{R - 3}" fill="none" stroke="#fff" stroke-width="6"/>'
    + dots(TALL_EYE_5, lit_scale=1.35, show_dim=False, glow=False, fill="#fff")
)


def on_black_square(body: str, scale: float) -> str:
    """The logo centred on a full black square, for icons the platform crops into its own shape."""
    offset = 60 * (1 - scale)
    return f'<rect width="120" height="120" fill="#000"/><g transform="translate({offset:.3f} {offset:.3f}) scale({scale})">{body}</g>'


FILES = {
    "cecortex-logo.svg": svg(MARK),
    "cecortex-logo-small.svg": svg(MARK_SMALL, view=f"{CX - R} {CY - R} {2 * R} {2 * R}"),
    "cecortex-logo-mono.svg": svg(MONO),
    # iOS, the web app manifest's maskable icon and apple-touch-icon: the platform rounds the corners.
    "cecortex-app-icon.svg": svg(on_black_square(MARK, 0.78)),
    # Android adaptive icon foreground: 108 x 108 with the logo inside the 66-unit safe circle.
    "cecortex-android-foreground.svg": svg(f'<g transform="translate(16.7 16.7) scale(.7216)">{MARK}</g>'),
    "cecortex-android-monochrome.svg": svg(f'<g transform="translate(16.7 16.7) scale(.7216)">{MONO}</g>'),
}

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, content in FILES.items():
        (OUT / name).write_text(content, encoding="utf-8")
    print(f"wrote {len(FILES)} files to {OUT}")
