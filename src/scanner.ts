import { GRID_SIZE, TileType } from './types';

export interface ScanOptions {
  bathSide: number;
  sensitivity?: number; // 0.5 .. 1.5 (default 1.0)
}

/**
 * Converts a live camera frame or uploaded room photo into a 24x24
 * SafeStep 3D blueprint using adaptive luminance + Sobel edge detection.
 */
export function imageSourceToBlueprint(
  source: HTMLVideoElement | HTMLImageElement,
  bathSideOrOpts: number | ScanOptions
): Uint8Array {
  const opts: ScanOptions =
    typeof bathSideOrOpts === 'number' ? { bathSide: bathSideOrOpts } : bathSideOrOpts;
  const bathSide = opts.bathSide;
  const sensitivity = opts.sensitivity ?? 1.0;

  const canvas = document.createElement('canvas');
  canvas.width = GRID_SIZE;
  canvas.height = GRID_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tiles = new Uint8Array(GRID_SIZE * GRID_SIZE);

  if (!ctx) {
    return tiles;
  }

  ctx.drawImage(source, 0, 0, GRID_SIZE, GRID_SIZE);
  const { data } = ctx.getImageData(0, 0, GRID_SIZE, GRID_SIZE);

  const luma = new Float32Array(GRID_SIZE * GRID_SIZE);
  let lumaSum = 0;
  for (let i = 0; i < GRID_SIZE * GRID_SIZE; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = l;
    lumaSum += l;
  }
  const meanLuma = lumaSum / (GRID_SIZE * GRID_SIZE);

  // Sobel edge magnitude per interior cell
  const edges = new Float32Array(GRID_SIZE * GRID_SIZE);
  for (let y = 1; y < GRID_SIZE - 1; y++) {
    for (let x = 1; x < GRID_SIZE - 1; x++) {
      const gx =
        -luma[(y - 1) * GRID_SIZE + (x - 1)] +
        luma[(y - 1) * GRID_SIZE + (x + 1)] -
        2 * luma[y * GRID_SIZE + (x - 1)] +
        2 * luma[y * GRID_SIZE + (x + 1)] -
        luma[(y + 1) * GRID_SIZE + (x - 1)] +
        luma[(y + 1) * GRID_SIZE + (x + 1)];
      const gy =
        -luma[(y - 1) * GRID_SIZE + (x - 1)] -
        2 * luma[(y - 1) * GRID_SIZE + x] -
        luma[(y - 1) * GRID_SIZE + (x + 1)] +
        luma[(y + 1) * GRID_SIZE + (x - 1)] +
        2 * luma[(y + 1) * GRID_SIZE + x] +
        luma[(y + 1) * GRID_SIZE + (x + 1)];
      edges[y * GRID_SIZE + x] = Math.hypot(gx, gy);
    }
  }

  const partX = bathSide === 1 ? 8 : 15;
  const doorY = Math.floor(GRID_SIZE / 2);
  const darkThresh = Math.max(28, meanLuma * (0.48 / sensitivity));
  const edgeThresh = Math.max(70, 145 / sensitivity);
  const brightWinThresh = Math.min(240, meanLuma + 42);

  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const idx = y * GRID_SIZE + x;
      const isOuter = x === 0 || y === 0 || x === GRID_SIZE - 1 || y === GRID_SIZE - 1;

      if (isOuter) {
        const winWallX = bathSide === 1 ? GRID_SIZE - 1 : 0;
        tiles[idx] =
          x === winWallX && y >= 5 && y <= 18 && luma[idx] > brightWinThresh
            ? TileType.StreetWindow
            : TileType.Wall;
        continue;
      }

      if (x === partX) {
        tiles[idx] = y === doorY || y === doorY + 1 ? TileType.DoorThreshold : TileType.Wall;
        continue;
      }

      const inBath = bathSide === 1 ? x < partX : x > partX;
      if (inBath) {
        tiles[idx] = TileType.WetBathroomTile;
        continue;
      }

      // Detect strong structural edges or dark furniture/wall masses in bedroom
      if (luma[idx] < darkThresh || edges[idx] > edgeThresh) {
        tiles[idx] = TileType.Wall;
      } else {
        tiles[idx] = TileType.BedroomFloor;
      }
    }
  }

  // Ensure at least one StreetWindow on the outer wall
  const winWallX = bathSide === 1 ? GRID_SIZE - 1 : 0;
  let hasWindow = false;
  for (let y = 1; y < GRID_SIZE - 1; y++) {
    if (tiles[y * GRID_SIZE + winWallX] === TileType.StreetWindow) {
      hasWindow = true;
      break;
    }
  }
  if (!hasWindow) {
    tiles[9 * GRID_SIZE + winWallX] = TileType.StreetWindow;
    tiles[10 * GRID_SIZE + winWallX] = TileType.StreetWindow;
  }

  // Place Bed in bedroom and Commode in washroom
  const bedX0 = bathSide === 1 ? partX + 3 : 2;
  for (let y = 8; y <= 12; y++) {
    for (let x = bedX0; x <= bedX0 + 3; x++) {
      tiles[y * GRID_SIZE + x] = TileType.Bed;
    }
  }

  const comX0 = bathSide === 1 ? 2 : GRID_SIZE - 5;
  for (let y = 4; y <= 5; y++) {
    for (let x = comX0; x <= comX0 + 1; x++) {
      tiles[y * GRID_SIZE + x] = TileType.Commode;
    }
  }

  // Carve a guaranteed walkable corridor between Bed and DoorThreshold
  const corridorStart = bathSide === 1 ? partX + 1 : bedX0 + 4;
  const corridorEnd = bathSide === 1 ? bedX0 - 1 : partX - 1;
  for (let x = corridorStart; x <= corridorEnd; x++) {
    tiles[doorY * GRID_SIZE + x] = TileType.BedroomFloor;
    tiles[(doorY + 1) * GRID_SIZE + x] = TileType.BedroomFloor;
  }
  const approachX = bathSide === 1 ? partX + 1 : partX - 1;
  tiles[doorY * GRID_SIZE + approachX] = TileType.LooseRug;
  tiles[(doorY + 1) * GRID_SIZE + approachX] = TileType.LooseRug;

  // Main bedroom entrance door on bottom outer wall
  const bedDoorX = bathSide === 1 ? Math.floor((partX + GRID_SIZE - 1) / 2) : Math.floor(partX / 2);
  tiles[(GRID_SIZE - 1) * GRID_SIZE + bedDoorX] = TileType.DoorThreshold;
  tiles[(GRID_SIZE - 1) * GRID_SIZE + bedDoorX + 1] = TileType.DoorThreshold;

  return tiles;
}

/**
 * Renders a 24x24 blueprint preview onto a target <canvas> so users can
 * inspect the scanned layout before applying it to the 3D scene.
 */
export function renderBlueprintPreview(canvas: HTMLCanvasElement, tiles: Uint8Array): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cell = canvas.width / GRID_SIZE;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const colors: Record<number, string> = {
    [TileType.BedroomFloor]: '#3b332c',
    [TileType.Wall]: '#64748b',
    [TileType.Bed]: '#3b82f6',
    [TileType.LooseRug]: '#f97316',
    [TileType.DoorThreshold]: '#eab308',
    [TileType.WetBathroomTile]: '#0ea5e9',
    [TileType.Commode]: '#f8fafc',
    [TileType.StreetWindow]: '#7dd3fc',
  };

  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const t = tiles[y * GRID_SIZE + x];
      ctx.fillStyle = colors[t] ?? '#1e293b';
      ctx.fillRect(x * cell, y * cell, cell - 0.5, cell - 0.5);
    }
  }
}
