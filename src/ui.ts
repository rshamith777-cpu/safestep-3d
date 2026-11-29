import gsap from 'gsap';
import { FabSlot, PovCallout } from './scene';
import { imageSourceToBlueprint, renderBlueprintPreview } from './scanner';
import {
  AppMode,
  AuditSummary,
  BRUSH_TOOLS,
  BrushId,
  getRecommendedFix,
  HoverCellInfo,
  OverlayMode,
  TILE_LABELS,
  TOOLS,
  TileType,
  ToolId,
} from './types';

export interface UIHandlers {
  onSelectTool: (tool: ToolId) => void;
  onSelectBrush: (brush: BrushId) => void;
  onModeChange: (mode: AppMode) => void;
  onPresetChange: (preset: number) => void;
  onOverlayChange: (mode: OverlayMode) => void;
  onToggleNight: (enabled: boolean) => void;
  onToggleWalker: (enabled: boolean) => void;
  onToggleTraffic: (enabled: boolean) => void;
  onToggleEmergency: (enabled: boolean) => void;
  onToggleHeatmap: (enabled: boolean) => void;
  onGenerateRoom: (bedW: number, bathSide: number, doorY: number) => void;
  onUndo: () => void;
  onOptimize: () => void;
  onReset: () => void;
  onWalkPath: () => void;
  onStopPov: () => void;
  onPovCompare: (mode: 'before' | 'after') => void;
  onToggleCompare: (enabled: boolean) => void;
  onApplyScannedTiles: (tiles: Uint8Array) => void;
  onLoadFabGlb: (slot: FabSlot, file: File) => Promise<void>;
  onClearFabGlb: (slot: FabSlot) => void;
  onCameraPreset: (preset: 'iso' | 'top' | 'front') => void;
  onZoomChange: (distance: number) => void;
  onWaveDensityChange: (density: number) => void;
  onFlowStepChange: (step: number) => void;
  onOpenChecklist: () => void;
  onCloseChecklist: () => void;
}

export class SafeStepUI {
  private scoreEl = document.getElementById('hud-score')!;
  private risksEl = document.getElementById('hud-risks')!;
  private costEl = document.getElementById('hud-cost')!;
  private dbEl = document.getElementById('hud-db')!;
  private callStatusEl = document.getElementById('hud-call-status')!;

  private tooltipEl = document.getElementById('cell-tooltip')!;
  private ttSurfaceEl = document.getElementById('tt-surface')!;
  private ttRiskBadgeEl = document.getElementById('tt-risk-badge')!;
  private ttCoordsEl = document.getElementById('tt-coords')!;
  private ttLuxEl = document.getElementById('tt-lux')!;
  private ttDbEl = document.getElementById('tt-db')!;
  private ttRiskEl = document.getElementById('tt-risk')!;
  private ttFixEl = document.getElementById('tt-fix')!;

  private toastEl = document.getElementById('toast')!;
  private modalEl = document.getElementById('checklist-modal')!;
  private modalSummaryEl = document.getElementById('modal-summary-bar')!;
  private modalTbodyEl = document.getElementById('checklist-tbody')!;
  private helpModalEl = document.getElementById('help-modal')!;
  private undoBtn = document.getElementById('btn-undo') as HTMLButtonElement;
  private webglBannerEl = document.getElementById('webgl-lost-banner')!;
  private hintEl = document.getElementById('onboarding-hint')!;
  private hintTextEl = document.getElementById('hint-text')!;

  private dockAuditView = document.getElementById('dock-audit-view')!;
  private dockMapView = document.getElementById('dock-map-view')!;
  private modeAuditBtn = document.getElementById('mode-audit') as HTMLButtonElement;
  private modeMapBtn = document.getElementById('mode-map') as HTMLButtonElement;

  private gaugeProgressEl = document.getElementById('gauge-progress')! as unknown as SVGElement;
  private gaugeValueEl = document.getElementById('gauge-value')!;

  private walkPathBtn = document.getElementById('btn-walk-path') as HTMLButtonElement;
  private compareBtn = document.getElementById('btn-compare') as HTMLButtonElement;

  private activeTool: ToolId = TOOLS[0].id;
  private activeBrush: BrushId = BRUSH_TOOLS[0].id;
  private currentMode: AppMode = 'audit';
  private latestSummary: AuditSummary = {
    safetyScore: 0,
    highRiskCount: 0,
    totalCostInr: 0,
    countMats: 0,
    countRamps: 0,
    countGrabBars: 0,
    countLights: 0,
    bedsideNoiseDb: 30,
    emergencyReachDb: 45,
    countCurtains: 0,
  };

  private animScore = { val: 0 };
  private animCost = { val: 0 };
  private animGauge = { val: 0 };
  private toastTimer = 0;
  private currentFlowStep = 0;

  constructor(private handlers: UIHandlers) {
    this.renderToolButtons();
    this.renderBrushButtons();
    this.bindEvents();
  }

