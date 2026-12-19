// ─── The way through a room ──────────────────────────────────────────────────
//
// A layout is usable only when one way connects every access of the room with
// every other and with every piece. Accesses are the doors, the opening between
// kitchen and living room (openSegments) and the other stretches without a wall
// (Room.access). Used by the dense search and, with Room.keepWays, by every way
// of furnishing a room.
//
// Prof. Dr. Reinhard König in collaboration with Claude by Anthropic, 2026-12-19

import type { Point2D, Room } from "../layout/types";
import { pointInPolygon } from "./placer";
import { freePassage } from "./openKitchen";

/** Width of the way that connects the doors and the pieces (m). */
export const PASSAGE = 0.6;
/** The same in small rooms: the narrowest ways in real Swiss bathrooms and guest WCs. */
const PASSAGE_BATH = 0.5, PASSAGE_WC = 0.45;
/** Free width an opening without a wall keeps (m; all of it when it is narrower). */
export const ACCESS_PASSAGE = 0.7;
/** Grid of the way test (m): finer where the way is narrower than PASSAGE. */
const CELL_WIDE = 0.1, CELL_NARROW = 0.05;

export const passageOf = (room: Room): number => (room.name === "WC" ? PASSAGE_WC : room.name === "Bathroom" ? PASSAGE_BATH : PASSAGE);

type Seg = [Point2D, Point2D];

export function segDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const polyDist = (p: Point2D, q: Point2D[]) => (pointInPolygon(p, q) ? 0 : Math.min(...q.map((a, i) => segDist(p, a, q[(i + 1) % q.length]))));

/** Every stretch of the outline without a wall, per neighbouring space. */
const openings = (room: Room): Seg[][] => [...(room.openSegments?.length ? [room.openSegments] : []), ...(room.access ?? [])];

/** Parts of the edge a→b covered by one of the segments (t from a, m), sorted. */
function covered(a: Point2D, b: Point2D, segs: Seg[]): [number, number][] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), u: Point2D = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const t = (p: Point2D) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1], d = (p: Point2D) => Math.abs((p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0]);
  return segs.filter(s => d(s[0]) < 0.05 && d(s[1]) < 0.05)
    .map((s): [number, number] => [Math.max(0, Math.min(t(s[0]), t(s[1]))), Math.min(L, Math.max(t(s[0]), t(s[1])))])
    .filter(([x, y]) => y - x > 0.01).sort((x, y) => x[0] - y[0]);
}

/** The outline without its openings. */
function walls(poly: Point2D[], segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-9) return;
    const at = (t: number): Point2D => [a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L];
    let from = 0;
    for (const [x, y] of covered(a, b, segs)) { if (x > from + 1e-6) out.push([at(from), at(x)]); from = Math.max(from, y); }
    if (from < L - 1e-6) out.push([at(from), b]);
  });
  return out;
}

