use std::cmp::Ordering;
use std::collections::BinaryHeap;
use wasm_bindgen::prelude::*;

pub const GRID_W: usize = 24;
pub const GRID_H: usize = 24;
pub const GRID_LEN: usize = GRID_W * GRID_H;

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TileType {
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

impl TileType {
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => TileType::BedroomFloor,
            1 => TileType::Wall,
            2 => TileType::Bed,
            3 => TileType::LooseRug,
            4 => TileType::DoorThreshold,
            5 => TileType::WetBathroomTile,
            6 => TileType::AntiSkidMat,
            7 => TileType::BeveledRamp,
            8 => TileType::GrabBarWall,
            9 => TileType::MotionNightLight,
            10 => TileType::Commode,
            11 => TileType::StreetWindow,
            12 => TileType::AcousticCurtain,
            _ => TileType::BedroomFloor,
        }
    }

    pub fn is_walkable(self) -> bool {
        !matches!(
            self,
            TileType::Wall | TileType::Bed | TileType::GrabBarWall | TileType::StreetWindow
        )
    }

    pub fn occludes_light(self) -> bool {
        matches!(self, TileType::Wall | TileType::GrabBarWall)
    }

    pub fn acoustic_loss(self) -> f32 {
        match self {
            TileType::Wall | TileType::GrabBarWall => 16.0,
            TileType::AcousticCurtain => 11.0,
            TileType::DoorThreshold => 4.0,
            _ => 1.4,
        }
    }

    pub fn base_risk(self) -> f32 {
        match self {
            TileType::BedroomFloor => 8.0,
            TileType::Wall | TileType::GrabBarWall | TileType::StreetWindow | TileType::AcousticCurtain => 0.0,
            TileType::Bed => 5.0,
            TileType::LooseRug => 72.0,
            TileType::DoorThreshold => 80.0,
            TileType::WetBathroomTile => 85.0,
            TileType::AntiSkidMat => 12.0,
            TileType::BeveledRamp => 15.0,
            TileType::MotionNightLight => 8.0,
            TileType::Commode => 18.0,
        }
    }
}

#[derive(Clone, Copy)]
struct Node {
    cost: f32,
    idx: usize,
}

impl PartialEq for Node {
    fn eq(&self, other: &Self) -> bool {
        self.cost == other.cost && self.idx == other.idx
    }
}

impl Eq for Node {}

impl Ord for Node {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .cost
            .partial_cmp(&self.cost)
            .unwrap_or(Ordering::Equal)
            .then_with(|| self.idx.cmp(&other.idx))
    }
}

impl PartialOrd for Node {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[wasm_bindgen]
pub struct HomeAudit {
    tiles: [u8; GRID_LEN],
    risk: [f32; GRID_LEN],
    lux: [f32; GRID_LEN],
    db_noise: [f32; GRID_LEN],
    db_emergency: [f32; GRID_LEN],
    night_mode: bool,
    uses_walker: bool,
    traffic_noise_active: bool,
    emergency_call_test: bool,
    current_preset: u8,
}

impl HomeAudit {
    #[inline]
    fn idx(x: usize, y: usize) -> usize {
        y * GRID_W + x
    }

    fn is_occluded(&self, x0: usize, y0: usize, x1: usize, y1: usize) -> bool {
        if x0 == x1 && y0 == y1 {
            return false;
        }
        let dx = (x1 as f32) - (x0 as f32);
        let dy = (y1 as f32) - (y0 as f32);
        let steps = (dx.abs().max(dy.abs()) * 2.0).ceil() as usize;
        if steps <= 1 {
            return false;
        }
        for s in 1..steps {
            let t = (s as f32) / (steps as f32);
            let sx = ((x0 as f32) + dx * t).round() as usize;
            let sy = ((y0 as f32) + dy * t).round() as usize;
            if sx == x0 && sy == y0 {
                continue;
            }
            if sx == x1 && sy == y1 {
                break;
            }
            let tile = TileType::from_u8(self.tiles[Self::idx(sx, sy)]);
            if tile.occludes_light() {
                return true;
            }
        }
        false
    }

    fn has_nearby_grab_bar(&self, x: usize, y: usize) -> bool {
        let min_x = x.saturating_sub(2);
        let max_x = (x + 2).min(GRID_W - 1);
        let min_y = y.saturating_sub(2);
        let max_y = (y + 2).min(GRID_H - 1);
        for ny in min_y..=max_y {
            for nx in min_x..=max_x {
                if self.tiles[Self::idx(nx, ny)] == TileType::GrabBarWall as u8 {
                    return true;
                }
            }
        }
        false
    }

