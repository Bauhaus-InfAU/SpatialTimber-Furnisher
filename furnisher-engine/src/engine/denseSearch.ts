// ─── Dense search: the same pieces at (nearly) every position ────────────────
//
// The regular search (placer.ts, furnish.ts) offers a piece only two or three
// positions on the longest usable stretch of each wall, and it offers a
// freestanding piece only the edges of the polygon the earlier pieces leave.
// Rooms with several doors can stay incomplete although the pieces fit.
//
// denseSearch tries the same pieces, with the same footprints and clearances,
// at every position on a fine raster: wall-backed pieces along every wall,
// freestanding ones on a grid in both directions. The rules are the engine's:
//
//   • a footprint lies in the room, off every door zone, off reserved floor,
//     off every other footprint and off every other piece's clearance zone;
//   • a clearance zone lies in the room and off every other footprint
//     (clearance zones may overlap each other and door zones);
//   • wall-backed pieces stand with their whole footprint against one wall;
//     a wardrobe does not stand in front of a window.
//
// One rule is added: a way PASSAGE wide connects all doors with each other and
// with every piece. Layouts are ranked by how little their clearance zones
// overlap each other and the door zones; the first that passes is taken.
//
// A living room that opens onto a kitchen keeps the opening free as in
// pipeline.ts (nothing backs onto it, a freestanding piece keeps MOUTH_CLEAR
// off it, a passage stays open). Not used for kitchens: a counter stands in a
// corner or is built from modules.
//
// Prof. Dr. Reinhard König in collaboration with Claude by Anthropic, 2026-12-19

import type { Point2D, Room } from "../layout/types";
import type { FurnitureEntry, FurnitureVariant } from "../library/types";
import { defaultLibrary, defaultPipeline } from "../library/loader";
import { resolvePipelineStep, roomNameToCategory } from "../library/lookup";
import { getDoorZones, insetInside, mirrorVariant, placeOnLine, pointInPolygon, placeCornerVariant, isCornerVariant } from "./placer";
import type { PipelineOptions } from "./pipeline";
import { FREESTANDING_FURNITURE, MOUTH_CLEAR } from "./pipeline";
import { passageOk } from "./kitchenFlex";
import { backsOntoOpening, polySegDist } from "./openKitchen";
import type { PipelineWithOptions, PlacementOption } from "./types";

/** Raster along walls (m); the ends of a wall and the edges of door zones are tried as well. */
export const WALL_STEP = 0.05;
/** Grid for freestanding pieces (m). */
export const FREE_STEP = 0.1;
/** Width of the way that connects the doors and the pieces (m). */
export const PASSAGE = 0.6;
/** Bounds: search nodes visited, layouts kept, layouts tested for the way. */
const MAX_NODES = 4_000_000, MAX_LAYOUTS = 4000, MAX_WAY_TESTS = 120;

const EPS = 1e-3;

/** One possible position of a piece: its placement and its zones' extents. */
interface Spot {
  option: PlacementOption;
  small:  Point2D[];
  big:    Point2D[];
  sBox:   Box;
  bBox:   Box;
  /** Clearance shared with door zones (m²). */
  cost:   number;
}
interface Box { x0: number; y0: number; x1: number; y1: number }

const boxOf = (p: Point2D[]): Box => {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of p) { if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y; }
  return b;
};
const boxesApart = (a: Box, b: Box) => a.x1 <= b.x0 + EPS || b.x1 <= a.x0 + EPS || a.y1 <= b.y0 + EPS || b.y1 <= a.y0 + EPS;

/** Two convex polygons share floor (separating axis test, 1 mm tolerance). */
function convexOverlap(p: Point2D[], q: Point2D[]): boolean {
  for (const poly of [p, q]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 1e-9) continue;
      const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of p) { const d = v[0] * nx + v[1] * ny; if (d < a0) a0 = d; if (d > a1) a1 = d; }
      for (const v of q) { const d = v[0] * nx + v[1] * ny; if (d < b0) b0 = d; if (d > b1) b1 = d; }
      if (a1 <= b0 + EPS || b1 <= a0 + EPS) return false;
    }
  }
  return true;
}

const signedArea = (p: Point2D[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

/** Floor two convex polygons share (Sutherland–Hodgman), m². */
export function convexSharedArea(p: Point2D[], q: Point2D[]): number {
  const clip = signedArea(q) < 0 ? [...q].reverse() : q;
  let out: Point2D[] = p;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const side = (v: Point2D) => (b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0]);
    const next: Point2D[] = [];
    for (let j = 0; j < out.length; j++) {
      const c = out[j], d = out[(j + 1) % out.length], sc = side(c), sd = side(d);
      if (sc >= 0) next.push(c);
      if ((sc >= 0) !== (sd >= 0)) { const t = sc / (sc - sd); next.push([c[0] + t * (d[0] - c[0]), c[1] + t * (d[1] - c[1])]); }
    }
    out = next;
  }
  return out.length >= 3 ? Math.abs(signedArea(out)) : 0;
}