  public playIntro(onReady: () => void): void {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const loader = document.getElementById('loader')!;
    const counter = document.getElementById('loader-counter')!;
    const bar = document.getElementById('loader-bar')!;
    const hudTop = document.getElementById('hud-top')!;
    const hudBottom = document.getElementById('hud-bottom')!;
    const videoCanvas = document.getElementById('loader-video-canvas') as HTMLCanvasElement | null;

    let loaderRaf = 0;
    if (videoCanvas && !prefersReduced) {
      const ctx = videoCanvas.getContext('2d');
      const resizeCanvas = () => {
        videoCanvas.width = window.innerWidth;
        videoCanvas.height = window.innerHeight;
      };
      resizeCanvas();
      const start = performance.now();
      const motes = Array.from({ length: 48 }, (_, i) => ({
        x: ((i * 73) % 100) / 100,
        y: ((i * 37) % 100) / 100,
        r: 1 + (i % 3) * 0.9,
        sp: 0.015 + (i % 5) * 0.006,
      }));
      const drawFilm = (now: number) => {
        if (!ctx) return;
        const t = (now - start) * 0.001;
        const w = videoCanvas.width;
        const h = videoCanvas.height;
        ctx.clearRect(0, 0, w, h);

        // Sweeping volumetric architectural light beams
        const beamX = w * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(t * 0.9)));
        const grad = ctx.createRadialGradient(beamX, h * 0.42, 20, beamX, h * 0.42, w * 0.55);
        grad.addColorStop(0, 'rgba(251, 191, 36, 0.16)');
        grad.addColorStop(0.45, 'rgba(16, 185, 129, 0.09)');
        grad.addColorStop(1, 'rgba(5, 8, 15, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        // Subtle architectural floorplan perspective lines
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.lineWidth = 1;
        for (let g = -6; g <= 6; g++) {
          ctx.beginPath();
          ctx.moveTo(w * 0.5 + g * 90, h);
          ctx.lineTo(w * 0.5 + g * 28, h * 0.38);
          ctx.stroke();
        }

        // Floating dust motes
        ctx.fillStyle = 'rgba(253, 230, 138, 0.55)';
        for (const m of motes) {
          const mx = (m.x * w + t * 18) % w;
          const my = ((m.y - t * m.sp) % 1 + 1) % 1 * h;
          ctx.beginPath();
          ctx.arc(mx, my, m.r, 0, Math.PI * 2);
          ctx.fill();
        }
        loaderRaf = requestAnimationFrame(drawFilm);
      };
      loaderRaf = requestAnimationFrame(drawFilm);
    }

