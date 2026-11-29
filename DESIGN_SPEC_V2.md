# SafeStep 3D — Full Visual Redesign Spec (v2.0)

## Design Direction: "Safe & Warm"
Elder-friendly, high-contrast, warm glassmorphism. Soft rounded everything, generous touch targets, clear hierarchy, day/night themes that feel distinct but cohesive.

## Color Palette

### Night Theme (default)
| Token | Value | Usage |
|-------|-------|-------|
| `--bg` | `#0a0f1a` | Page background |
| `--surface` | `#111827` | Cards, dock, HUD |
| `--surface-elev` | `#1f2937` | Hovered/active surfaces |
| `--border` | `rgba(255,255,255,0.08)` | Subtle dividers |
| `--border-bright` | `rgba(255,255,255,0.18)` | Active borders |
| `--text` | `#f8fafc` | Primary text |
| `--text-dim` | `#94a3b8` | Secondary text |
| `--accent-emerald` | `#10b981` | Safety, success |
| `--accent-amber` | `#f59e0b` | Warning, cost |
| `--accent-rose` | `#f43f5e` | Danger, high risk |
| `--accent-sky` | `#38bdf8` | Info, night light |
| `--accent-indigo` | `#6366f1` | Acoustic, brand |
| `--glow-emerald` | `rgba(16,185,129,0.35)` | Active glows |
| `--glow-sky` | `rgba(56,189,248,0.35)` | Info glows |

### Day Theme
| Token | Value |
|-------|-------|
| `--bg` | `#f8fafc` |
| `--surface` | `#ffffff` |
| `--surface-elev` | `#f1f5f9` |
| `--border` | `rgba(15,23,42,0.08)` |
| `--border-bright` | `rgba(15,23,42,0.2)` |
| `--text` | `#0f172a` |
| `--text-dim` | `#64748b` |

## Typography
- Display: Oswald Variable (brand, big numbers)
- Body: Montserrat Variable (UI, labels)
- Mono: tabular nums for metrics

## Component System

### Base Surface (glass card)
- bg: var(--surface)
- border: 1px solid var(--border)
- shadow: 0 20px 50px rgba(0,0,0,0.5) + inset top highlight
- backdrop-filter: blur(24px)
- radius: 20px

### Button (base)
- radius: 14px (soft pill)
- padding: 10px 18px
- font-weight: 700
- transition: all 0.2s
- states: default / hover / active / disabled / focus-visible

### Button Variants
- `primary`: emerald bg, dark text, glow shadow
- `secondary`: surface-elev bg, text, border
- `ghost`: transparent, text-dim
- `danger`: rose bg

### Pill Toggle
- radius: 999px
- padding: 8px 16px
- active state: bg accent + dark text + glow

### Select
- radius: 999px
- padding: 9px 16px
- chevron icon

### Badge
- radius: 999px
- px-3 py-1
- text-xs font-bold

### Tooltip
- glass surface
- radius 16px
- risk color dot + severity badge

## Layout

### HUD (top)
- Dynamic island, centered
- Brand left, telemetry center, controls right
- Telemetry: metric boxes with big value + small label
- Mobile: stack vertically, brand top

### Dock (bottom)
- Full width glass bar
- Tool group + action group
- Map view: dimension controls + brushes
- Mobile: compact, stacked

### Modal
- Centered backdrop
- Glass card radius 28px
- Close button top-right
- Print-friendly styles

## Motion
- Intro: loader counter + bar, HUD fade-up
- Transitions: 0.2s ease default, 0.4s for modal
- Reduced motion respected

## Accessibility
- WCAG AA contrast minimum
- Focus-visible rings (sky)
- aria-pressed on toggles
- Touch targets min 44px
- Keyboard shortcuts preserved