    fn propagate_db(&self, sources: &[(usize, usize, f32)], baseline: f32) -> [f32; GRID_LEN] {
        let mut grid = [baseline; GRID_LEN];
        if sources.is_empty() {
            return grid;
        }

        // Track minimum attenuation loss from any source using Dijkstra
        let mut min_loss = [f32::INFINITY; GRID_LEN];
        let mut source_level = [baseline; GRID_LEN];
        let mut heap = BinaryHeap::new();

        for &(sx, sy, emit_db) in sources {
            if sx < GRID_W && sy < GRID_H {
                let sidx = Self::idx(sx, sy);
                if emit_db > grid[sidx] {
                    grid[sidx] = emit_db;
                    min_loss[sidx] = 0.0;
                    source_level[sidx] = emit_db;
                    heap.push(Node {
                        cost: 0.0,
                        idx: sidx,
                    });
                }
            }
        }

        let dirs: [(isize, isize, f32); 4] = [(1, 0, 1.0), (-1, 0, 1.0), (0, 1, 1.0), (0, -1, 1.0)];

        while let Some(Node { cost, idx }) = heap.pop() {
            if cost > min_loss[idx] {
                continue;
            }
            let cx = (idx % GRID_W) as isize;
            let cy = (idx / GRID_W) as isize;
            let base_emit = source_level[idx];

            for &(dx, dy, step_len) in &dirs {
                let nx = cx + dx;
                let ny = cy + dy;
                if nx < 0 || ny < 0 || nx >= GRID_W as isize || ny >= GRID_H as isize {
                    continue;
                }
                let nidx = Self::idx(nx as usize, ny as usize);
                let ntile = TileType::from_u8(self.tiles[nidx]);
                let step_loss = ntile.acoustic_loss() * step_len;
                let next_loss = cost + step_loss;
                let candidate_db = (base_emit - next_loss).max(baseline);

                if candidate_db > grid[nidx] {
                    grid[nidx] = candidate_db;
                    min_loss[nidx] = next_loss;
                    source_level[nidx] = base_emit;
                    heap.push(Node {
                        cost: next_loss,
                        idx: nidx,
                    });
                }
            }
        }

        grid
    }

    fn build_base_room(&mut self, tight_corridor: bool) {
        self.tiles.fill(TileType::BedroomFloor as u8);

        for x in 0..GRID_W {
            self.tiles[Self::idx(x, 0)] = TileType::Wall as u8;
            self.tiles[Self::idx(x, GRID_H - 1)] = TileType::Wall as u8;
        }
        for y in 0..GRID_H {
            self.tiles[Self::idx(0, y)] = TileType::Wall as u8;
            self.tiles[Self::idx(GRID_W - 1, y)] = TileType::Wall as u8;
        }

        // Street windows on left outer wall near bedroom
        self.tiles[Self::idx(0, 9)] = TileType::StreetWindow as u8;
        self.tiles[Self::idx(0, 10)] = TileType::StreetWindow as u8;

        // Main bedroom entrance door on bottom outer wall
        self.tiles[Self::idx(8, GRID_H - 1)] = TileType::DoorThreshold as u8;
        self.tiles[Self::idx(9, GRID_H - 1)] = TileType::DoorThreshold as u8;

        // Partition wall at x = 15 separating bedroom (left) and washroom (right)
        for y in 1..(GRID_H - 1) {
            self.tiles[Self::idx(15, y)] = TileType::Wall as u8;
        }

        // Washroom area: x in 16..23, y in 1..23 -> wet vitrified tiles
        for y in 1..(GRID_H - 1) {
            for x in 16..(GRID_W - 1) {
                self.tiles[Self::idx(x, y)] = TileType::WetBathroomTile as u8;
            }
        }

        // Bed in bedroom: x in 2..8, y in 7..14
        for y in 7..14 {
            for x in 2..8 {
                self.tiles[Self::idx(x, y)] = TileType::Bed as u8;
            }
        }

        // Commode in washroom: x in 19..22, y in 4..7
        for y in 4..7 {
            for x in 19..22 {
                self.tiles[Self::idx(x, y)] = TileType::Commode as u8;
            }
        }

        // Doorway opening at x = 15, y = 11..=12 (or only y = 11 for tight corridor)
        self.tiles[Self::idx(15, 11)] = TileType::DoorThreshold as u8;
        if !tight_corridor {
            self.tiles[Self::idx(15, 12)] = TileType::DoorThreshold as u8;
        } else {
            for y in 13..17 {
                for x in 11..14 {
                    self.tiles[Self::idx(x, y)] = TileType::Wall as u8;
                }
            }
        }

        // Loose doormat outside the bathroom door
        self.tiles[Self::idx(13, 11)] = TileType::LooseRug as u8;
        self.tiles[Self::idx(14, 11)] = TileType::LooseRug as u8;
        if !tight_corridor {
            self.tiles[Self::idx(13, 12)] = TileType::LooseRug as u8;
            self.tiles[Self::idx(14, 12)] = TileType::LooseRug as u8;
        }
    }