    let finished = false;
    const finishLoader = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(loaderRaf);
      loader.style.display = 'none';
      gsap.set([hudTop, hudBottom], { opacity: 1, clearProps: 'transform' });
      onReady();
    };

    window.setTimeout(finishLoader, 2400);

    if (prefersReduced) {
      finishLoader();
      return;
    }

    gsap.set([hudTop, hudBottom], { opacity: 0, y: 18 });

    const progress = { pct: 0 };
    const tl = gsap.timeline();
    tl.to(progress, {
      pct: 100,
      duration: 1.15,
      ease: 'power2.out',
      onUpdate: () => {
        const p = Math.round(progress.pct);
        counter.textContent = `${p}%`;
        bar.style.width = `${p}%`;
      },
    })
      .to(loader, {
        opacity: 0,
        duration: 0.55,
        ease: 'power2.inOut',
        onComplete: finishLoader,
      })
      .to(hudTop, { opacity: 1, y: 0, duration: 0.55, ease: 'power3.out' }, '-=0.25')
      .to(hudBottom, { opacity: 1, y: 0, duration: 0.55, ease: 'power3.out' }, '-=0.45');
  }

  private renderToolButtons(): void {
    const container = document.getElementById('tool-buttons')!;
    container.replaceChildren();

    TOOLS.forEach((tool, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tool-btn${tool.id === this.activeTool ? ' active' : ''}`;
      btn.dataset.toolId = String(tool.id);
      btn.title = `${tool.targetDesc} (Key ${idx + 1})`;
      btn.setAttribute('aria-pressed', String(tool.id === this.activeTool));

      const icon = document.createElement('span');
      icon.className = 'tool-icon';
      icon.innerHTML = this.getToolIcon(tool.id, tool.accent);

      const nameSpan = document.createElement('span');
      nameSpan.className = 'tool-name';
      nameSpan.textContent = tool.shortName;

      const priceSpan = document.createElement('span');
      priceSpan.className = 'tool-price';
      priceSpan.textContent = `₹${tool.priceInr}`;

      btn.append(icon, nameSpan, priceSpan);
      btn.addEventListener('click', () => this.selectTool(tool.id));
      container.appendChild(btn);
    });
  }

  private getToolIcon(toolId: ToolId, accent: string): string {
    const stroke = accent;
    switch (toolId) {
      case TileType.AntiSkidMat:
        return `<svg class="tool-icon-svg" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h12l-2-6H4z"/><path d="M7 10v-4M9 10v-4"/></svg>`;
      case TileType.BeveledRamp:
        return `<svg class="tool-icon-svg" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h10L13 4H3z"/><path d="M8 4v8"/></svg>`;
      case TileType.GrabBarWall:
        return `<svg class="tool-icon-svg" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h8M12 12H4M8 4v8M8 12l-2 2"/></svg>`;
      case TileType.MotionNightLight:
        return `<svg class="tool-icon-svg" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="6" r="3"/><path d="M8 9v4M5 3l3 3M11 3l-3 3"/></svg>`;
      case TileType.AcousticCurtain:
        return `<svg class="tool-icon-svg" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v8M8 4v8M12 4v8M6 12l-2 2M10 12l2 2"/></svg>`;
      default:
        return `<svg class="tool-icon-svg" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="3"/></svg>`;
    }
  }

  private renderBrushButtons(): void {
    const container = document.getElementById('brush-buttons')!;
    const brushSelect = document.getElementById('map-brush-select') as HTMLSelectElement | null;
    const brushHint = document.getElementById('map-brush-hint');
    container.replaceChildren();
    if (brushSelect) brushSelect.replaceChildren();

    for (const brush of BRUSH_TOOLS) {
      if (brushSelect) {
        const opt = document.createElement('option');
        opt.value = String(brush.id);
        opt.textContent = brush.label;
        brushSelect.appendChild(opt);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tool-btn${brush.id === this.activeBrush ? ' active' : ''}`;
      btn.dataset.brushId = String(brush.id);
      btn.title = brush.hint;
      btn.setAttribute('aria-pressed', String(brush.id === this.activeBrush));

      const nameSpan = document.createElement('span');
      nameSpan.className = 'tool-name';
      nameSpan.textContent = brush.label;

      btn.appendChild(nameSpan);
      btn.addEventListener('click', () => this.selectBrush(brush.id));
      container.appendChild(btn);
    }

    if (brushSelect) {
      brushSelect.value = String(this.activeBrush);
      brushSelect.addEventListener('change', () => {
        this.selectBrush(Number(brushSelect.value) as BrushId);
      });
    }
    const initial = BRUSH_TOOLS.find((b) => b.id === this.activeBrush);
    if (brushHint && initial) {
      brushHint.textContent = initial.hint;
    }
  }

  private selectTool(toolId: ToolId): void {
    const tool = TOOLS.find((t) => t.id === toolId);
    if (!tool) return;
    this.activeTool = toolId;

    const container = document.getElementById('tool-buttons')!;
    container.querySelectorAll('.tool-btn').forEach((el) => {
      const isMatch = (el as HTMLElement).dataset.toolId === String(toolId);
      el.classList.toggle('active', isMatch);
      el.setAttribute('aria-pressed', String(isMatch));
    });

    this.handlers.onSelectTool(toolId);
    this.showToast(`Selected: ${tool.name} — ${tool.targetDesc}`);
  }

  private selectBrush(brushId: BrushId): void {
    const brush = BRUSH_TOOLS.find((b) => b.id === brushId);
    if (!brush) return;
    this.activeBrush = brushId;

    const container = document.getElementById('brush-buttons')!;
    container.querySelectorAll('.tool-btn').forEach((el) => {
      const isMatch = (el as HTMLElement).dataset.brushId === String(brushId);
      el.classList.toggle('active', isMatch);
      el.setAttribute('aria-pressed', String(isMatch));
    });

    const brushSelect = document.getElementById('map-brush-select') as HTMLSelectElement | null;
    if (brushSelect) brushSelect.value = String(brushId);
    const brushHint = document.getElementById('map-brush-hint');
    if (brushHint) brushHint.textContent = brush.hint;

    this.handlers.onSelectBrush(brushId);
    this.showToast(`Brush: ${brush.label} — ${brush.hint}`);
  }

  public setWorkspaceMode(mode: AppMode): void {
    this.currentMode = mode;
    const isMap = mode === 'map';
    this.modeAuditBtn.classList.toggle('active', !isMap);
    this.modeAuditBtn.setAttribute('aria-pressed', String(!isMap));
    this.modeMapBtn.classList.toggle('active', isMap);
    this.modeMapBtn.setAttribute('aria-pressed', String(isMap));

    const brandSub = document.getElementById('brand-mode-sub');
    if (brandSub) {
      brandSub.textContent = isMap ? 'Map My Room & Acoustic Map' : 'Main 3D Safety Audit';
    }
    const islandTab = document.querySelector('.island-tab');
    if (islandTab) {
      islandTab.textContent = isMap ? 'MAP MY ROOM' : 'SAFESTEP 3D';
    }

    this.dockAuditView.classList.toggle('hidden', isMap);
    this.dockMapView.classList.toggle('hidden', !isMap);
    document.getElementById('map-dimension-bar')?.classList.toggle('hidden', !isMap);

    const activeDock = isMap ? this.dockMapView : this.dockAuditView;
    gsap.fromTo(
      activeDock,
      { opacity: 0, x: -10 },
      { opacity: 1, x: 0, duration: 0.28, ease: 'power2.out', clearProps: 'transform' }
    );

    this.hintTextEl.textContent = isMap
      ? 'Click and drag on the grid to paint walls, floors, doors & street windows • Press M to return'
      : 'Click glowing red tiles to install fixes • Press M to Map My Room • ? for shortcuts';
    this.handlers.onModeChange(mode);
  }

  private bindEvents(): void {
    this.modeAuditBtn.addEventListener('click', () => this.setWorkspaceMode('audit'));
    this.modeMapBtn.addEventListener('click', () => this.setWorkspaceMode('map'));
    document.getElementById('btn-done-mapping')!.addEventListener('click', () => {
      this.setWorkspaceMode('audit');
    });

    const bedWInput = document.getElementById('map-bed-w') as HTMLInputElement;
    const bedWVal = document.getElementById('map-bed-w-val')!;
    bedWInput.addEventListener('input', () => {
      bedWVal.textContent = bedWInput.value;
    });

    const doorYInput = document.getElementById('map-door-y') as HTMLInputElement;
    const doorYVal = document.getElementById('map-door-y-val')!;
    doorYInput.addEventListener('input', () => {
      doorYVal.textContent = doorYInput.value;
    });

    const waveDensityInput = document.getElementById('map-wave-density') as HTMLInputElement | null;
    if (waveDensityInput) {
      waveDensityInput.addEventListener('input', () => {
        this.handlers.onWaveDensityChange(Number(waveDensityInput.value));
      });
    }

    document.getElementById('btn-generate-room')!.addEventListener('click', () => {
      const bathSide = Number((document.getElementById('map-bath-side') as HTMLSelectElement).value);
      const bedW = Number(bedWInput.value);
      const doorY = Number(doorYInput.value);
      this.handlers.onGenerateRoom(bedW, bathSide, doorY);
      this.showToast('Generated custom room & washroom blueprint');
    });

    // Quick 1-click room layout templates & dropdown in Map Room sidebar
    const bathSideSelect = document.getElementById('map-bath-side') as HTMLSelectElement;
    const layoutSelect = document.getElementById('map-layout-select') as HTMLSelectElement | null;
    const applyLayoutTemplate = (tpl: string) => {
      let bedW = 15;
      let bathSide = 0;
      let doorY = 11;
      let label = 'Applied 12×14 ft Standard Room';
      if (tpl === 'compact') {
        bedW = 12;
        doorY = 10;
        label = 'Applied 10×10 ft Compact Room';
      } else if (tpl === 'leftbath') {
        bathSide = 1;
        label = 'Applied Left-Side Washroom Layout';
      } else if (tpl === 'master') {
        bedW = 17;
        doorY = 12;
        label = 'Applied 14×16 ft Master + Wide Bath';
      }
      bathSideSelect.value = String(bathSide);
      bedWInput.value = String(bedW);
      bedWVal.textContent = String(bedW);
      doorYInput.value = String(doorY);
      doorYVal.textContent = String(doorY);
      if (layoutSelect) layoutSelect.value = tpl;
      this.handlers.onGenerateRoom(bedW, bathSide, doorY);
      this.showToast(label);
    };

    layoutSelect?.addEventListener('change', () => {
      applyLayoutTemplate(layoutSelect.value);
    });

    document.querySelectorAll('.tpl-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = (btn as HTMLElement).dataset.tpl ?? 'standard';
        applyLayoutTemplate(tpl);
      });
    });

    const presetSelect = document.getElementById('preset-select') as HTMLSelectElement;
    presetSelect.addEventListener('change', () => {
      this.handlers.onPresetChange(Number(presetSelect.value));
    });

    const overlaySelect = document.getElementById('overlay-select') as HTMLSelectElement;
    overlaySelect.addEventListener('change', () => {
      this.handlers.onOverlayChange(overlaySelect.value as OverlayMode);
    });

    const nightBtn = document.getElementById('toggle-night') as HTMLButtonElement;
    const toggleNight = () => {
      const next = !nightBtn.classList.contains('active');
      this.applyNightTheme(next);
      this.handlers.onToggleNight(next);
    };
    nightBtn.addEventListener('click', toggleNight);

    const walkerBtn = document.getElementById('toggle-walker') as HTMLButtonElement;
    walkerBtn.addEventListener('click', () => {
      const next = !walkerBtn.classList.contains('active');
      walkerBtn.classList.toggle('active', next);
      walkerBtn.setAttribute('aria-pressed', String(next));
      this.handlers.onToggleWalker(next);
    });

    const trafficBtn = document.getElementById('toggle-traffic') as HTMLButtonElement;
    trafficBtn.addEventListener('click', () => {
      const next = !trafficBtn.classList.contains('active');
      trafficBtn.classList.toggle('active', next);
      trafficBtn.setAttribute('aria-pressed', String(next));
      this.handlers.onToggleTraffic(next);
    });

    const emergencyBtn = document.getElementById('toggle-emergency') as HTMLButtonElement;
    emergencyBtn.addEventListener('click', () => {
      const next = !emergencyBtn.classList.contains('active');
      emergencyBtn.classList.toggle('active', next);
      emergencyBtn.setAttribute('aria-pressed', String(next));
      this.handlers.onToggleEmergency(next);
    });

    const heatmapBtn = document.getElementById('toggle-heatmap') as HTMLButtonElement;
    const toggleHeatmap = () => {
      const next = !heatmapBtn.classList.contains('active');
      heatmapBtn.classList.toggle('active', next);
      heatmapBtn.setAttribute('aria-pressed', String(next));
      this.handlers.onToggleHeatmap(next);
    };
    heatmapBtn.addEventListener('click', toggleHeatmap);

    this.undoBtn.addEventListener('click', () => this.handlers.onUndo());

    document.getElementById('btn-optimize')!.addEventListener('click', () => {
      this.handlers.onOptimize();
      this.showToast('Room auto-optimized for falls, 2 AM light & street noise');
    });

    this.walkPathBtn.addEventListener('click', () => {
      this.handlers.onWalkPath();
      this.showToast('Camera walking the safest path…');
    });

    this.compareBtn.addEventListener('click', () => {
      const next = !this.compareBtn.classList.contains('active');
      this.setCompare(next);
      this.handlers.onToggleCompare(next);
      this.showToast(next ? 'Before state loaded' : 'After state restored');
    });

    document.getElementById('btn-reset')!.addEventListener('click', () => {
      this.handlers.onReset();
      this.showToast('Layout reset to selected preset');
    });

    document.getElementById('btn-checklist')!.addEventListener('click', () => {
      this.openChecklistModal();
    });

    document.getElementById('modal-close')!.addEventListener('click', () => {
      this.closeChecklistModal();
    });

    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.closeChecklistModal();
    });

    document.getElementById('btn-help')!.addEventListener('click', () => {
      this.openHelpModal();
    });

    document.getElementById('help-modal-close')!.addEventListener('click', () => {
      this.closeHelpModal();
    });

    this.helpModalEl.addEventListener('click', (e) => {
      if (e.target === this.helpModalEl) this.closeHelpModal();
    });

    document.getElementById('hint-dismiss')!.addEventListener('click', () => {
      this.hintEl.classList.add('hidden');
    });

    document.getElementById('btn-copy-whatsapp')!.addEventListener('click', () => {
      const text = this.buildChecklistText();
      navigator.clipboard.writeText(text).then(() => {
        this.showToast('Checklist copied for WhatsApp!');
      });
    });

    document.getElementById('btn-print')!.addEventListener('click', () => {
      window.print();
    });

    const zoomSlider = document.getElementById('zoom-slider') as HTMLInputElement | null;
    if (zoomSlider) {
      zoomSlider.addEventListener('input', () => {
        this.handlers.onZoomChange(Number(zoomSlider.value));
      });
    }

    // Controls Popover Toggle
    const controlsBtn = document.getElementById('btn-controls');
    const controlsPopover = document.getElementById('controls-popover');
    if (controlsBtn && controlsPopover) {
      controlsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = controlsPopover.classList.toggle('hidden');
        controlsBtn.setAttribute('aria-expanded', String(!isHidden));
      });
      document.addEventListener('click', (e) => {
        if (!controlsPopover.contains(e.target as Node) && e.target !== controlsBtn) {
          controlsPopover.classList.add('hidden');
          controlsBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }

    // Top-Right ViewCube Quick-Snap
    const viewCube = document.getElementById('view-cube');
    if (viewCube) {
      viewCube.querySelectorAll('.vc-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = (btn as HTMLElement).dataset.vc as 'iso' | 'top' | 'front';
          viewCube.querySelectorAll('.vc-btn').forEach((b) => b.classList.toggle('active', b === btn));
          this.handlers.onCameraPreset(preset);
        });
      });
    }

    // POV Callout Exit & Before/After Toggle
    document.getElementById('btn-stop-pov')!.addEventListener('click', () => {
      this.handlers.onStopPov();
    });

    const povBeforeBtn = document.getElementById('pov-btn-before');
    const povAfterBtn = document.getElementById('pov-btn-after');
    if (povBeforeBtn && povAfterBtn) {
      povBeforeBtn.addEventListener('click', () => {
        povBeforeBtn.classList.add('active');
        povAfterBtn.classList.remove('active');
        this.handlers.onPovCompare('before');
      });
      povAfterBtn.addEventListener('click', () => {
        povAfterBtn.classList.add('active');
        povBeforeBtn.classList.remove('active');
        this.handlers.onPovCompare('after');
      });
    }

    // Camera Room Scanner Modal
    const scannerModal = document.getElementById('scanner-modal')!;
    const scannerVideo = document.getElementById('scanner-video') as HTMLVideoElement;
    const scannerImg = document.getElementById('scanner-preview-img') as HTMLImageElement;
    const scannerStatus = document.getElementById('scanner-status')!;
    const scannerFile = document.getElementById('scanner-file-input') as HTMLInputElement;
    const scannerPreviewCanvas = document.getElementById('scanner-preview-grid') as HTMLCanvasElement | null;
    const scannerSensInput = document.getElementById('scanner-sensitivity') as HTMLInputElement | null;
    let activeStream: MediaStream | null = null;
    let usingUploadedPhoto = false;
    let previewTimer = 0;

    const refreshBlueprintPreview = () => {
      if (!scannerPreviewCanvas) return;
      const bathSide = Number((document.getElementById('map-bath-side') as HTMLSelectElement).value);
      const sensitivity = scannerSensInput ? Number(scannerSensInput.value) : 1.0;
      const source = usingUploadedPhoto ? scannerImg : scannerVideo;
      if (usingUploadedPhoto && (!scannerImg.complete || scannerImg.naturalWidth === 0)) return;
      if (!usingUploadedPhoto && scannerVideo.readyState < 2) return;
      const mapped = imageSourceToBlueprint(source, { bathSide, sensitivity });
      renderBlueprintPreview(scannerPreviewCanvas, mapped);
    };

    const stopCameraStream = () => {
      window.clearInterval(previewTimer);
      if (activeStream) {
        activeStream.getTracks().forEach((tr) => tr.stop());
        activeStream = null;
      }
      scannerVideo.srcObject = null;
    };

    const closeScanner = () => {
      stopCameraStream();
      scannerModal.classList.remove('open');
      scannerModal.setAttribute('aria-hidden', 'true');
    };

    const openScanner = async () => {
      usingUploadedPhoto = false;
      scannerImg.classList.add('hidden');
      scannerVideo.classList.remove('hidden');
      scannerModal.classList.add('open');
      scannerModal.setAttribute('aria-hidden', 'false');
      scannerStatus.textContent = 'Requesting camera access…';

      if (!navigator.mediaDevices?.getUserMedia) {
        scannerStatus.textContent = 'Camera unavailable — use "Upload Photo" below';
        return;
      }

      try {
        activeStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        scannerVideo.srcObject = activeStream;
        scannerStatus.textContent = 'Live camera ready — align room & click Capture';
        previewTimer = window.setInterval(refreshBlueprintPreview, 450);
      } catch {
        scannerStatus.textContent = 'Camera blocked/not found — click "Upload Photo"';
      }
    };

    document.getElementById('btn-camera-scan')!.addEventListener('click', () => {
      void openScanner();
    });
    document.getElementById('scanner-close')!.addEventListener('click', closeScanner);
    scannerModal.addEventListener('click', (e) => {
      if (e.target === scannerModal) closeScanner();
    });
    scannerSensInput?.addEventListener('input', refreshBlueprintPreview);

    scannerFile.addEventListener('change', () => {
      const file = scannerFile.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          stopCameraStream();
          scannerImg.onload = () => refreshBlueprintPreview();
          scannerImg.src = reader.result;
          scannerImg.classList.remove('hidden');
          scannerVideo.classList.add('hidden');
          usingUploadedPhoto = true;
          scannerStatus.textContent = 'Photo loaded — click "Capture & Map to 3D"';
        }
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('btn-capture-scan')!.addEventListener('click', () => {
      const bathSide = Number((document.getElementById('map-bath-side') as HTMLSelectElement).value);
      const sensitivity = scannerSensInput ? Number(scannerSensInput.value) : 1.0;
      const source = usingUploadedPhoto ? scannerImg : scannerVideo;
      if (usingUploadedPhoto && !scannerImg.complete) {
        this.showToast('Wait for photo to finish loading');
        return;
      }
      if (!usingUploadedPhoto && scannerVideo.readyState < 2) {
        this.showToast('Camera not ready yet — or upload a room photo');
        return;
      }
      const mapped = imageSourceToBlueprint(source, { bathSide, sensitivity });
      this.handlers.onApplyScannedTiles(mapped);
      closeScanner();
      this.showToast('Room mapped to live 3D model! Refine with brushes or switch to Audit.');
    });

    // Fab / Unreal Engine .GLB Importer Modal
    const fabModal = document.getElementById('fab-modal')!;
    const fabSlotSelect = document.getElementById('fab-slot-select') as HTMLSelectElement;
    const fabFileInput = document.getElementById('fab-file-input') as HTMLInputElement;
    const closeFab = () => {
      fabModal.classList.remove('open');
      fabModal.setAttribute('aria-hidden', 'true');
    };

    document.getElementById('btn-fab-import')!.addEventListener('click', () => {
      fabModal.classList.add('open');
      fabModal.setAttribute('aria-hidden', 'false');
    });
    document.getElementById('fab-close')!.addEventListener('click', closeFab);
    fabModal.addEventListener('click', (e) => {
      if (e.target === fabModal) closeFab();
    });
    document.getElementById('btn-fab-reset')!.addEventListener('click', () => {
      const slot = fabSlotSelect.value as FabSlot;
      this.handlers.onClearFabGlb(slot);
      this.showToast(`Reset ${slot} slot to built-in lightweight model`);
    });
    fabFileInput.addEventListener('change', () => {
      const file = fabFileInput.files?.[0];
      if (!file) return;
      const slot = fabSlotSelect.value as FabSlot;
      this.handlers
        .onLoadFabGlb(slot, file)
        .then(() => {
          closeFab();
          this.showToast(`Loaded Fab .GLB (${file.name}) into ${slot} slot!`);
        })
        .catch(() => {
          this.showToast('Could not parse .GLB/.GLTF file — ensure it is a valid glTF 2.0 binary');
        });
      fabFileInput.value = '';
    });

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        this.handlers.onUndo();
        return;
      }

      if (e.key === 'Escape') {
        this.closeChecklistModal();
        this.closeHelpModal();
        closeScanner();
        this.handlers.onStopPov();
        return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        if (this.helpModalEl.classList.contains('open')) {
          this.closeHelpModal();
        } else {
          this.openHelpModal();
        }
        return;
      }

      if (e.key.toLowerCase() === 'm') {
        this.setWorkspaceMode(this.currentMode === 'audit' ? 'map' : 'audit');
        return;
      }

      if (e.key.toLowerCase() === 'p') {
        this.handlers.onWalkPath();
        return;
      }

      const keyNum = Number(e.key);
      if (this.currentMode === 'audit' && keyNum >= 1 && keyNum <= TOOLS.length) {
        this.selectTool(TOOLS[keyNum - 1].id);
        return;
      }

      if (e.key.toLowerCase() === 'n') {
        toggleNight();
        return;
      }

      if (e.key.toLowerCase() === 'h') {
        toggleHeatmap();
      }
    });
  }

  public updatePovCallout(callout: PovCallout | null): void {
    const el = document.getElementById('pov-callout')!;
    const reticle = document.getElementById('pov-reticle');
    if (!callout || !callout.active) {
      el.classList.add('hidden');
      reticle?.classList.add('hidden');
      document.body.classList.remove('pov-active');
      document.getElementById('pov-btn-after')?.classList.add('active');
      document.getElementById('pov-btn-before')?.classList.remove('active');
      return;
    }
    document.body.classList.add('pov-active');
    el.classList.remove('hidden');
    reticle?.classList.remove('hidden');
    const badge = document.getElementById('pov-badge')!;
    badge.textContent = callout.badge;
    badge.className = `pov-badge ${callout.tone}`;
    const rangeEl = document.getElementById('pov-range-text');
    if (rangeEl) {
      const remMeters = Math.max(0.4, (1 - callout.progress) * 4.2).toFixed(1);
      rangeEl.textContent = `RANGE: ${remMeters}m`;
    }
    document.getElementById('pov-title')!.textContent = callout.title;
    document.getElementById('pov-detail')!.textContent = callout.detail;
    (document.getElementById('pov-progress-bar') as HTMLElement).style.width = `${Math.round(
      callout.progress * 100
    )}%`;
  }

  public applyNightTheme(enabled: boolean): void {
    const nightBtn = document.getElementById('toggle-night') as HTMLButtonElement;
    nightBtn.classList.toggle('active', enabled);
    nightBtn.setAttribute('aria-pressed', String(enabled));
    document.body.classList.toggle('theme-night', enabled);
    document.body.classList.toggle('theme-day', !enabled);
  }

  public syncControlStates(opts: {
    preset: number;
    nightMode: boolean;
    usesWalker: boolean;
    trafficNoise: boolean;
    emergencyTest: boolean;
    overlayMode: OverlayMode;
    heatmap: boolean;
    canUndo: boolean;
    compare: boolean;
  }): void {
    (document.getElementById('preset-select') as HTMLSelectElement).value = String(opts.preset);
    (document.getElementById('overlay-select') as HTMLSelectElement).value = opts.overlayMode;
    this.applyNightTheme(opts.nightMode);

    const setToggle = (id: string, active: boolean) => {
      const el = document.getElementById(id) as HTMLButtonElement;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', String(active));
    };
    setToggle('toggle-walker', opts.usesWalker);
    setToggle('toggle-traffic', opts.trafficNoise);
    setToggle('toggle-emergency', opts.emergencyTest);
    setToggle('toggle-heatmap', opts.heatmap);
    this.setCompare(opts.compare);

    this.undoBtn.disabled = !opts.canUndo;
  }

  public setCanUndo(canUndo: boolean): void {
    this.undoBtn.disabled = !canUndo;
  }

  public setFlowStep(step: number): void {
    this.currentFlowStep = step;
    this.handlers.onFlowStepChange?.(step);
  }

  public getFlowStep(): number {
    return this.currentFlowStep;
  }

  public setCompare(enabled: boolean): void {
    this.compareBtn.classList.toggle('active', enabled);
    this.compareBtn.setAttribute('aria-pressed', String(enabled));
    this.compareBtn.textContent = enabled ? 'After' : 'Compare';
  }

  public setWebglLost(lost: boolean): void {
    this.webglBannerEl.classList.toggle('visible', lost);
    this.webglBannerEl.setAttribute('aria-hidden', String(!lost));
  }

  public updateSummary(summary: AuditSummary): void {
    this.latestSummary = summary;

    gsap.to(this.animScore, {
      val: summary.safetyScore,
      duration: 0.45,
      ease: 'power2.out',
      onUpdate: () => {
        this.scoreEl.textContent = `${Math.round(this.animScore.val)}/100`;
      },
    });

    this.risksEl.textContent = String(summary.highRiskCount);

    const dbVal = Math.round(summary.bedsideNoiseDb);
    const dbLabel = dbVal < 42 ? 'Quiet' : dbVal <= 58 ? 'Mod' : 'Loud';
    this.dbEl.textContent = `${dbVal} dB ${dbLabel}`;
    this.dbEl.classList.toggle('loud', dbVal > 58);
    this.dbEl.classList.toggle('moderate', dbVal >= 42 && dbVal <= 58);

    const callDb = Math.round(summary.emergencyReachDb);
    this.callStatusEl.textContent =
      callDb >= 45 ? `Call: ${callDb} dB OK` : `Call: ${callDb} dB Faint`;

    gsap.to(this.animCost, {
      val: summary.totalCostInr,
      duration: 0.45,
      ease: 'power2.out',
      onUpdate: () => {
        this.costEl.textContent = `₹${Math.round(this.animCost.val).toLocaleString('en-IN')}`;
      },
    });

    // Safety score donut gauge
    const circumference = 214;
    gsap.to(this.animGauge, {
      val: summary.safetyScore,
      duration: 0.6,
      ease: 'power2.out',
      onUpdate: () => {
        const s = Math.round(this.animGauge.val);
        this.gaugeValueEl.textContent = String(s);
        const offset = circumference * (1 - s / 100);
        (this.gaugeProgressEl as SVGElement).style.strokeDashoffset = String(offset);
        const color =
          s >= 70 ? '#34d399' : s >= 40 ? '#fbbf24' : s >= 20 ? '#fb7185' : '#ef4444';
        (this.gaugeProgressEl as SVGElement).style.stroke = color;
      },
    });
  }

  public updateHoverTooltip(info: HoverCellInfo | null): void {
    if (!info) {
      this.tooltipEl.classList.remove('visible');
      this.tooltipEl.setAttribute('aria-hidden', 'true');
      return;
    }

    this.ttSurfaceEl.textContent = TILE_LABELS[info.tile] ?? 'Floor Tile';
    this.ttCoordsEl.textContent = `${info.x}, ${info.y}`;
    this.ttLuxEl.textContent = `${Math.round(info.lux)} lx`;
    this.ttDbEl.textContent = `${Math.round(info.db)} dB`;
    this.ttRiskEl.textContent = `${Math.round(info.risk)}%`;
    this.ttRiskBadgeEl.textContent = this.riskSeverity(info.risk);
    this.ttRiskBadgeEl.className = `risk-badge ${this.riskSeverityClass(info.risk)}`;
    this.ttFixEl.textContent = getRecommendedFix(info.tile, info.lux, info.risk, info.db);

    const pad = 16;
    const x = Math.min(info.screenX + pad, window.innerWidth - 275);
    const y = Math.min(info.screenY + pad, window.innerHeight - 170);
    this.tooltipEl.style.left = `${x}px`;
    this.tooltipEl.style.top = `${y}px`;
    this.tooltipEl.classList.add('visible');
    this.tooltipEl.setAttribute('aria-hidden', 'false');
  }

  private riskSeverity(risk: number): string {
    if (risk < 25) return 'Low';
    if (risk < 55) return 'Med';
    if (risk < 75) return 'High';
    return 'Critical';
  }

  private riskSeverityClass(risk: number): string {
    if (risk < 25) return 'low';
    if (risk < 55) return 'med';
    if (risk < 75) return 'high';
    return 'critical';
  }

  public showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 2600);
  }

  public openChecklistModal(): void {
    const s = this.latestSummary;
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
      this.modalSummaryEl.replaceChildren();
      const grandTotal = items.reduce((acc, it) => acc + (it.checked ? it.qty * it.unit : 0), 0);

      const summaryItems: Array<[string, string]> = [
        ['Safety: ', `${s.safetyScore}/100`],
        ['Bedside: ', `${Math.round(s.bedsideNoiseDb)} dB`],
        ['Total Budget: ', `₹${grandTotal.toLocaleString('en-IN')}`],
      ];
      for (const [label, value] of summaryItems) {
        const span = document.createElement('span');
        span.textContent = label;
        const strong = document.createElement('strong');
        strong.textContent = value;
        span.appendChild(strong);
        this.modalSummaryEl.appendChild(span);
      }

      this.modalTbodyEl.replaceChildren();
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
        this.modalTbodyEl.appendChild(tr);
      }
    };

    renderBilling();
    this.modalEl.classList.add('open');
    this.modalEl.setAttribute('aria-hidden', 'false');
  }

  public closeChecklistModal(): void {
    this.modalEl.classList.remove('open');
    this.modalEl.setAttribute('aria-hidden', 'true');
  }

  private openHelpModal(): void {
    this.helpModalEl.classList.add('open');
    this.helpModalEl.setAttribute('aria-hidden', 'false');
  }

  private closeHelpModal(): void {
    this.helpModalEl.classList.remove('open');
    this.helpModalEl.setAttribute('aria-hidden', 'true');
  }

  private buildChecklistText(): string {
    const s = this.latestSummary;
    const lines = [
      'SafeStep 3D — Home Fall-Safety & Acoustic Hardware List',
      `Safety Score: ${s.safetyScore}/100 | Bedside Sound: ${Math.round(s.bedsideNoiseDb)} dB | Est. Budget: ₹${s.totalCostInr.toLocaleString('en-IN')}`,
      '',
    ];
    if (s.countMats > 0) lines.push(`• Anti-Skid Rubber Mat × ${s.countMats} = ₹${s.countMats * 350}`);
    if (s.countRamps > 0) lines.push(`• Beveled Threshold Ramp × ${s.countRamps} = ₹${s.countRamps * 450}`);
    if (s.countGrabBars > 0) lines.push(`• Wall Grab Bar × ${s.countGrabBars} = ₹${s.countGrabBars * 800}`);
    if (s.countLights > 0) lines.push(`• Motion Night Light × ${s.countLights} = ₹${s.countLights * 250}`);
    if (s.countCurtains > 0) lines.push(`• Acoustic Curtain / Seal × ${s.countCurtains} = ₹${s.countCurtains * 600}`);
    if (s.totalCostInr === 0) lines.push('No modifications added yet.');
    return lines.join('\n');
  }
}
