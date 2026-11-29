<div align="center">

# SafeStep 3D

**Zero-API-key, browser-native 3D elder-home fall-risk, 2:00 AM night-lighting, and acoustic decibel digital twin powered by Rust WebAssembly & Three.js.**

[![Rust + WASM](https://img.shields.io/badge/Rust-WebAssembly-orange?logo=rust)](./wasm-safety)
[![Three.js](https://img.shields.io/badge/Three.js-60%20FPS%203D-black?logo=threedotjs)](./src/scene.ts)
[![TypeScript](https://img.shields.io/badge/TypeScript-Vite-3178C6?logo=typescript)](./src/main.ts)
[![Zero API Keys](https://img.shields.io/badge/Privacy-100%25%20Client--Side-10b981)](#security--privacy)
[![UN SDG 3 & 11](https://img.shields.io/badge/UN%20SDG-3%20%26%2011%20Safe%20Aging-38bdf8)](#problem-statement--impact)

<br />

![SafeStep 3D Hero Cutaway](docs/images/hero-banner.jpg)

</div>

---

## Problem Statement & Impact

Over 70% of domestic falls among elderly parents in India happen along the **bedroom-to-attached-washroom path at 2:00 AM** — caused by wet vitrified bathroom tiles, raised door thresholds (*chaukhat*), unsecured doormats, missing wall grab bars, and pitch-black corridors.

**SafeStep 3D** aligns with **UN SDG 3 (Good Health & Well-Being)** and **UN SDG 11 (Sustainable Cities & Communities)** by letting families:
- Map their actual bedroom & washroom in 30 seconds.
- Visualize **Fall Risk**, **2:00 AM Raycast Illumination (lux)**, and **Acoustic Comfort (dB)** in 3D.
- Walk the path in **First-Person 2:00 AM POV** with instant **Before vs. After** comparison.
- Export an itemized **₹250–₹800** hardware shopping checklist for family or caregivers.

---

## Spatial Risk, Night-Lighting & Acoustic Twin

![SafeStep 3D Spatial & Acoustic Digital Twin](docs/images/spatial-acoustic-twin.jpg)

---

## Before & After 2:00 AM POV Walkthrough

Toggle **Before** and **After** mid-walkthrough to compare unfixed hazards (wet tiles, raised *chaukhat* step, loose rug, dark corridor) against installed interventions (anti-skid mat, beveled threshold ramp, stainless wall grab bar, motion night light, and acoustic curtain).

![Before and After 2:00 AM Safety Comparison](docs/images/pov-before-after.jpg)

---

## Key Features

- **Map My Room (`M`)**:
  - **Quick Room Layout Dropdown & Presets**: `12×14 ft Standard`, `10×10 ft Compact`, `Left-Side Bath`, `14×16 ft Master + Wide Bath`, plus live `Room W`, `Door Y`, and `Bath Side` sliders.
  - **Paint Room Element Dropdown & Brushes**: Paint walls, bedroom floor, wet bath tiles, bathroom & main bedroom entrance doors (*chaukhat*), loose rugs, bed, commode, and street windows.
  - **Camera / Photo Room Scanner**: Convert a live camera feed or room photo into a 24×24 blueprint using adaptive luminance & Sobel edge detection.
  - **Free `.GLB` / `.GLTF` 3D Asset Importer**: Load free 3D furniture from **Epic Games Fab / Unreal**, **Unity Asset Store**, **Poly Pizza (CC0)**, **Quaternius (CC0)**, and **Sketchfab**.
- **3D Safety, Lighting & Acoustic Audit**:
  - **Rust + WebAssembly Engine (`wasm-safety`)**: Runs 24×24 spatial physics, line-of-sight raycasted night illumination, decibel attenuation, and Dijkstra safest-path routing at 60 FPS.
  - **1-Click Auto-Fix & Undo**: Automatically recommends the optimal low-cost interventions with full undo history.
- **Family Hardware Checklist**: Itemized `₹` hardware plan with live safety score, bedside dB reading, and shopping links.

---

## System Architecture

```mermaid
flowchart LR
    UI["Glassmorphic HUD & Dock<br/>(Arvo Typography · Night & Day Themes)"] -->|Click / Paint / Preset / POV| Main["src/main.ts<br/>State Coordinator + localStorage"]
    Main -->|apply_fix, paint_tile, generate_custom_room, auto_optimize| Wasm["wasm-safety (Rust -> WASM)<br/>24x24 Grid · Raycast Lux · Risk · dB · Dijkstra"]
    Wasm -->|tiles, risk, lux, db, safe_path, summary| Main
    Main -->|InstancedMesh + Rounded Sculpted 3D + POV Camera| Scene["src/scene.ts (Three.js + GSAP)<br/>60 FPS 3D Digital Twin"]
    Main -->|Animated Score, Cost, Tooltip, Checklist| UI
```

---

## Local Setup

```bash
# 1. Install Rustup + wasm32 target + wasm-pack
rustup target add wasm32-unknown-unknown
cargo install wasm-pack --locked

# 2. Run Rust unit tests
cargo test --manifest-path wasm-safety/Cargo.toml

# 3. Compile Rust spatial engine to WebAssembly (./src/wasm)
npm run wasm

# 4. Install frontend dependencies & run dev server
npm install
npm run dev

# 5. Type-check & build production bundle (./dist)
npm run build
```

---

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `1` – `5` | Select intervention tool (`Anti-Skid Mat`, `Threshold Ramp`, `Wall Grab Bar`, `Night Light`, `Acoustic Curtain`) |
| `M` | Toggle **3D Audit** ↔ **Map My Room** |
| `P` | Start / Exit **First-Person 2:00 AM POV** walkthrough |
| `N` | Toggle **2:00 AM Night Mode** ↔ **Daylight Mode** |
| `H` | Toggle Heatmap Overlay |
| `Ctrl+Z` / `Cmd+Z` | Undo last edit |
| `?` | Open Help & Shortcuts |
| `Esc` | Close modal or exit POV |

---

## Security & Privacy

- **Zero API Keys:** Runs 100% client-side in the browser with zero backend or external API calls.
- **Strict Security Headers (`vercel.json`, `public/_headers`):** Enforces `Content-Security-Policy` with `'wasm-unsafe-eval'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Strict-Transport-Security`.