    fn find_bedside_start(&self) -> (usize, usize) {
        let mut best: Option<(usize, usize)> = None;
        for y in 1..(GRID_H - 1) {
            for x in 1..(GRID_W - 1) {
                if self.tiles[Self::idx(x, y)] == TileType::Bed as u8 {
                    let neighbors = [(x + 1, y), (x.saturating_sub(1), y), (x, y + 1), (x, y.saturating_sub(1))];
                    for (nx, ny) in neighbors {
                        if nx > 0 && ny > 0 && nx < GRID_W - 1 && ny < GRID_H - 1 {
                            let t = TileType::from_u8(self.tiles[Self::idx(nx, ny)]);
                            if t.is_walkable() {
                                best = Some((nx, ny));
                                break;
                            }
                        }
                    }
                    if best.is_some() {
                        break;
                    }
                }
            }
            if best.is_some() {
                break;
            }
        }
        best.unwrap_or((8, 10))
    }

    fn find_commode_goal(&self) -> (usize, usize) {
        for y in 1..(GRID_H - 1) {
            for x in 1..(GRID_W - 1) {
                if self.tiles[Self::idx(x, y)] == TileType::Commode as u8 {
                    let neighbors = [(x.saturating_sub(1), y), (x + 1, y), (x, y + 1), (x, y.saturating_sub(1))];
                    for (nx, ny) in neighbors {
                        if nx > 0 && ny > 0 && nx < GRID_W - 1 && ny < GRID_H - 1 {
                            let t = TileType::from_u8(self.tiles[Self::idx(nx, ny)]);
                            if t.is_walkable() {
                                return (nx, ny);
                            }
                        }
                    }
                }
            }
        }
        (18, 6)
    }
}

#[wasm_bindgen]
impl HomeAudit {
    #[wasm_bindgen(constructor)]
    pub fn new() -> HomeAudit {
        let mut audit = HomeAudit {
            tiles: [0; GRID_LEN],
            risk: [0.0; GRID_LEN],
            lux: [0.0; GRID_LEN],
            db_noise: [30.0; GRID_LEN],
            db_emergency: [30.0; GRID_LEN],
            night_mode: true,
            uses_walker: false,
            traffic_noise_active: true,
            emergency_call_test: false,
            current_preset: 0,
        };
        audit.load_preset(0);
        audit
    }

    pub fn width(&self) -> usize {
        GRID_W
    }

    pub fn height(&self) -> usize {
        GRID_H
    }

    pub fn get_tiles(&self) -> Vec<u8> {
        self.tiles.to_vec()
    }

    pub fn get_risk(&self) -> Vec<f32> {
        self.risk.to_vec()
    }

    pub fn get_lux(&self) -> Vec<f32> {
        self.lux.to_vec()
    }

    pub fn get_db_grid(&self) -> Vec<f32> {
        if self.emergency_call_test {
            self.db_emergency.to_vec()
        } else {
            self.db_noise.to_vec()
        }
    }

    pub fn set_night_mode(&mut self, enabled: bool) {
        self.night_mode = enabled;
        self.recompute();
    }

    pub fn set_uses_walker(&mut self, enabled: bool) {
        self.uses_walker = enabled;
        self.recompute();
    }

    pub fn set_acoustic_modes(&mut self, traffic: bool, emergency_test: bool) {
        self.traffic_noise_active = traffic;
        self.emergency_call_test = emergency_test;
        self.recompute();
    }