/** The pieces do not interfere: no footprint in the other's clearance zone (which contains the footprint). */
function compatible(a: Spot, b: Spot): boolean {
  if (!boxesApart(a.sBox, b.bBox) && convexOverlap(a.small, b.big)) return false;
  if (!boxesApart(b.sBox, a.bBox) && convexOverlap(b.small, a.big)) return false;
  return boxesApart(a.sBox, b.sBox) || !convexOverlap(a.small, b.small);
}

// ─── Positions of one piece ──────────────────────────────────────────────────

function spotsOf(room: Room, entry: FurnitureEntry, freestanding: boolean, zones: Point2D[][]): Spot[] {
  const piece = entry.pieces[0];
  if (!piece) return [];
  const poly = room.polygon, openSegs = room.openSegments ?? [];
  const keepOff = [...zones, ...(room.reserved ?? [])];
  const keepBox = keepOff.map(boxOf);
  const out: Spot[] = [];
  const seen = new Set<string>();

  const tryOption = (option: PlacementOption) => {
    const small = option.placed.transformedSmallBbox, big = option.placed.transformedBbox;
    const sBox = boxOf(small), bBox = boxOf(big);
    const key = [sBox.x0, sBox.y0, sBox.x1, sBox.y1, bBox.x0, bBox.y0, bBox.x1, bBox.y1].map(v => v.toFixed(2)).join(",");
    if (seen.has(key)) return;
    seen.add(key);
    if (keepOff.some((z, i) => !boxesApart(sBox, keepBox[i]) && convexOverlap(small, z))) return;
    if ((room.reserved ?? []).some(z => convexOverlap(big, z))) return;
    if (!insetInside(small, poly) || !insetInside(big, poly)) return;
    if (freestanding ? openSegs.some(([a, b]) => polySegDist(small, a, b) < MOUTH_CLEAR) : backsOntoOpening(option.placed, openSegs)) return;
    if (!passageOk(openSegs, [small, ...(room.reserved ?? [])])) return;
    let cost = 0;
    zones.forEach((z, i) => { if (!boxesApart(bBox, keepBox[i])) cost += convexSharedArea(big, z); });
    out.push({ option, small, big, sBox, bBox, cost });
  };

  const ways = [false, true].flatMap(mirror => piece.variants.map((v, vi) => ({ v, vi, mirror })));
  for (const { v, vi, mirror } of ways) {
    if (isCornerVariant(v)) {
      for (const o of placeCornerVariant(room, entry, mirror ? mirrorVariant(v) : v, vi, { collisionPolygon: poly, edgePolygon: poly })) tryOption(o);
      continue;
    }
    if (freestanding) { freeSpots(poly, entry, v, vi, mirror, tryOption); continue; }
    wallSpots(room, entry, v, vi, mirror, keepOff, tryOption);
  }
  return out;
}

/** Footprint extent of a piece placed on the line a→b with its start at a, measured along a→b. */
function extentAlong(pts: Point2D[], a: Point2D, dir: Point2D): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { const t = (p[0] - a[0]) * dir[0] + (p[1] - a[1]) * dir[1]; if (t < lo) lo = t; if (t > hi) hi = t; }
  return [lo, hi];
}

/** Half the width of a window in front of which no wardrobe stands (as placer.ts). */
const WINDOW_HALF = 0.75;

