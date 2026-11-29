/* tslint:disable */
/* eslint-disable */

export class HomeAudit {
    free(): void;
    [Symbol.dispose](): void;
    apply_fix(x: number, y: number, tool: number): boolean;
    auto_optimize(): void;
    compute_safe_path(): Uint8Array;
    generate_custom_room(bed_w: number, bed_h: number, bath_side: number, door_y: number): void;
    get_db_grid(): Float32Array;
    get_lux(): Float32Array;
    get_risk(): Float32Array;
    get_summary(): Float32Array;
    get_tiles(): Uint8Array;
    height(): number;
    load_preset(preset: number): void;
    load_tiles(tiles: Uint8Array | number[]): boolean;
    constructor();
    paint_tile(x: number, y: number, tile_type: number): boolean;
    recompute(): void;
    set_acoustic_modes(traffic: boolean, emergency_test: boolean): void;
    set_night_mode(enabled: boolean): void;
    set_tile(x: number, y: number, tool: number): boolean;
    set_uses_walker(enabled: boolean): void;
    width(): number;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_homeaudit_free: (a: number, b: number) => void;
    readonly homeaudit_apply_fix: (a: number, b: number, c: number, d: number) => number;
    readonly homeaudit_auto_optimize: (a: number) => void;
    readonly homeaudit_compute_safe_path: (a: number) => [number, number];
    readonly homeaudit_generate_custom_room: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly homeaudit_get_db_grid: (a: number) => [number, number];
    readonly homeaudit_get_lux: (a: number) => [number, number];
    readonly homeaudit_get_risk: (a: number) => [number, number];
    readonly homeaudit_get_summary: (a: number) => [number, number];
    readonly homeaudit_get_tiles: (a: number) => [number, number];
    readonly homeaudit_height: (a: number) => number;
    readonly homeaudit_load_preset: (a: number, b: number) => void;
    readonly homeaudit_load_tiles: (a: number, b: number, c: number) => number;
    readonly homeaudit_new: () => number;
    readonly homeaudit_paint_tile: (a: number, b: number, c: number, d: number) => number;
    readonly homeaudit_recompute: (a: number) => void;
    readonly homeaudit_set_acoustic_modes: (a: number, b: number, c: number) => void;
    readonly homeaudit_set_night_mode: (a: number, b: number) => void;
    readonly homeaudit_set_tile: (a: number, b: number, c: number, d: number) => number;
    readonly homeaudit_set_uses_walker: (a: number, b: number) => void;
    readonly homeaudit_width: (a: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