    pub fn load_preset(&mut self, preset: u8) {
        self.current_preset = preset;
        match preset {
            0 => self.build_base_room(false),
            1 => {
                self.build_base_room(false);
                self.tiles[Self::idx(15, 11)] = TileType::BeveledRamp as u8;
                self.tiles[Self::idx(15, 12)] = TileType::BeveledRamp as u8;
                self.tiles[Self::idx(9, 9)] = TileType::MotionNightLight as u8;
            }
            2 => self.build_base_room(true),
            _ => self.build_base_room(false),
        }
        self.recompute();
    }

    pub fn generate_custom_room(
        &mut self,
        bed_w: usize,
        bed_h: usize,
        bath_side: u8,
        door_y: usize,
    ) {
        self.tiles.fill(TileType::BedroomFloor as u8);

        let room_w = bed_w.clamp(12, 18);
        let room_h = bed_h.clamp(14, 22);
        let top_y = (GRID_H - room_h) / 2;
        let bot_y = top_y + room_h - 1;

        // Outer perimeter walls
        for x in 0..GRID_W {
            self.tiles[Self::idx(x, top_y)] = TileType::Wall as u8;
            self.tiles[Self::idx(x, bot_y)] = TileType::Wall as u8;
        }
        for y in top_y..=bot_y {
            self.tiles[Self::idx(0, y)] = TileType::Wall as u8;
            self.tiles[Self::idx(GRID_W - 1, y)] = TileType::Wall as u8;
        }
        // Fill outside top/bot bounds as Wall
        for y in 0..top_y {
            for x in 0..GRID_W {
                self.tiles[Self::idx(x, y)] = TileType::Wall as u8;
            }
        }
        for y in (bot_y + 1)..GRID_H {
            for x in 0..GRID_W {
                self.tiles[Self::idx(x, y)] = TileType::Wall as u8;
            }
        }

        let part_x = if bath_side == 1 {
            (GRID_W - room_w).clamp(6, 12)
        } else {
            room_w.clamp(11, 17)
        };

        for y in (top_y + 1)..bot_y {
            self.tiles[Self::idx(part_x, y)] = TileType::Wall as u8;
        }

        // Fill washroom wet tiles
        let (bath_x_start, bath_x_end) = if bath_side == 1 {
            (1usize, part_x)
        } else {
            (part_x + 1, GRID_W - 1)
        };
        for y in (top_y + 1)..bot_y {
            for x in bath_x_start..bath_x_end {
                self.tiles[Self::idx(x, y)] = TileType::WetBathroomTile as u8;
            }
        }

        // Doorway chaukhat at door_y (bedroom <-> washroom)
        let dy = door_y.clamp(top_y + 2, bot_y - 3);
        self.tiles[Self::idx(part_x, dy)] = TileType::DoorThreshold as u8;
        self.tiles[Self::idx(part_x, dy + 1)] = TileType::DoorThreshold as u8;

        // Main bedroom entrance door on bottom bedroom wall
        let bed_door_x = if bath_side == 1 {
            ((part_x + GRID_W - 2) / 2).clamp(part_x + 2, GRID_W - 3)
        } else {
            (part_x / 2).clamp(2, part_x - 3)
        };
        self.tiles[Self::idx(bed_door_x, bot_y)] = TileType::DoorThreshold as u8;
        self.tiles[Self::idx(bed_door_x + 1, bot_y)] = TileType::DoorThreshold as u8;

        // Place StreetWindow on opposite outer wall
        let win_x = if bath_side == 1 { GRID_W - 1 } else { 0 };
        let win_y = (top_y + bot_y) / 2;
        self.tiles[Self::idx(win_x, win_y)] = TileType::StreetWindow as u8;
        self.tiles[Self::idx(win_x, win_y + 1)] = TileType::StreetWindow as u8;

        // Place Bed in bedroom
        let bed_x0 = if bath_side == 1 { part_x + 3 } else { 2 };
        let bed_y0 = (top_y + 3).min(bot_y - 6);
        for y in bed_y0..(bed_y0 + 5).min(bot_y - 1) {
            for x in bed_x0..(bed_x0 + 4).min(GRID_W - 2) {
                self.tiles[Self::idx(x, y)] = TileType::Bed as u8;
            }
        }

        // Place Commode in washroom
        let com_x0 = if bath_side == 1 { 2 } else { (bath_x_end - 4).max(part_x + 2) };
        let com_y0 = top_y + 2;
        for y in com_y0..(com_y0 + 2).min(bot_y - 1) {
            for x in com_x0..(com_x0 + 2).min(bath_x_end) {
                self.tiles[Self::idx(x, y)] = TileType::Commode as u8;
            }
        }

        self.recompute();
    }