function wallSpots(room: Room, entry: FurnitureEntry, v: FurnitureVariant, vi: number, mirror: boolean, keepOff: Point2D[][], emit: (o: PlacementOption) => void) {
  const poly = room.polygon, n = poly.length;
  const ccw = signedArea(poly) > 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.3) continue;
    const dir: Point2D = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const normal: Point2D = ccw ? [-dir[1], dir[0]] : [dir[1], -dir[0]];
    const at = (t: number) => placeOnLine(entry, v, vi, [a[0] + dir[0] * t, a[1] + dir[1] * t], dir, normal, [a, b], mirror);
    const [lo, hi] = extentAlong(at(0).placed.transformedSmallBbox, a, dir);
    const tMin = -lo, tMax = len - hi;                       // whole footprint along this wall
    if (tMax < tMin - 1e-6) continue;
    const ts = [tMin, tMax];
    for (let t = tMin + WALL_STEP; t < tMax; t += WALL_STEP) ts.push(t);
    for (const z of keepOff) {                                // flush beside a door zone or reserved floor
      const [z0, z1] = extentAlong(z, a, dir);
      for (const t of [z0 - hi, z1 - lo]) if (t > tMin && t < tMax) ts.push(t);
    }
    const windows = entry.furnitureName !== "Wardrobe" ? [] : (room.windows ?? []).flatMap((w) => {
      const t = (w[0] - a[0]) * dir[0] + (w[1] - a[1]) * dir[1], d = Math.abs((w[0] - a[0]) * normal[0] + (w[1] - a[1]) * normal[1]);
      return d < 0.15 && t > -WINDOW_HALF && t < len + WINDOW_HALF ? [t] : [];
    });
    for (const t of ts) {
      if (windows.some(w => t + hi > w - WINDOW_HALF && t + lo < w + WINDOW_HALF)) continue;
      emit(at(t));
    }
  }
}

function freeSpots(poly: Point2D[], entry: FurnitureEntry, v: FurnitureVariant, vi: number, mirror: boolean, emit: (o: PlacementOption) => void) {
  // The grid follows the room's longest wall; the piece stands in its four directions.
  let dir: Point2D = [1, 0], origin: Point2D = poly[0], best = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) { best = l; dir = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; origin = a; }
  }
  const nor: Point2D = [-dir[1], dir[0]];
  const [u0, u1] = extentAlong(poly, origin, dir), [w0, w1] = extentAlong(poly, origin, nor);
  const dirs: Point2D[] = [dir, nor, [-dir[0], -dir[1]], [-nor[0], -nor[1]]];
  for (const d of dirs) {
    const n: Point2D = [-d[1], d[0]];
    const zero = placeOnLine(entry, v, vi, origin, d, n, [origin, origin], mirror).placed.transformedBbox;
    const [bu0, bu1] = extentAlong(zero, origin, dir), [bw0, bw1] = extentAlong(zero, origin, nor);
    const steps = (from: number, to: number) => {
      const r: number[] = [];
      if (to < from - 1e-6) return r;
      for (let t = from; t < to - 1e-6; t += FREE_STEP) r.push(t);
      r.push(to);
      return r;
    };
    for (const u of steps(u0 - bu0, u1 - bu1)) {
      for (const w of steps(w0 - bw0, w1 - bw1)) {
        const p: Point2D = [origin[0] + dir[0] * u + nor[0] * w, origin[1] + dir[1] * u + nor[1] * w];
        emit(placeOnLine(entry, v, vi, p, d, n, [p, p], mirror));
      }
    }
  }
}

// ─── The way through the room ────────────────────────────────────────────────

/** Grid of the way test (m): finer where the way is narrower than PASSAGE. */
const CELL_WIDE = 0.1, CELL_NARROW = 0.05;

function segDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const polyDist = (p: Point2D, q: Point2D[]) => (pointInPolygon(p, q) ? 0 : Math.min(...q.map((a, i) => segDist(p, a, q[(i + 1) % q.length]))));

/** Tests layouts of one room: is there one way, PASSAGE wide, from every door to every other and to every piece? */
export function wayTester(room: Room, passage = PASSAGE): (footprints: Point2D[][]) => boolean {
  const poly = room.polygon, r = passage / 2 - 0.01, CELL = passage < PASSAGE ? CELL_NARROW : CELL_WIDE;
  const b = boxOf(poly), nx = Math.ceil((b.x1 - b.x0) / CELL) + 1, ny = Math.ceil((b.y1 - b.y0) / CELL) + 1;
  const base = new Uint8Array(nx * ny);
  const at = (i: number): Point2D => [b.x0 + (i % nx) * CELL, b.y0 + Math.floor(i / nx) * CELL];
  for (let i = 0; i < base.length; i++) {
    const p = at(i);
    if (pointInPolygon(p, poly) && poly.every((a, k) => segDist(p, a, poly[(k + 1) % poly.length]) >= r)) base[i] = 1;
  }
  const near = (p: Point2D, d: number) => { const out: number[] = []; for (let i = 0; i < base.length; i++) if (base[i] && Math.hypot(at(i)[0] - p[0], at(i)[1] - p[1]) <= d) out.push(i); return out; };
  const doors = (room.doors ?? []).map(d => near(d, 0.5)).filter(s => s.length);
  return (footprints) => {
    const free = base.slice();
    for (const f of footprints) {
      const fb = boxOf(f);
      for (let i = 0; i < free.length; i++) {
        if (!free[i]) continue;
        const p = at(i);
        if (p[0] < fb.x0 - r || p[0] > fb.x1 + r || p[1] < fb.y0 - r || p[1] > fb.y1 + r) continue;
        if (polyDist(p, f) < r) free[i] = 0;
      }
    }
    // Every stretch of free floor at the first door counts as a start (a pocket beside it may be cut off from the way).
    const starts = doors.length ? doors[0].filter(i => free[i]) : free.indexOf(1) >= 0 ? [free.indexOf(1)] : [];
    const tried = new Uint8Array(free.length);
    return starts.some((start) => {
    if (tried[start]) return false;
    const seen = new Uint8Array(free.length), queue = [start];
    seen[start] = tried[start] = 1;
    while (queue.length) {
      const i = queue.pop()!, x = i % nx;
      for (const j of [x > 0 ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, i - nx, i + nx]) if (j >= 0 && j < free.length && free[j] && !seen[j]) { seen[j] = tried[j] = 1; queue.push(j); }
    }
    if (!doors.every(d => d.some(i => seen[i]))) return false;
    return footprints.every((f) => { for (let i = 0; i < seen.length; i++) if (seen[i] && polyDist(at(i), f) <= r + 0.15) return true; return false; });
    });
  };
}

