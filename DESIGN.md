# Design system — Used Car Intelligence

An internal analytics tool for used-car managers, not a marketing surface. It is
read in a sales tower, often on a laptop next to a desk phone, several times a
day. That drives every choice below: high data density, tabular figures, and
color used only to encode meaning.

## Typography

Lato, per the Rusty Drewing group brand standard. Weights 400 / 700 / 900.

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

### Brand
| Token | Hex | Use |
|---|---|---|
| `brand.red` | `#CC1F2D` | Group identity: header rule, active tab, logo lockup |
| `brand.redDark` | `#A51823` | Hover state on brand red |
| `brand.ink` | `#14171A` | Primary text |

Brand red is reserved for identity and navigation. It is deliberately NOT used
for data, because a red bar in this tool must always mean "bad" — if red were
also the brand accent, every chart would read as an alarm.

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

`#0F7B4F` → `#3E9E6E` → `#9BBF4B` → `#E0A93B` → `#D9743A` → `#C0392B`

Sequential and perceptually monotonic on purpose. Vehicle age is an ordinal
variable; a categorical palette would imply the bands are unrelated categories
when the entire point is that they get worse from left to right. The endpoints
are the same green and red as the status ramp so the two read as one system.

Never reorder these or assign them by index to anything that is not age.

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