    pub fn paint_tile(&mut self, x: usize, y: usize, tile_type: u8) -> bool {
        if x >= GRID_W || y >= GRID_H {
            return false;
        }
        let target = TileType::from_u8(tile_type);
        let allowed = matches!(
            target,
            TileType::BedroomFloor
                | TileType::Wall
                | TileType::Bed
                | TileType::LooseRug
                | TileType::DoorThreshold
                | TileType::WetBathroomTile
                | TileType::Commode
                | TileType::StreetWindow
        );
        if !allowed {
            return false;
        }
        let is_outer = x == 0 || y == 0 || x == GRID_W - 1 || y == GRID_H - 1;
        if is_outer && !matches!(target, TileType::Wall | TileType::StreetWindow | TileType::DoorThreshold) {
            return false;
        }
        if !is_outer && target == TileType::StreetWindow {
            return false;
        }

        self.tiles[Self::idx(x, y)] = tile_type;
        self.recompute();
        true
    }

    pub fn set_tile(&mut self, x: usize, y: usize, tool: u8) -> bool {
        if x >= GRID_W || y >= GRID_H {
            return false;
        }
        let idx = Self::idx(x, y);
        let current = TileType::from_u8(self.tiles[idx]);
        let target = TileType::from_u8(tool);

        let updated = match target {
            TileType::AntiSkidMat => {
                matches!(
                    current,
                    TileType::WetBathroomTile | TileType::LooseRug | TileType::BedroomFloor
                )
            }
            TileType::BeveledRamp => {
                matches!(current, TileType::DoorThreshold | TileType::LooseRug)
            }
            TileType::GrabBarWall => {
                matches!(current, TileType::Wall)
            }
            TileType::MotionNightLight => {
                matches!(
                    current,
                    TileType::BedroomFloor | TileType::WetBathroomTile | TileType::Wall
                )
            }
            TileType::AcousticCurtain => {
                matches!(
                    current,
                    TileType::StreetWindow | TileType::BedroomFloor | TileType::DoorThreshold
                )
            }
            _ => false,
        };

        if updated {
            self.tiles[idx] = tool;
            self.recompute();
        }
        updated
    }

    pub fn apply_fix(&mut self, x: usize, y: usize, tool: u8) -> bool {
        self.set_tile(x, y, tool)
    }

    pub fn load_tiles(&mut self, tiles: &[u8]) -> bool {
        if tiles.len() != GRID_LEN {
            return false;
        }
        if tiles.iter().any(|&t| t > TileType::AcousticCurtain as u8) {
            return false;
        }
        self.tiles.copy_from_slice(tiles);
        self.recompute();
        true
    }

    pub fn auto_optimize(&mut self) {
        for y in 0..GRID_H {
            for x in 0..GRID_W {
                let idx = Self::idx(x, y);
                match TileType::from_u8(self.tiles[idx]) {
                    TileType::LooseRug => self.tiles[idx] = TileType::AntiSkidMat as u8,
                    TileType::DoorThreshold => self.tiles[idx] = TileType::BeveledRamp as u8,
                    TileType::StreetWindow => self.tiles[idx] = TileType::AcousticCurtain as u8,
                    _ => {}
                }
            }
        }

        // Cover WetBathroomTile along the safest path and within 1 cell of it + around Commode
        let path = self.compute_safe_path();
        for chunk in path.chunks_exact(2) {
            let px = chunk[0] as usize;
            let py = chunk[1] as usize;
            for dy in -1isize..=1 {
                for dx in -1isize..=1 {
                    let nx = px as isize + dx;
                    let ny = py as isize + dy;
                    if nx > 0 && ny > 0 && nx < (GRID_W - 1) as isize && ny < (GRID_H - 1) as isize {
                        let idx = Self::idx(nx as usize, ny as usize);
                        if self.tiles[idx] == TileType::WetBathroomTile as u8 {
                            self.tiles[idx] = TileType::AntiSkidMat as u8;
                        }
                    }
                }
            }
        }

        // Mount GrabBarWall on Wall cells adjacent to BeveledRamp or Commode
        let mut grab_targets: Vec<usize> = Vec::new();
        for y in 1..(GRID_H - 1) {
            for x in 1..(GRID_W - 1) {
                let t = TileType::from_u8(self.tiles[Self::idx(x, y)]);
                if matches!(t, TileType::BeveledRamp | TileType::Commode) {
                    for (dx, dy) in [(1isize, 0), (-1, 0), (0, 1), (0, -1)] {
                        let nx = (x as isize + dx) as usize;
                        let ny = (y as isize + dy) as usize;
                        let nidx = Self::idx(nx, ny);
                        if self.tiles[nidx] == TileType::Wall as u8 && !grab_targets.contains(&nidx) {
                            grab_targets.push(nidx);
                        }
                    }
                }
            }
        }
        for idx in grab_targets.into_iter().take(6) {
            self.tiles[idx] = TileType::GrabBarWall as u8;
        }

        // Place MotionNightLights evenly along the path (bedside, mid-corridor, washroom)
        let path_len = path.len() / 2;
        if path_len >= 3 {
            for frac in [0usize, path_len / 2, (path_len * 3) / 4] {
                let px = path[frac * 2] as usize;
                let py = path[frac * 2 + 1] as usize;
                let idx = Self::idx(px, py);
                if matches!(
                    TileType::from_u8(self.tiles[idx]),
                    TileType::BedroomFloor | TileType::WetBathroomTile | TileType::AntiSkidMat
                ) {
                    self.tiles[idx] = TileType::MotionNightLight as u8;
                }
            }
        }

        self.recompute();
    }

