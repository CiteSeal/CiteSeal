# CiteSeal brand files

| File | Use |
|---|---|
| `citeseal-mark.svg`, `citeseal-mark-dark.svg` | The mark alone, for light and dark backgrounds. |
| `citeseal-logo.svg`, `citeseal-logo-dark.svg` | Mark and wordmark together. |
| `citeseal-icon.svg`, `citeseal-icon.png` | App icon: the seal in paper white on an ink-blue tile. |

The mark is a pair of opening quotation marks pressed into a seal: a citation, sealed.

## Colours

| Name | Value | Use |
|---|---|---|
| Ink blue | `#1f3a5f` | The brand colour. Buttons, links and the mark on light backgrounds. |
| Sky | `#86aee0` | The same role on dark backgrounds. |
| Paper | `#f6f5f2` | Light background. |
| Night | `#1b1b1a` | Dark background. |
| Text | `#1d1c1a` on light, `#ecebe6` on dark | |

Green and amber are kept for meaning, not brand: green for "private" and "confirmed", amber for "public" and
"proposed".

## Wordmark

"Cite" in regular weight and "Seal" in bold ink blue, set in the app's display serif (Iowan Old Style, falling back
to Palatino and Georgia). The wordmark in the SVG files is live text, so it renders in whichever of those fonts the
viewer has. Convert it to outlines before using it anywhere the font cannot be relied on.

The app draws the mark itself (`Logo` in `src/renderer/src/ui.tsx`) so that it follows the light and dark themes.
