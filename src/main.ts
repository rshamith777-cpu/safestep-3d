import './style.css';
import initWasm, { HomeAudit } from './wasm/wasm_safety';
import { SafeStepScene } from './scene';
import { SafeStepUI } from './ui';
import {
  AuditSummary,
  BRUSH_TOOLS,
  BrushId,
  GRID_SIZE,
  OverlayMode,
  TileType,
  TOOLS,
  ToolId,
} from './types';

const STORAGE_KEY = 'safestep_3d_state_v1';
const GRID_LEN = GRID_SIZE * GRID_SIZE;
const MAX_HISTORY = 40;

interface PersistedState {
  tiles: number[];
  preset: number;
  night_mode: boolean;
  uses_walker: boolean;
  traffic_noise: boolean;
  emergency_test: boolean;
  overlay_mode: OverlayMode;
  risk_overlay: boolean;
  flow_step: number; // 0=map, 1=3d-audit, 2=pov, 3=billing
}

function loadPersistedState(): PersistedState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;

    const obj = parsed as Record<string, unknown>;
    if (
      !Array.isArray(obj.tiles) ||
      obj.tiles.length !== GRID_LEN ||
      !obj.tiles.every(
        (v) =>
          typeof v === 'number' &&
          Number.isInteger(v) &&
          v >= 0 &&
          v <= TileType.AcousticCurtain
      )
    ) {
      return null;
    }

    const preset =
      typeof obj.preset === 'number' && Number.isInteger(obj.preset) && obj.preset >= 0 && obj.preset <= 2
        ? obj.preset
        : 0;

    const overlayMode: OverlayMode =
      obj.overlay_mode === 'acoustic' || obj.overlay_mode === 'lux' ? obj.overlay_mode : 'risk';

    return {
      tiles: obj.tiles,
      preset,
      night_mode: typeof obj.night_mode === 'boolean' ? obj.night_mode : true,
      uses_walker: typeof obj.uses_walker === 'boolean' ? obj.uses_walker : false,
      traffic_noise: typeof obj.traffic_noise === 'boolean' ? obj.traffic_noise : true,
      emergency_test: typeof obj.emergency_test === 'boolean' ? obj.emergency_test : false,
      overlay_mode: overlayMode,
      risk_overlay: typeof obj.risk_overlay === 'boolean' ? obj.risk_overlay : true,
      flow_step: typeof obj.flow_step === 'number' ? obj.flow_step : 0,
    };
  } catch {
    return null;
  }
}