    pub fn recompute(&mut self) {
        // 1. Raycasted Night-Vision Illumination
        let ambient = if self.night_mode { 4.0 } else { 220.0 };
        self.lux.fill(ambient);

        let mut lights: Vec<(usize, usize)> = Vec::new();
        for y in 0..GRID_H {
            for x in 0..GRID_W {
                let t = self.tiles[Self::idx(x, y)];
                if t == TileType::MotionNightLight as u8
                    || (!self.night_mode && t == TileType::StreetWindow as u8)
                {
                    lights.push((x, y));
                }
            }
        }

        if !lights.is_empty() {
            const MAX_RADIUS: f32 = 9.5;
            for y in 0..GRID_H {
                for x in 0..GRID_W {
                    let idx = Self::idx(x, y);
                    let mut added_lux = 0.0_f32;
                    for &(lx, ly) in &lights {
                        let dx = (x as f32) - (lx as f32);
                        let dy = (y as f32) - (ly as f32);
                        let dist = (dx * dx + dy * dy).sqrt();
                        if dist <= MAX_RADIUS && !self.is_occluded(lx, ly, x, y) {
                            let falloff = 1.0 - (dist / MAX_RADIUS);
                            added_lux += 150.0 * falloff * falloff;
                        }
                    }
                    self.lux[idx] = (self.lux[idx] + added_lux).min(300.0);
                }
            }
        }

        // 2. Slip, Trip & Support Risk Physics (0-100)
        for y in 0..GRID_H {
            for x in 0..GRID_W {
                let idx = Self::idx(x, y);
                let tile = TileType::from_u8(self.tiles[idx]);
                let mut r = tile.base_risk();

                if r > 0.0 {
                    if self.has_nearby_grab_bar(x, y) {
                        r *= 0.45;
                    }
                    if self.lux[idx] < 20.0 {
                        r *= 1.45;
                    }
                    if self.uses_walker
                        && matches!(tile, TileType::DoorThreshold | TileType::LooseRug)
                    {
                        r *= 1.30;
                    }
                    if self.uses_walker && self.current_preset == 2 && x == 15 && y == 11 {
                        r *= 1.15;
                    }
                }

                self.risk[idx] = r.clamp(0.0, 100.0);
            }
        }

        // 3. Acoustic Decibel (dB) Propagation
        let mut noise_sources: Vec<(usize, usize, f32)> = Vec::new();
        let mut emergency_sources: Vec<(usize, usize, f32)> = Vec::new();
        for y in 0..GRID_H {
            for x in 0..GRID_W {
                let t = self.tiles[Self::idx(x, y)];
                if self.traffic_noise_active && t == TileType::StreetWindow as u8 {
                    noise_sources.push((x, y, 80.0));
                }
                if t == TileType::Commode as u8 {
                    emergency_sources.push((x, y, 68.0));
                }
            }
        }
        if emergency_sources.is_empty() {
            emergency_sources.push((18, 6, 68.0));
        }

        self.db_noise = self.propagate_db(&noise_sources, 30.0);
        self.db_emergency = self.propagate_db(&emergency_sources, 28.0);
    }

