export const GRID_SIZE = 24;

export enum TileType {
  BedroomFloor = 0,
  Wall = 1,
  Bed = 2,
  LooseRug = 3,
  DoorThreshold = 4,
  WetBathroomTile = 5,
  AntiSkidMat = 6,
  BeveledRamp = 7,
  GrabBarWall = 8,
  MotionNightLight = 9,
  Commode = 10,
  StreetWindow = 11,
  AcousticCurtain = 12,
}

export type ToolId =
  | TileType.AntiSkidMat
  | TileType.BeveledRamp
  | TileType.GrabBarWall
  | TileType.MotionNightLight
  | TileType.AcousticCurtain;

export type BrushId =
  | TileType.Wall
  | TileType.BedroomFloor
  | TileType.WetBathroomTile
  | TileType.DoorThreshold
  | TileType.LooseRug
  | TileType.Bed
  | TileType.Commode
  | TileType.StreetWindow;

export type OverlayMode = 'risk' | 'acoustic' | 'lux';
export type AppMode = 'audit' | 'map';

export interface ToolSpec {
  id: ToolId;
  name: string;
  shortName: string;
  priceInr: number;
  targetDesc: string;
  accent: string;
}

export interface BrushSpec {
  id: BrushId;
  label: string;
  hint: string;
}

export const TOOLS: ToolSpec[] = [
  {
    id: TileType.AntiSkidMat,
    name: 'Anti-Skid Mat',
    shortName: 'Anti-Skid Mat',
    priceInr: 350,
    targetDesc: 'Place on wet bathroom tiles or loose rugs',
    accent: '#10b981',
  },
  {
    id: TileType.BeveledRamp,
    name: 'Threshold Ramp',
    shortName: 'Threshold Ramp',
    priceInr: 450,
    targetDesc: 'Place on raised chaukhat door threshold',
    accent: '#38bdf8',
  },
  {
    id: TileType.GrabBarWall,
    name: 'Wall Grab Bar',
    shortName: 'Wall Grab Bar',
    priceInr: 800,
    targetDesc: 'Mount on partition or washroom walls',
    accent: '#f59e0b',
  },
  {
    id: TileType.MotionNightLight,
    name: 'Motion Night Light',
    shortName: 'Night Light',
    priceInr: 250,
    targetDesc: 'Place along bedroom-to-bath floor or wall',
    accent: '#fbbf24',
  },
  {
    id: TileType.AcousticCurtain,
    name: 'Acoustic Curtain',
    shortName: 'Acoustic Drape',
    priceInr: 600,
    targetDesc: 'Place over street windows or doors (-11 dB)',
    accent: '#6366f1',
  },
];

export const BRUSH_TOOLS: BrushSpec[] = [
  { id: TileType.Wall, label: 'Wall', hint: 'Paint partition or room walls' },
  { id: TileType.BedroomFloor, label: 'Bedroom Floor', hint: 'Paint dry bedroom flooring' },
  { id: TileType.WetBathroomTile, label: 'Wet Bath Tile', hint: 'Paint washroom wet tiles' },
  { id: TileType.DoorThreshold, label: 'Door Chaukhat', hint: 'Paint raised doorway step' },
  { id: TileType.LooseRug, label: 'Loose Rug', hint: 'Paint unsecured floor mat' },
  { id: TileType.Bed, label: 'Bed', hint: 'Paint bed footprint' },
  { id: TileType.Commode, label: 'Commode', hint: 'Paint washroom commode' },
  { id: TileType.StreetWindow, label: 'Street Window', hint: 'Paint window on outer wall' },
];

export const TILE_LABELS: Record<number, string> = {
  [TileType.BedroomFloor]: 'Bedroom Floor',
  [TileType.Wall]: 'Masonry Wall',
  [TileType.Bed]: 'Bed Frame',
  [TileType.LooseRug]: 'Unsecured Doormat',
  [TileType.DoorThreshold]: 'Raised Chaukhat Step',
  [TileType.WetBathroomTile]: 'Wet Vitrified Tile',
  [TileType.AntiSkidMat]: 'Anti-Skid Rubber Mat',
  [TileType.BeveledRamp]: 'Beveled Threshold Ramp',
  [TileType.GrabBarWall]: 'Wall + SS Grab Bar',
  [TileType.MotionNightLight]: 'Motion LED Night Light',
  [TileType.Commode]: 'Washroom Commode',
  [TileType.StreetWindow]: 'Street-Facing Window',
  [TileType.AcousticCurtain]: 'Acoustic Curtain / Seal',
};

export function getRecommendedFix(tile: number, lux: number, risk: number, db: number): string {
  switch (tile) {
    case TileType.WetBathroomTile:
      return 'Place Anti-Skid Mat (₹350) + mount nearby Grab Bar';
    case TileType.LooseRug:
      return 'Replace loose mat with Anti-Skid Mat (₹350)';
    case TileType.DoorThreshold:
      return 'Install Beveled Threshold Ramp (₹450)';
    case TileType.StreetWindow:
      return db > 55
        ? 'Install Acoustic Curtain (₹600) to block street noise'
        : 'Outer window — lets daylight in';
    case TileType.AcousticCurtain:
      return 'Heavy acoustic drape active (-11 dB attenuation)';
    case TileType.Wall:
      return 'Mount Stainless-Steel Wall Grab Bar (₹800)';
    case TileType.BedroomFloor:
      return lux < 20
        ? 'Add Motion Night Light (₹250) to eliminate 2 AM dark zone'
        : 'Low-risk dry surface';
    case TileType.AntiSkidMat:
      return risk > 30 ? 'Add nearby Night Light or Grab Bar' : 'Protected anti-skid surface';
    case TileType.BeveledRamp:
      return 'Smooth ramp installed — safe for feet & walkers';
    case TileType.GrabBarWall:
      return 'Reduces nearby fall risk by 55%';
    case TileType.MotionNightLight:
      return 'Warm 2 AM sensor beam active (9.5-cell radius)';
    case TileType.Bed:
      return db > 45
        ? 'Bedside noisy (> 45 dB) — add Acoustic Curtain on window'
        : 'Bedside start point';
    case TileType.Commode:
      return 'Mount Grab Bar on adjacent wall for safe transfers';
    default:
      return 'Inspect surface';
  }
}

export interface AuditSummary {
  safetyScore: number;
  highRiskCount: number;
  totalCostInr: number;
  countMats: number;
  countRamps: number;
  countGrabBars: number;
  countLights: number;
  bedsideNoiseDb: number;
  emergencyReachDb: number;
  countCurtains: number;
}

export interface HoverCellInfo {
  x: number;
  y: number;
  tile: number;
  lux: number;
  risk: number;
  db: number;
  screenX: number;
  screenY: number;
}
