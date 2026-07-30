# Design system — Used Car Intelligence

An internal analytics tool for used-car managers, not a marketing surface. It is
read in a sales tower, often on a laptop next to a desk phone, several times a
day. That drives every choice below: high data density, tabular figures, and
color used only to encode meaning.

## Typography

**Configurable.** `group.font` in `dealer.config.json` names a Google Font; the
app loads it at runtime and sets `--brand-font`. Default is Lato. Weights
400 / 700 / 900 are requested, so pick a family that offers them.

There is no compiled-in typeface — the same build serves any dealer group.

Type ramp is Tailwind's default scale — no custom steps.

| Step | Use |
|---|---|
| `text-xs` (12px) | Table headers, legends, metric captions, badges |
| `text-sm` (14px) | Table cells, body copy, card titles |
| `text-2xl` (24px) | Stat values |
| `text-3xl` (30px) | The score inside the ring |

Numeric columns use `.tnum` (tabular figures) so digits stay in column as values
change. Non-negotiable in a table people scan vertically.

## Color

### Brand — configurable
| Token | Source | Use |
|---|---|---|
| `brand.red` → `--brand-color` | `group.brandColor` in config (default `#C0392B`) | Group identity: header rule, active tab |
| `brand.redDark` → `--brand-color-dark` | Derived, 18% darker | Hover state |
| `brand.ink` | `#14171A` | Primary text |

Set at runtime from the generated payload, never compiled in.

The brand color is reserved for identity and navigation. It is deliberately NOT
used for data, because a colored bar in this tool must always mean something on
the status ramp — if the brand accent also appeared in charts, a red-branded
dealer's entire dashboard would read as an alarm.

That is also why the status and age ramps below are fixed rather than derived
from the brand color: their meaning has to survive any brand.

### Status ramp (`src/ui/palette.js` → `STATUS`)
| Token | Hex | Meaning | Threshold |
|---|---|---|---|
| `good` | `#0F7B4F` | Healthy | score ≥ 70 |
| `warn` | `#B87503` | Needs attention | 55–69 |
| `bad` | `#C0392B` | At risk / critical | < 55 |
| `none` | `#CBD5E1` | No data — never scored as zero | null |

Cutoffs mirror the grade bands in `src/config/thresholds.js`. Change them in one
place and the other must follow.

### Age ramp (`src/ui/palette.js` → `AGE_RAMP`)

Six-step sequential scale, green through amber to red:

| Token | Hex | Band | Risk |
|---|---|---|---|
| `fresh` | `#0F7B4F` | 0–15 days | none |
| `working` | `#3E9E6E` | 16–30 days | none |
| `watch` | `#9BBF4B` | 31–45 days | low |
| `pressure` | `#E0A93B` | 46–60 days | medium |
| `aged` | `#D9743A` | 61–90 days | high |
| `distressed` | `#C0392B` | 90+ days | critical |

Sequential and perceptually monotonic on purpose. Vehicle age is an ordinal
variable; a categorical palette would imply the bands are unrelated categories
when the entire point is that they get worse from top to bottom. The endpoints
are the same green and red as the status ramp so the two read as one system.

Never reorder these or assign them by index to anything that is not age. The
band boundaries mirror `AGE_BANDS` in `src/config/thresholds.js` — change one and
the other must follow.

## Encoding rules

- Color encodes **status only**. Never use it decoratively.
- Every metric that can be missing renders `—`, never `0`. A store with no deal
  feed must look like "no data", not like a store that sold nothing.
- Modeled (non-actual) figures are always labeled at the point of display, plus
  a persistent banner. A dealer principal must never mistake a modeled gross for
  a real one.
- Tables sort worst-first by default. The work list is the product.

## Layout

- Max width 1400px; the buy-plan and VIN tables need horizontal room.
- Cards: `rounded-lg`, 1px `slate-200` border, `shadow-card`. No heavy shadows.
- Tables scroll horizontally inside their own container; the page body never does.