    pub fn compute_safe_path(&self) -> Vec<u8> {
        let start = self.find_bedside_start();
        let goal = self.find_commode_goal();
        let start_idx = Self::idx(start.0, start.1);
        let goal_idx = Self::idx(goal.0, goal.1);

        let mut dist = [f32::INFINITY; GRID_LEN];
        let mut prev = [usize::MAX; GRID_LEN];
        let mut heap = BinaryHeap::new();

        dist[start_idx] = 0.0;
        heap.push(Node {
            cost: 0.0,
            idx: start_idx,
        });

        let dirs: [(isize, isize, f32); 8] = [
            (1, 0, 1.0),
            (-1, 0, 1.0),
            (0, 1, 1.0),
            (0, -1, 1.0),
            (1, 1, 1.414),
            (1, -1, 1.414),
            (-1, 1, 1.414),
            (-1, -1, 1.414),
        ];

        while let Some(Node { cost, idx }) = heap.pop() {
            if idx == goal_idx {
                break;
            }
            if cost > dist[idx] {
                continue;
            }
            let cx = (idx % GRID_W) as isize;
            let cy = (idx / GRID_W) as isize;

            for &(dx, dy, step_len) in &dirs {
                let nx = cx + dx;
                let ny = cy + dy;
                if nx < 0 || ny < 0 || nx >= GRID_W as isize || ny >= GRID_H as isize {
                    continue;
                }
                let nidx = Self::idx(nx as usize, ny as usize);
                let ntile = TileType::from_u8(self.tiles[nidx]);
                if !ntile.is_walkable() {
                    continue;
                }
                if dx != 0 && dy != 0 {
                    let t1 =
                        TileType::from_u8(self.tiles[Self::idx((cx + dx) as usize, cy as usize)]);
                    let t2 =
                        TileType::from_u8(self.tiles[Self::idx(cx as usize, (cy + dy) as usize)]);
                    if !t1.is_walkable() || !t2.is_walkable() {
                        continue;
                    }
                }

                let next_cost = cost + step_len * (1.0 + self.risk[nidx] * 0.65);
                if next_cost < dist[nidx] {
                    dist[nidx] = next_cost;
                    prev[nidx] = idx;
                    heap.push(Node {
                        cost: next_cost,
                        idx: nidx,
                    });
                }
            }
        }

        let mut path_indices = Vec::new();
        if dist[goal_idx].is_finite() {
            let mut cur = goal_idx;
            while cur != usize::MAX {
                path_indices.push(cur);
                if cur == start_idx {
                    break;
                }
                cur = prev[cur];
            }
            path_indices.reverse();
        }

        let mut flat = Vec::with_capacity(path_indices.len() * 2);
        for idx in path_indices {
            flat.push((idx % GRID_W) as u8);
            flat.push((idx / GRID_W) as u8);
        }
        flat
    }