/** Tests layouts of one room: is there one way, `passage` wide, from every access to every other and to every piece? */
export function wayTester(room: Room, passage = PASSAGE): (footprints: Point2D[][]) => boolean {
  const poly = room.polygon, r = passage / 2 - 0.01, CELL = passage < PASSAGE ? CELL_NARROW : CELL_WIDE;
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
  const nx = Math.ceil((Math.max(...xs) - x0) / CELL) + 1, ny = Math.ceil((Math.max(...ys) - y0) / CELL) + 1;
  const base = new Uint8Array(nx * ny), open = openings(room), W = walls(poly, open.flat());
  const at = (i: number): Point2D => [x0 + (i % nx) * CELL, y0 + Math.floor(i / nx) * CELL];
  for (let i = 0; i < base.length; i++) {
    const p = at(i);
    if (pointInPolygon(p, poly) && W.every(([a, b]) => segDist(p, a, b) >= r)) base[i] = 1;
  }
  const near = (dist: (p: Point2D) => number) => { const out: number[] = []; for (let i = 0; i < base.length; i++) if (base[i] && dist(at(i)) <= 0.5) out.push(i); return out; };
  const ports = [...(room.doors ?? []).map(d => near(p => Math.hypot(p[0] - d[0], p[1] - d[1]))),
                 ...open.map(segs => near(p => Math.min(...segs.map(([a, b]) => segDist(p, a, b)))))].filter(s => s.length);
  return (footprints) => {
    const free = base.slice();
    for (const f of footprints) {
      const fx = f.map(p => p[0]), fy = f.map(p => p[1]);
      const bx0 = Math.min(...fx) - r, bx1 = Math.max(...fx) + r, by0 = Math.min(...fy) - r, by1 = Math.max(...fy) + r;
      for (let i = 0; i < free.length; i++) {
        if (!free[i]) continue;
        const p = at(i);
        if (p[0] < bx0 || p[0] > bx1 || p[1] < by0 || p[1] > by1) continue;
        if (polyDist(p, f) < r) free[i] = 0;
      }
    }
    // Every stretch of free floor at the first access counts as a start (a pocket beside it may be cut off from the way).
    const starts = ports.length ? ports[0].filter(i => free[i]) : free.indexOf(1) >= 0 ? [free.indexOf(1)] : [];
    const tried = new Uint8Array(free.length);
    return starts.some((start) => {
      if (tried[start]) return false;
      const seen = new Uint8Array(free.length), queue = [start];
      seen[start] = tried[start] = 1;
      while (queue.length) {
        const i = queue.pop()!, x = i % nx;
        for (const j of [x > 0 ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, i - nx, i + nx]) if (j >= 0 && j < free.length && free[j] && !seen[j]) { seen[j] = tried[j] = 1; queue.push(j); }
      }
      if (!ports.every(d => d.some(i => seen[i]))) return false;
      return footprints.every((f) => { for (let i = 0; i < seen.length; i++) if (seen[i] && polyDist(at(i), f) <= r + 0.15) return true; return false; });
    });
  };
}

const testers = new WeakMap<Point2D[], Map<string, ReturnType<typeof wayTester>>>();
/** wayTester, built once per outline, accesses and width. */
function testerOf(room: Room): ReturnType<typeof wayTester> {
  const key = JSON.stringify([passageOf(room), room.doors, room.openSegments, room.access]);
  const m = testers.get(room.polygon) ?? new Map<string, ReturnType<typeof wayTester>>();
  testers.set(room.polygon, m);
  if (!m.has(key)) m.set(key, wayTester(room, passageOf(room)));
  return m.get(key)!;
}

/** A washbasin under a window leaves no place for the mirror, a bed in front of one is draughty: avoided where possible. */
export const atWindow = (room: Room, piece: string, footprint: Point2D[]): boolean =>
  /^(Sinc|Bed)/.test(piece) && (room.windows ?? []).some(w => polyDist(w, footprint) < 0.35);

/** Longest end face a piece may turn to an opening (m): a counter or wardrobe may end there, not stand across it. */
const END_FACE = 0.75;

/** A footprint stands across a stretch without a wall. */
export function acrossAccess(room: Room, footprint: Point2D[]): boolean {
  const segs = (room.access ?? []).flat();
  return segs.length > 0 && footprint.some((a, i) => {
    const b = footprint[(i + 1) % footprint.length];
    return Math.hypot(b[0] - a[0], b[1] - a[1]) > END_FACE && covered(a, b, segs).reduce((s, [x, y]) => s + y - x, 0) > 0.1;
  });
}

/** Room.keepWays: no piece stands across an opening, each opening keeps its passage, and one way connects everything. */
export function waysKept(room: Room, footprints: Point2D[][]): boolean {
  if (footprints.some(f => acrossAccess(room, f))) return false;
  for (const segs of room.access ?? []) {
    const longest = Math.max(...segs.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1])));
    if (freePassage(segs, footprints) < Math.min(ACCESS_PASSAGE, longest) - 1e-6) return false;
  }
  return testerOf(room)(footprints);
}
