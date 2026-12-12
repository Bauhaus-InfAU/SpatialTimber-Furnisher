/**
 * subtraction.ts
 * ──────────────
 * Boolean polygon subtraction for Stage-4 room updates.
 *
 * Uses the `polygon-clipping` library (Clipper-based, floating-point native)
 * for correct multi-polygon difference operations.
 *
 * The custom hand-rolled `notchPolygon` implementation is kept below but
 * disabled — see the DISABLED IMPLEMENTATION section at the bottom.
 */

import polygonClipping from "polygon-clipping";
import type { MultiPolygon, Ring } from "polygon-clipping";

const { difference: _rawDifference, intersection: _rawIntersection } = polygonClipping;

// ─── Robust boolean difference ─────────────────────────────────────────────
//
// `polygon-clipping` (0.15.x) has a well-known floating-point robustness bug:
// on many perfectly valid inputs it throws "Unable to complete output ring".
// In this engine it fired on essentially ANY non-axis-aligned room — a plain
// rectangle rotated by 0.5° was enough to kill placement — because the cutout
// polygons the placer generates against slanted walls carry irrational
// coordinates the sweep-line can't stitch.
//
// The fix: snap every operand to a fine grid before clipping. Grid-aligned
// coordinates avoid the degenerate comparisons that trip the library, and a
// 1e-5 m grid (0.01 mm) is far below any meaningful furniture tolerance.
// We try progressively coarser grids as a fallback ladder; if all fail we
// throw the original error so callers (per-room isolation, app furnishError)
// still see it — but in practice the first grid resolves it.

type Nested = number | Nested[];

function snapGeom(g: any, grid: number): any {
  // Bottoms out at a [x, y] coordinate pair; snaps every coordinate to `grid`.
  if (typeof g[0] === "number") {
    return [Math.round(g[0] / grid) * grid, Math.round(g[1] / grid) * grid];
  }
  return g.map((child: Nested) => snapGeom(child, grid));
}

function rotateGeom(g: any, cos: number, sin: number): any {
  if (typeof g[0] === "number") {
    return [g[0] * cos - g[1] * sin, g[0] * sin + g[1] * cos];
  }
  return g.map((child: Nested) => rotateGeom(child, cos, sin));
}

const SNAP_LADDER = [1e-5, 1e-4, 1e-6, 1e-3];
// Tiny rotations to break exact-symmetry degeneracies (e.g. a rectangle at 45°)
// that grid-snapping alone cannot resolve. Operands are rotated in, clipped,
// and the result is rotated back into the original frame.
const ROT_LADDER = [0.013, -0.019, 0.037];

function difference(subject: any, ...clips: any[]): any {
  let lastErr: unknown;
  for (const grid of SNAP_LADDER) {
    try {
      return _rawDifference(
        snapGeom(subject, grid),
        ...clips.map((c) => snapGeom(c, grid)),
      );
    } catch (e) {
      lastErr = e;
    }
  }
  for (const deg of ROT_LADDER) {
    const a = (deg * Math.PI) / 180;
    const cos = Math.cos(a), sin = Math.sin(a);
    try {
      const res = _rawDifference(
        snapGeom(rotateGeom(subject, cos, sin), 1e-6),
        ...clips.map((c) => snapGeom(rotateGeom(c, cos, sin), 1e-6)),
      );
      return rotateGeom(res, cos, -sin); // rotate result back into original frame
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}
import type { Point2D, Room } from "../layout/types";
import type { PlacedFurniture } from "./types";
import { getDoorRectangles } from "./placer";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function ringSignedArea(ring: Ring): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function pickLargest(mp: MultiPolygon): Point2D[] {
  if (mp.length === 0) return [];
  let best = mp[0];
  let bestArea = Math.abs(ringSignedArea(best[0]));
  for (const poly of mp.slice(1)) {
    const a = Math.abs(ringSignedArea(poly[0]));
    if (a > bestArea) { bestArea = a; best = poly; }
  }
  return best[0] as Point2D[];
}

function toClipPoly(pts: Point2D[]): Ring[] {
  return [pts as Ring];
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Subtract `cutout` from `poly` and return the outer ring of the largest
 * resulting polygon. Returns an empty array if the subtraction leaves nothing.
 */
export function subtractPolygon(poly: Point2D[], cutout: Point2D[]): Point2D[] {
  const result = difference(toClipPoly(poly), toClipPoly(cutout));
  return pickLargest(result);
}

/** Boolean intersection, with the same snapping ladder as `difference`. */
function intersection(a: any, b: any): any {
  let lastErr: unknown;
  for (const grid of SNAP_LADDER) {
    try {
      return _rawIntersection(snapGeom(a, grid), snapGeom(b, grid));
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/** Area (m²) two simple polygons share; 0 when they only touch along an edge. */
export function overlapArea(a: Point2D[], b: Point2D[]): number {
  if (a.length < 3 || b.length < 3) return 0;
  const mp = intersection(toClipPoly(a), toClipPoly(b)) as MultiPolygon;
  let area = 0;
  for (const poly of mp) {
    area += Math.abs(ringSignedArea(poly[0]));
    for (const hole of poly.slice(1)) area -= Math.abs(ringSignedArea(hole));
  }
  return area;
}

/**
 * Subtract several cutouts from `poly` and return the outer ring of EVERY
 * resulting polygon (not just the largest). Needed when a cut can split one
 * polygon into several pieces — e.g. punching a door opening through the middle
 * of a wall leaves the wall in two parts, both of which must be kept.
 */
export function subtractPolygonAll(poly: Point2D[], cutouts: Point2D[][]): Point2D[][] {
  if (cutouts.length === 0) return [poly];
  const result = difference(toClipPoly(poly), ...cutouts.map(toClipPoly)) as MultiPolygon;
  return result
    .map((p) => p[0] as Point2D[])
    .filter((ring) => ring && ring.length >= 3);
}

/**
 * Computes updated room polygons after subtracting one placed furniture piece.
 *
 *   roomFull — room_polygon − smallCutout
 *   roomRdc  — room_polygon − doorRect − largeCutout
 */
export function subtractPlacement(
  room: Room,
  placed: PlacedFurniture,
): { roomFull: Point2D[]; roomRdc: Point2D[] } {
  const doorRects = getDoorRectangles(room);

  const fullResult = difference(
    toClipPoly(room.polygon),
    toClipPoly(placed.smallCutout),
  );

  const rdcResult = difference(
    toClipPoly(room.polygon),
    ...doorRects.map(toClipPoly),
    toClipPoly(placed.largeCutout),
  );

  return {
    roomFull: pickLargest(fullResult),
    roomRdc:  pickLargest(rdcResult),
  };
}