    pub fn get_summary(&self) -> Vec<f32> {
        let mut count_mats: u32 = 0;
        let mut count_ramps: u32 = 0;
        let mut count_grab_bars: u32 = 0;
        let mut count_lights: u32 = 0;
        let mut count_curtains: u32 = 0;
        let mut high_risk_count: u32 = 0;

        let mut bed_noise_sum = 0.0_f32;
        let mut bed_cells = 0u32;
        let mut emergency_reach_db = 0.0_f32;

        for idx in 0..GRID_LEN {
            match TileType::from_u8(self.tiles[idx]) {
                TileType::AntiSkidMat => count_mats += 1,
                TileType::BeveledRamp => count_ramps += 1,
                TileType::GrabBarWall => count_grab_bars += 1,
                TileType::MotionNightLight => count_lights += 1,
                TileType::AcousticCurtain => count_curtains += 1,
                TileType::Bed => {
                    bed_noise_sum += self.db_noise[idx];
                    bed_cells += 1;
                    if self.db_emergency[idx] > emergency_reach_db {
                        emergency_reach_db = self.db_emergency[idx];
                    }
                }
                _ => {}
            }
            if self.risk[idx] > 55.0 {
                high_risk_count += 1;
            }
        }

        let bedside_noise_db = if bed_cells > 0 {
            bed_noise_sum / (bed_cells as f32)
        } else {
            30.0
        };

        let path = self.compute_safe_path();
        let mut path_risk_sum = 0.0_f32;
        let mut path_points = 0usize;
        for chunk in path.chunks_exact(2) {
            let idx = Self::idx(chunk[0] as usize, chunk[1] as usize);
            path_risk_sum += self.risk[idx];
            path_points += 1;
        }

        let avg_path_risk = if path_points > 0 {
            path_risk_sum / (path_points as f32)
        } else {
            85.0
        };

        let penalty = avg_path_risk * 0.85 + (high_risk_count as f32).min(120.0) * 0.03;
        let safety_score = (100.0 - penalty).clamp(5.0, 100.0).round();

        let total_cost_inr = count_mats * 350
            + count_ramps * 450
            + count_grab_bars * 800
            + count_lights * 250
            + count_curtains * 600;

        vec![
            safety_score,
            high_risk_count as f32,
            total_cost_inr as f32,
            count_mats as f32,
            count_ramps as f32,
            count_grab_bars as f32,
            count_lights as f32,
            bedside_noise_db,
            emergency_reach_db,
            count_curtains as f32,
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_and_bounds_safety() {
        let mut audit = HomeAudit::new();
        for preset in 0..=2 {
            audit.load_preset(preset);
            assert_eq!(audit.get_tiles().len(), GRID_LEN);
            assert_eq!(audit.get_risk().len(), GRID_LEN);
            assert_eq!(audit.get_lux().len(), GRID_LEN);
            assert_eq!(audit.get_db_grid().len(), GRID_LEN);
        }
        assert!(!audit.apply_fix(999, 999, TileType::AntiSkidMat as u8));
        assert!(!audit.load_tiles(&[0; 10]));
        assert!(!audit.load_tiles(&[99; GRID_LEN]));
    }

    #[test]
    fn night_light_wall_occlusion() {
        let mut audit = HomeAudit::new();
        audit.set_night_mode(true);
        assert!(audit.apply_fix(10, 10, TileType::MotionNightLight as u8));
        let lux = audit.get_lux();
        assert!(lux[HomeAudit::idx(11, 10)] > 20.0);
        assert!((lux[HomeAudit::idx(18, 4)] - 4.0).abs() < 0.01);
    }

    #[test]
    fn grab_bar_and_mat_reduce_risk() {
        let mut audit = HomeAudit::new();
        let initial_risk = audit.get_risk()[HomeAudit::idx(16, 10)];
        assert!(initial_risk > 70.0);

        assert!(audit.apply_fix(16, 10, TileType::AntiSkidMat as u8));
        assert!(audit.apply_fix(15, 10, TileType::GrabBarWall as u8));

        let reduced_risk = audit.get_risk()[HomeAudit::idx(16, 10)];
        assert!(reduced_risk < initial_risk * 0.25);
    }

    #[test]
    fn auto_optimize_achieves_high_safety_and_valid_path() {
        let mut audit = HomeAudit::new();
        audit.auto_optimize();
        let summary = audit.get_summary();
        let safety_score = summary[0];
        assert!(
            safety_score > 85.0,
            "Expected safety_score > 85 after auto_optimize, got {safety_score}"
        );
        let path = audit.compute_safe_path();
        assert!(path.len() >= 4);
    }

    #[test]
    fn custom_room_and_paint_tile_work() {
        let mut audit = HomeAudit::new();
        audit.generate_custom_room(14, 18, 1, 10);
        let path = audit.compute_safe_path();
        assert!(path.len() >= 4);

        assert!(audit.paint_tile(16, 16, TileType::Wall as u8));
        assert_eq!(audit.get_tiles()[HomeAudit::idx(16, 16)], TileType::Wall as u8);
        assert!(!audit.paint_tile(0, 5, TileType::Bed as u8));
    }

    #[test]
    fn acoustic_curtain_reduces_bedside_noise_and_emergency_call_reaches_bed() {
        let mut audit = HomeAudit::new();
        audit.set_acoustic_modes(true, false);
        let loud_summary = audit.get_summary();
        let loud_bed_db = loud_summary[7];
        let emergency_db = loud_summary[8];

        // Emergency call from washroom should be audible (> 30 dB) at bedside
        assert!(emergency_db > 30.0, "Expected emergency_db > 30, got {emergency_db}");

        // Replace both StreetWindows with AcousticCurtain (or place curtain over window)
        assert!(audit.apply_fix(0, 9, TileType::AcousticCurtain as u8));
        assert!(audit.apply_fix(0, 10, TileType::AcousticCurtain as u8));
        let quiet_bed_db = audit.get_summary()[7];
        assert!(
            quiet_bed_db < loud_bed_db,
            "Expected AcousticCurtain to lower bedside dB ({quiet_bed_db} < {loud_bed_db})"
        );
    }
}
