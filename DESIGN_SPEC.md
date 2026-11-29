# SafeStep 3D — UI/UX Design Spec (v1.1)

## Goals
1. Improve visual hierarchy and scannability of telemetry HUD
2. Unify component style system (buttons, pills, selects, modals)
3. Strengthen affordance for interactive elements (hover/active/disabled states)
4. Improve mobile responsiveness of dock and HUD
5. Polish micro-interactions (toast, tooltip, onboarding hint)

## Color System (Semantic)

| Token | Night | Day | Usage |
|-------|-------|-----|-------|
| `--bg` | `#090d16` | `#f1f5f9` | Page background |
| `--glass-bg` | `rgba(15,23,42,0.64)` | `rgba(255,255,255,0.72)` | Glass surfaces |
| `--glass-border` | `rgba(255,255,255,0.14)` | `rgba(15,23,42,0.12)` | Borders |
| `--accent-success` | `#10b981` | `#059669` | Safety, actions |
| `--accent-warning` | `#f59e0b` | `#d97706` | Medium risk, cost |
| `--accent-danger` | `#ef4444` | `#dc2626` | High risk, delete |
| `--accent-info` | `#38bdf8` | `#0ea5e9` | Night light, info |
| `--text-primary` | `#f8fafc` | `#0f172a` | Primary text |
| `--text-muted` | `rgba(226,232,240,0.68)` | `rgba(15,23,42,0.62)` | Secondary text |

## Component Specs

### 1. Dynamic Island HUD
- Keep pill shape, add subtle inner glow on hover of telemetry cluster
- Metric boxes: add small sparkline dot indicator for live value changes
- Mode switch: add active state with scale transform

### 2. Bottom Dock
- Tool buttons: add icon + label (currently text-only). Use SVG icons per tool.
- Active tool: add outer ring glow matching tool accent color
- Action buttons: group with clear primary/secondary/tertiary distinction

### 3. Tooltip
- Add surface icon/avatar next to surface name
- Add risk severity badge (Low/Med/High/Critical) based on risk %
- Smooth follow with slight delay (gsap)

### 4. Modals
- Checklist: add item icons, quantity stepper feel, total row with divider
- Help: add shortcut key badges with subtle background

### 5. Responsive
- < 640px: HUD stacks vertically, dock becomes tabbed bottom sheet
- < 480px: telemetry metrics reduce font size, hide brand sub-label

## Implementation Plan

### Phase 1 — CSS token refactor (style.css)
- Extract all hardcoded colors into CSS variables
- Add component base classes for buttons, pills, selects
- Add focus-visible ring improvements
- Add disabled state opacity transitions

### Phase 2 — Component polish (index.html + ui.ts)
- Add SVG icons to tool buttons
- Add risk badge to tooltip
- Improve modal checklist layout (total row, item icons)
- Update onboarding hint with animated key hints

### Phase 3 — Responsive (style.css media queries)
- Mobile HUD stack
- Mobile dock tabbed layout
- Touch-friendly target sizes (min 44px)

## Approval Needed
Confirm to proceed with implementation of Phase 1–3.