// ─── Search ──────────────────────────────────────────────────────────────────

/**
 * The room's pieces (the regular ones, or those of opts.pieces) at any
 * position: the complete layout whose clearance zones overlap least, or null.
 */
export function denseSearch(room: Room, aptType: number, opts: PipelineOptions = {}): PipelineWithOptions | null {
  const category = roomNameToCategory(room.name);
  if (category === "Kitchen") return null;
  const section = room.name.startsWith("Children") ? "Children" : room.name;
  const steps = (opts.pipeline ?? defaultPipeline)[section] ?? [];
  if (!steps.length) return null;
  const zones = getDoorZones(room);

  const names: string[] = [], spots: Spot[][] = [];
  for (const alts of steps) {
    const found = resolvePipelineStep(opts.library ?? defaultLibrary, aptType, category, alts, opts.pieces);
    if (!found) return null;
    const s = spotsOf(room, found.entry, FREESTANDING_FURNITURE.has(found.name), zones);
    if (!s.length) return null;
    s.sort((a, b) => a.cost - b.cost);
    names.push(found.name);
    spots.push(s);
  }

  const layouts: { pick: number[]; cost: number }[] = [];
  let nodes = 0;
  const visit = (pick: number[], cands: number[][], cost: number) => {
    const i = pick.length;
    if (i === spots.length) { layouts.push({ pick: [...pick], cost }); return; }
    for (const k of cands[i]) {
      if (nodes > MAX_NODES || layouts.length >= MAX_LAYOUTS * 10) return;
      const s = spots[i][k];
      let c = cost + s.cost;
      for (let j = 0; j < i; j++) { const o = spots[j][pick[j]]; if (!boxesApart(o.bBox, s.bBox)) c += convexSharedArea(o.big, s.big); }
      const next = cands.map((list, j) => (j <= i ? list : list.filter((m) => { nodes++; return compatible(s, spots[j][m]); })));
      if (next.slice(i + 1).some(l => !l.length)) continue;
      visit([...pick, k], next, c);
    }
  };
  visit([], spots.map(s => s.map((_, k) => k)), 0);
  if (!layouts.length) return null;
  layouts.sort((a, b) => a.cost - b.cost);

  const passes = wayTester(room, opts.passage);
  // The best layouts first, then samples of the rest (neighbouring layouts fail together).
  const order = layouts.slice(0, MAX_WAY_TESTS / 2);
  const rest = layouts.slice(order.length), stride = Math.max(1, Math.floor(rest.length / (MAX_WAY_TESTS / 2)));
  for (let i = 0; i < rest.length; i += stride) order.push(rest[i]);
  const best = order.find((l) => {
    const footprints = l.pick.map((k, i) => spots[i][k].small);
    return passageOk(room.openSegments ?? [], [...footprints, ...(room.reserved ?? [])]) && passes(footprints);
  });
  if (!best) return null;

  return {
    steps: names.map((furnitureName, i) => {
      const selected = spots[i][best.pick[i]];
      const others = spots[i].filter(s => s !== selected && best.pick.every((k, j) => j >= i || compatible(spots[j][k], s)));
      return { furnitureName, allOptions: [selected, ...others.slice(0, 20)].map(s => s.option), selectedIndex: 0, selected: selected.option };
    }),
    warnings: ["Furnished by the dense search"],
  };
}
