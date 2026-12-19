// Tests of the dense search and the softer standard (engine/denseSearch.ts, furnish.ts). Run by test/dense-search.mjs.
import { furnishApartment, type ApartmentRequest, type RoomOut } from "../../../furnisher-engine/src/engine/apartment";
import { convexSharedArea, denseSearch, wayTester } from "../../../furnisher-engine/src/engine/denseSearch";
import { getDoorZones, insetInside } from "../../../furnisher-engine/src/engine/placer";
import type { Point2D, Room } from "../../../furnisher-engine/src/layout/types";

let failed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { if (!ok) failed++; console.log(ok ? "ok  " : "FAIL", name, ok ? "" : more); };
const rect = (w: number, h: number): Point2D[] => [[0, 0], [w, 0], [w, h], [0, h]];
const one = (name: string, polygon: Point2D[], doors: Point2D[], aptType: number, more: Partial<ApartmentRequest> = {}): RoomOut =>
  furnishApartment({ rooms: [{ name, polygon }], doors, aptType, doorSwingArc: true, ...more }).rooms[0];

// 1. The options are off by default, and a room complete without them is never changed.
{
  const plain = one("Living room", rect(6, 6), [[3, 0]], 3);
  const dense = one("Living room", rect(6, 6), [[3, 0]], 3, { denseSearch: true, oneSizeSmaller: true });
  check("a complete room stays byte-identical", plain.furnished && JSON.stringify(plain) === JSON.stringify(dense));
}

// 2. Every layout of the dense search keeps the engine's rules (rooms of many sizes, doors and turns).
{
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let found = 0;
  const bad: string[] = [];
  for (let k = 0; k < 240; k++) {
    const name = (["Living room", "Bathroom", "WC", "Bedroom", "Children 1"] as const)[k % 5];
    const [w0, h0] = name === "Living room" ? [3.5, 3.5] : name === "WC" ? [1, 1.4] : name === "Bathroom" ? [1.6, 2] : [2.4, 3];
    const w = w0 + rnd() * 2, h = h0 + rnd() * 2, deg = k % 3 === 2 ? rnd() * 90 : 0;
    const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
    const turn = (p: Point2D): Point2D => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
    const poly = (name === "Living room" && k % 2 ? [[0, 0], [w, 0], [w, h], [w * 0.5, h], [w * 0.5, h * 0.7], [0, h * 0.7]] as Point2D[] : rect(w, h)).map(turn);
    const doors = ([[0.5 + rnd() * (w - 1), 0], [w, 0.5 + rnd() * (h - 1)]] as Point2D[]).slice(0, name === "Living room" ? 2 : 1).map(turn);
    const room: Room = { name, polygon: poly, doors, doorArc: true };
    const r = denseSearch(room, 1 + (k % 4), { polygonSimplified: true });
    if (!r) continue;
    found++;
    const small = r.steps.map(t => t.selected!.placed.transformedSmallBbox), big = r.steps.map(t => t.selected!.placed.transformedBbox);
    const zones = getDoorZones(room);
    small.forEach((f, i) => {
      if (!insetInside(f, poly) || !insetInside(big[i], poly)) bad.push(`${k} ${name}: piece ${i} outside`);
      if (zones.some(z => convexSharedArea(f, z) > 0.01)) bad.push(`${k} ${name}: piece ${i} in a door zone`);
      big.forEach((b, j) => { if (i !== j && convexSharedArea(f, b) > 0.01) bad.push(`${k} ${name}: piece ${i} in the clearance of ${j}`); });
    });
    if (!wayTester(room)(small)) bad.push(`${k} ${name}: no way`);
  }
  check(`dense layouts keep the rules (${found} of 240 rooms)`, found > 60 && !bad.length, bad.slice(0, 5));
}

// 3. The way test: a bar across the room closes it, a gap of 0.6 m opens it.
{
  const room: Room = { name: "Living room", polygon: rect(4, 6), doors: [[2, 0], [2, 6]] };
  const bar = (x: number): Point2D[][] => [[[0, 2.8], [x, 2.8], [x, 3.2], [0, 3.2]]];
  check("way: closed", !wayTester(room)(bar(4)));
  check("way: 0.4 m is too narrow", !wayTester(room)(bar(3.6)));
  check("way: 0.7 m is enough", wayTester(room)(bar(3.3)));
}

// 4. The softer standard only where it is switched on, and it costs points.
{
  const off = one("Living room", rect(5.72, 4.07), [[3, 0]], 4, { denseSearch: true });
  const on  = one("Living room", rect(5.72, 4.07), [[3, 0]], 4, { denseSearch: true, oneSizeSmaller: true });
  check("smaller pieces are off by default", !off.furnished);
  check("smaller pieces furnish the room at 2 points", on.furnished && /-of-type-3$/.test(on.fallback?.id ?? "") && on.fallback?.penaltyPoints === 2, on.fallback);
}

process.exitCode = failed ? 1 : 0;