function savePersistedState(state: PersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

function stripInterventions(source: Uint8Array): Uint8Array {
  const before = new Uint8Array(source.length);
  for (let i = 0; i < source.length; i++) {
    const t = source[i];
    if (t === TileType.AntiSkidMat) before[i] = TileType.WetBathroomTile;
    else if (t === TileType.BeveledRamp) before[i] = TileType.DoorThreshold;
    else if (t === TileType.GrabBarWall) before[i] = TileType.Wall;
    else if (t === TileType.MotionNightLight) before[i] = TileType.BedroomFloor;
    else if (t === TileType.AcousticCurtain) before[i] = TileType.StreetWindow;
    else before[i] = t;
  }
  return before;
}

async function bootstrap(): Promise<void> {
  await initWasm();

  const audit = new HomeAudit();
  let activeTool: ToolId = TOOLS[0].id;
  let activeBrush: BrushId = BRUSH_TOOLS[0].id;
  let currentPreset = 0;
  let nightMode = true;
  let usesWalker = false;
  let trafficNoise = true;
  let emergencyTest = false;
  let overlayMode: OverlayMode = 'risk';
  let riskOverlay = true;
  let isCompare = false;
  let compareSnapshot: Uint8Array | null = null;
  let povSavedAfterTiles: Uint8Array | null = null;
  // povBeforeTiles removed for cleanup
  const undoStack: Uint8Array[] = [];

  const restored = loadPersistedState();
  if (restored) {
    currentPreset = restored.preset;
    nightMode = restored.night_mode;
    usesWalker = restored.uses_walker;
    trafficNoise = restored.traffic_noise;
    emergencyTest = restored.emergency_test;
    overlayMode = restored.overlay_mode;
    riskOverlay = restored.risk_overlay;
    const step = restored.flow_step ?? 0;
    if (step === 1) {
      audit.load_preset(currentPreset);
      audit.load_tiles(new Uint8Array(restored.tiles));
      audit.set_night_mode(nightMode);
      audit.set_uses_walker(usesWalker);
      audit.set_acoustic_modes(trafficNoise, emergencyTest);
    } else if (step === 2) {
      // Restore POV state
      audit.load_tiles(new Uint8Array(restored.tiles));
      povSavedAfterTiles = new Uint8Array(audit.get_tiles());
    } else if (step === 3) {
      // Billing step - just restore summary state
      audit.load_tiles(new Uint8Array(restored.tiles));
    }
  }

  const container = document.getElementById('canvas-container')!;
  let scene: SafeStepScene;
  let currentFlowStep = 0; // 0=map, 1=3d-audit, 2=pov, 3=billing

  function pushUndoSnapshot(): void {
    undoStack.push(new Uint8Array(audit.get_tiles()));
    if (undoStack.length > MAX_HISTORY) {
      undoStack.shift();
    }
    ui.setCanUndo(undoStack.length > 0);
  }

  const ui = new SafeStepUI({
    onSelectTool: (tool) => {
      activeTool = tool;
    },
    onSelectBrush: (brush) => {
      activeBrush = brush;
    },
    onModeChange: (mode) => {
      scene.setMapMode(mode === 'map');
    },
    onPresetChange: (preset) => {
      pushUndoSnapshot();
      currentPreset = preset;
      audit.load_preset(preset);
      syncAll();
    },
    onOverlayChange: (mode) => {
      overlayMode = mode;
      scene.setOverlayMode(mode, riskOverlay);
      persistCurrent();
    },
    onToggleNight: (enabled) => {
      nightMode = enabled;
      audit.set_night_mode(enabled);
      scene.setNightMode(enabled);
      syncAll();
    },
    onToggleWalker: (enabled) => {
      usesWalker = enabled;
      audit.set_uses_walker(enabled);
      syncAll();
    },
    onToggleTraffic: (enabled) => {
      trafficNoise = enabled;
      audit.set_acoustic_modes(trafficNoise, emergencyTest);
      syncAll();
    },
    onToggleEmergency: (enabled) => {
      emergencyTest = enabled;
      if (enabled && overlayMode !== 'acoustic') {
        overlayMode = 'acoustic';
      }
      audit.set_acoustic_modes(trafficNoise, emergencyTest);
      syncAll();
    },
    onToggleHeatmap: (enabled) => {
      riskOverlay = enabled;
      scene.setOverlayMode(overlayMode, enabled);
      persistCurrent();
    },
    onGenerateRoom: (bedW, bathSide, doorY) => {
      pushUndoSnapshot();
      audit.generate_custom_room(bedW, 18, bathSide, doorY);
      syncAll();
    },
    onUndo: () => {
      const prev = undoStack.pop();
      if (!prev) return;
      audit.load_tiles(prev);
      ui.setCanUndo(undoStack.length > 0);
      ui.showToast('Undid last change');
      syncAll();
    },
    onOptimize: () => {
      pushUndoSnapshot();
      audit.auto_optimize();
      syncAll();
    },
    onReset: () => {
      pushUndoSnapshot();
      audit.load_preset(currentPreset);
      syncAll();
    },
    onWalkPath: () => {
      if (!scene.isPovRunning()) {
        if (isCompare && compareSnapshot) {
          isCompare = false;
          audit.load_tiles(compareSnapshot);
          compareSnapshot = null;
          ui.setCompare(false);
          syncAll();
        }
        povSavedAfterTiles = new Uint8Array(audit.get_tiles());
      }
      if (!scene.walkSafePath()) {
        povSavedAfterTiles = null;
        ui.showToast('No walkable Bed-to-Bath path found — check doorway placement');
      }
    },
    onStopPov: () => {
      scene.stopPovWalkthrough();
    },
    onPovCompare: (mode) => {
      if (!povSavedAfterTiles) {
        povSavedAfterTiles = new Uint8Array(audit.get_tiles());
      }
      if (mode === 'before') {
        audit.load_tiles(stripInterventions(povSavedAfterTiles));
      } else {
        audit.load_tiles(povSavedAfterTiles);
      }
      syncAll();
      scene.refreshPovCallout();
    },
    onToggleCompare: (enabled) => {
      isCompare = enabled;
      if (enabled) {
        compareSnapshot = new Uint8Array(audit.get_tiles());
        audit.load_tiles(stripInterventions(compareSnapshot));
        syncAll();
      } else {
        if (compareSnapshot) {
          audit.load_tiles(compareSnapshot);
          compareSnapshot = null;
        }
        syncAll();
      }
    },
    onApplyScannedTiles: (tiles) => {
      pushUndoSnapshot();
      audit.load_tiles(tiles);
      syncAll();
    },
    onLoadFabGlb: async (slot, file) => {
      await scene.loadFabGlb(slot, file);
    },
    onClearFabGlb: (slot) => {
      scene.clearFabGlb(slot);
    },
    onCameraPreset: (preset) => {
      scene.setCameraPreset(preset);
    },
    onZoomChange: (distance) => {
      scene.setZoomDistance(distance);
    },
    onWaveDensityChange: (density) => {
      scene.setWaveDensity(density);
    },
    onFlowStepChange: (step: number) => {
      currentFlowStep = step;
      persistFlowStep(step);
    },
    onOpenChecklist: () => {
      openChecklistModal(audit, ui);
    },
    onCloseChecklist: () => {
      closeChecklistModal(ui);
    },
  });

  scene = new SafeStepScene(container, {
    onCellClick: (x, y) => {
      if (isCompare) {
        ui.showToast('Exit Compare mode to place fixes');
        return;
      }
      const prevTiles = new Uint8Array(audit.get_tiles());
      const changed = audit.apply_fix(x, y, activeTool);
      if (changed) {
        undoStack.push(prevTiles);
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        ui.setCanUndo(true);
        syncAll();
      } else {
        const spec = TOOLS.find((t) => t.id === activeTool);
        if (spec) {
          ui.showToast(`Invalid target: ${spec.targetDesc}`);
        }
      }
    },
    onCellPaint: (x, y) => {
      if (isCompare) {
        ui.showToast('Exit Compare mode to paint');
        return;
      }
      const prevTiles = new Uint8Array(audit.get_tiles());
      const changed = audit.paint_tile(x, y, activeBrush);
      if (changed) {
        undoStack.push(prevTiles);
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        ui.setCanUndo(true);
        syncAll();
      }
    },
    onCellHover: (info) => {
      ui.updateHoverTooltip(info);
    },
    onPovUpdate: (callout) => {
      ui.updatePovCallout(callout);
    },
    onPovEnd: () => {
      if (povSavedAfterTiles) {
        audit.load_tiles(povSavedAfterTiles);
        povSavedAfterTiles = null;
        syncAll();
      }
    },
    onContextLost: () => {
      ui.setWebglLost(true);
    },
    onContextRestored: () => {
      ui.setWebglLost(false);
      syncAll();
    },
  });

  scene.setNightMode(nightMode);
  scene.setOverlayMode(overlayMode, riskOverlay);
  ui.syncControlStates({
    preset: currentPreset,
    nightMode,
    usesWalker,
    trafficNoise,
    emergencyTest,
    overlayMode,
    heatmap: riskOverlay,
    canUndo: undoStack.length > 0,
    compare: isCompare,
  });

  function persistCurrent(): void {
    savePersistedState({
      tiles: Array.from(audit.get_tiles()),
      preset: currentPreset,
      night_mode: nightMode,
      uses_walker: usesWalker,
      traffic_noise: trafficNoise,
      emergency_test: emergencyTest,
      overlay_mode: overlayMode,
      risk_overlay: riskOverlay,
      flow_step: currentFlowStep,
    });
  }

  function persistFlowStep(step: number): void {
    savePersistedState({
      tiles: Array.from(audit.get_tiles()),
      preset: currentPreset,
      night_mode: nightMode,
      uses_walker: usesWalker,
      traffic_noise: trafficNoise,
      emergency_test: emergencyTest,
      overlay_mode: overlayMode,
      risk_overlay: riskOverlay,
      flow_step: step,
    });
  }

  function syncAll(): void {
    const tiles = audit.get_tiles();
    const risk = audit.get_risk();
    const lux = audit.get_lux();
    const db = audit.get_db_grid();
    const safePath = audit.compute_safe_path();
    const sumArr = audit.get_summary();

    let pathRiskSum = 0;
    const pathLen = Math.floor(safePath.length / 2);
    for (let i = 0; i < safePath.length; i += 2) {
      const idx = safePath[i + 1] * GRID_SIZE + safePath[i];
      pathRiskSum += risk[idx] ?? 0;
    }
    const avgPathRisk = pathLen > 0 ? pathRiskSum / pathLen : 80;

    scene.updateFromWasm(tiles, risk, lux, db, safePath, avgPathRisk);

    const summary: AuditSummary = {
      safetyScore: Math.round(sumArr[0] ?? 0),
      highRiskCount: Math.round(sumArr[1] ?? 0),
      totalCostInr: Math.round(sumArr[2] ?? 0),
      countMats: Math.round(sumArr[3] ?? 0),
      countRamps: Math.round(sumArr[4] ?? 0),
      countGrabBars: Math.round(sumArr[5] ?? 0),
      countLights: Math.round(sumArr[6] ?? 0),
      bedsideNoiseDb: sumArr[7] ?? 30,
      emergencyReachDb: sumArr[8] ?? 45,
      countCurtains: Math.round(sumArr[9] ?? 0),
    };
    ui.updateSummary(summary);
    persistCurrent();
  }

  // Initialize in Map step
  currentFlowStep = 0;
  persistFlowStep(0);

  // Set up flow step handlers after UI is ready
  ui.setFlowStep(currentFlowStep);
  syncAll();

  ui.playIntro(() => {
    scene.playIntroCamera();
  });

  window.addEventListener('beforeunload', () => {
    scene.disposeScene();
    audit.free();
  });
}

function openChecklistModal(_audit: any, ui: any): void {
  const s = ui.latestSummary;
  const items = [
    {
      name: 'Anti-Skid Mat',
      qty: s.countMats,
      unit: 350,
      checked: s.countMats > 0,
      url: 'https://www.amazon.in/s?k=anti+skid+bathroom+mat+elderly',
    },
    {
      name: 'Beveled Threshold Ramp',
      qty: s.countRamps,
      unit: 450,
      checked: s.countRamps > 0,
      url: 'https://www.amazon.in/s?k=rubber+door+threshold+ramp+wheelchair',
    },
    {
      name: 'Stainless Wall Grab Bar',
      qty: s.countGrabBars,
      unit: 800,
      checked: s.countGrabBars > 0,
      url: 'https://www.amazon.in/s?k=stainless+steel+bathroom+grab+bar+elderly',
    },
    {
      name: 'Motion Night Light',
      qty: s.countLights,
      unit: 250,
      checked: s.countLights > 0,
      url: 'https://www.amazon.in/s?k=motion+sensor+led+night+light+warm',
    },
    {
      name: 'Acoustic Curtain / Seal',
      qty: s.countCurtains,
      unit: 600,
      checked: s.countCurtains > 0,
      url: 'https://www.amazon.in/s?k=soundproof+door+seal+acoustic+curtain',
    },
  ];

  const renderBilling = () => {
    const modalSummaryEl = document.getElementById('modal-summary-bar')!;
    const modalTbodyEl = document.getElementById('checklist-tbody')!;
    const grandTotal = items.reduce((acc, it) => acc + (it.checked ? it.qty * it.unit : 0), 0);

    const summaryItems: Array<[string, string]> = [
      ['Safety: ', `${s.safetyScore}/100`],
      ['Bedside: ', `${Math.round(s.bedsideNoiseDb)} dB`],
      ['Total Budget: ', `₹${grandTotal.toLocaleString('en-IN')}`],
    ];
    modalSummaryEl.replaceChildren();
    for (const [label, value] of summaryItems) {
      const span = document.createElement('span');
      span.textContent = label;
      const strong = document.createElement('strong');
      strong.textContent = value;
      span.appendChild(strong);
      modalSummaryEl.appendChild(span);
    }

    modalTbodyEl.replaceChildren();
    for (const item of items) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      td.style.padding = '0';
      td.style.border = 'none';

      const row = document.createElement('div');
      row.className = 'checklist-dot-row';

      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = `bill-check${item.checked ? ' active' : ''}`;
      checkBtn.textContent = item.checked ? '✓' : '';
      checkBtn.setAttribute('aria-pressed', String(item.checked));
      checkBtn.addEventListener('click', () => {
        item.checked = !item.checked;
        if (item.checked && item.qty === 0) item.qty = 1;
        renderBilling();
      });

      const nameEl = document.createElement('span');
      nameEl.className = 'bill-name';
      nameEl.textContent = item.name;

      const leader = document.createElement('span');
      leader.className = 'checklist-dot-leader';

      const priceEl = document.createElement('span');
      priceEl.className = 'bill-price';
      priceEl.textContent = `₹${(item.qty * item.unit).toLocaleString('en-IN')}`;

      const stepper = document.createElement('div');
      stepper.className = 'bill-stepper';
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.textContent = '−';
      minus.addEventListener('click', () => {
        if (item.qty > 0) item.qty--;
        if (item.qty === 0) item.checked = false;
        renderBilling();
      });
      const qtyVal = document.createElement('span');
      qtyVal.textContent = String(item.qty);
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.addEventListener('click', () => {
        item.qty++;
        item.checked = true;
        renderBilling();
      });
      stepper.append(minus, qtyVal, plus);

      const shopLink = document.createElement('a');
      shopLink.href = item.url;
      shopLink.target = '_blank';
      shopLink.rel = 'noopener noreferrer';
      shopLink.className = 'bill-shop-link';
      shopLink.textContent = 'Best Price ↗';
      shopLink.title = `Search best price for ${item.name} online`;

      row.append(checkBtn, nameEl, leader, priceEl, stepper, shopLink);
      td.appendChild(row);
      tr.appendChild(td);
      modalTbodyEl.appendChild(tr);
    }
  };

  renderBilling();
  const modalEl = document.getElementById('checklist-modal')!;
  modalEl.classList.add('open');
  modalEl.setAttribute('aria-hidden', 'false');
}

function closeChecklistModal(_ui: any): void {
  const modalEl = document.getElementById('checklist-modal')!;
  modalEl.classList.remove('open');
  modalEl.setAttribute('aria-hidden', 'true');
}

bootstrap().catch((err) => {
  console.error('SafeStep 3D initialization error:', err);
  const msg = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ''}` : String(err);
  const el = document.createElement('pre');
  el.id = 'crash-fallback';
  el.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#070b12;color:#fca5a5;padding:24px;white-space:pre-wrap;font-size:13px;';
  el.textContent = msg;
  document.body.appendChild(el);
});