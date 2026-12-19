// Tests of the dense search and the standard of real flats (engine/denseSearch.ts, furnish.ts). Run by test/dense-search.mjs.
import { furnishApartment, type ApartmentRequest, type RoomOut } from "../../../furnisher-engine/src/engine/apartment";
import { convexSharedArea, denseSearch, wayTester } from "../../../furnisher-engine/src/engine/denseSearch";
import { waysKept } from "../../../furnisher-engine/src/engine/way";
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
  const dense = one("Living room", rect(6, 6), [[3, 0]], 3, { denseSearch: true, compactStandard: true });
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

// 4. The standard of real flats only where it is switched on, and it costs points.
{
  const off = one("Living room", rect(5.72, 4.07), [[3, 0]], 4, { denseSearch: true });
  const on  = one("Living room", rect(5.72, 4.07), [[3, 0]], 4, { denseSearch: true, compactStandard: true });
  check("smaller pieces are off by default", !off.furnished);
  check("smaller pieces furnish the room at 2 points", on.furnished && /-of-type-3$/.test(on.fallback?.id ?? "") && on.fallback?.penaltyPoints === 2, on.fallback);
}

// 5. The standard set by real flats (compactStandard): guest WC, compact bathroom, kitchenette, pieces shared by two rooms.
{
  const real: Partial<ApartmentRequest> = { denseSearch: true, compactStandard: true };
  const wc = (more: Partial<ApartmentRequest>) => one("WC", rect(0.95, 1.7), [[0.475, 0]], 3, more);
  check("a real guest WC of 0.95 x 1.70 m fails the old standard", !wc({ denseSearch: true }).furnished);
  check("... and is furnished by the new one", wc(real).furnished && wc(real).fallback?.id === "wc-min", wc(real).fallback);
  check("a WC of 0.80 x 0.90 m is furnished by neither", !one("WC", rect(0.8, 0.9), [[0.4, 0]], 3, real).furnished);
  check("a bathroom of 1.20 x 1.30 m is furnished by neither", !one("Bathroom", rect(1.2, 1.3), [[0.5, 0]], 3, real).furnished);
  const kitchen = (w: number) => one("Kitchen", rect(w, 1.1), [], 1, real);
  check("kitchenette on a wall of 1.85 m", kitchen(1.85).furnished && kitchen(1.85).fallback?.id === "kitchenette", kitchen(1.85).fallback);
  check("no kitchen on walls of 1.70 m", !kitchen(1.7).furnished);

  // A bathroom too small for a toilet counts only when another room of the flat has one.
  const bath = { name: "Bathroom", polygon: rect(1.3, 1.5), doors: [[0.5, 0]] as Point2D[], prefer: ["Bathtube"] };
  const wcRoom = { name: "WC", polygon: rect(1, 1.8).map(([x, y]) => [x + 5, y] as Point2D), doors: [[5.5, 0]] as Point2D[] };
  const alone = furnishApartment({ rooms: [bath], aptType: 3, doorSwingArc: true, ...real }).rooms[0];
  const both = furnishApartment({ rooms: [bath, wcRoom], aptType: 3, doorSwingArc: true, ...real }).rooms[0];
  check("a bathroom without toilet only beside a WC", !alone.furnished && both.furnished && both.shared?.[0] === "Toilet", [alone.fallback, both.shared]);
}

// 6. A room's own doors: a neighbour's door near the wall does not count.
{
  const room = { name: "WC", polygon: rect(1.2, 1.8) }, doors: Point2D[] = [[0.6, 0], [-0.3, 1.2]];
  const all = furnishApartment({ rooms: [room], doors, aptType: 3, doorSwingArc: true }).rooms[0];
  const own = furnishApartment({ rooms: [{ ...room, doors: [doors[0]] }], doors, aptType: 3, doorSwingArc: true }).rooms[0];
  check("own doors", all.doors.length === 2 && own.doors.length === 1);
}

// 7. keepWays (2026-12-19, after Reinhard König's review of 58 furnished plans): no piece stands across a side without a wall.
{
  const std: Partial<ApartmentRequest> = { denseSearch: true, compactStandard: true };
  const kitchenPoly = rect(1.3, 2.4), side: [Point2D, Point2D] = [[1.3, 0], [1.3, 2.4]];
  const roomPoly = rect(3.2, 4).map(([x, y]) => [x + 1.3, y] as Point2D), back: [Point2D, Point2D] = [[1.3, 0], [1.3, 2.4]];
  const req = (keepWays: boolean) => furnishApartment({ aptType: 1, doorSwingArc: true, ...std, keepWays, rooms: [
    { name: "Kitchen", polygon: kitchenPoly, doors: [], access: [[side]] },
    { name: "Bedroom", polygon: roomPoly, doors: [[3, 4]], windows: [[4.5, 2]], access: [[back]] }] }).rooms;
  const boxes = (r: { steps: { smallBbox: Point2D[] }[] }) => r.steps.map(s => s.smallBbox);
  const [k, b] = req(true);
  check("keepWays: kitchen and room furnished", k.furnished && b.furnished, [k.fallback, b.fallback]);
  const kr: Room = { name: "Kitchen", polygon: kitchenPoly, doors: [], access: [[side]] }, br: Room = { name: "Bedroom", polygon: roomPoly, doors: [[3, 4]], access: [[back]] };
  check("keepWays: way kept in both", waysKept(kr, boxes(k)) && waysKept(br, boxes(b)));
  const across: Point2D[][] = [[[0.7, 0], [1.3, 0], [1.3, 2.4], [0.7, 2.4]]];
  check("a counter across the opening is refused", !waysKept(kr, across));
  check("a counter on the wall opposite is accepted", waysKept(kr, [[[0, 0], [0.6, 0], [0.6, 2.4], [0, 2.4]]]));
  // A bathtub across a narrow bathroom cuts off the washbasin behind it.
  const bath: Room = { name: "Bathroom", polygon: rect(1.7, 3), doors: [[0.5, 0]] };
  const tub: Point2D[] = [[0, 1.2], [1.7, 1.2], [1.7, 1.9], [0, 1.9]], basin: Point2D[] = [[0.5, 2.6], [1.1, 2.6], [1.1, 3], [0.5, 3]];
  check("a bathtub may not cut off the washbasin", !waysKept(bath, [tub, basin]) && waysKept(bath, [tub]));
  const single = (w: number, h: number) => one("Bedroom", rect(w, h), [[0.5, 0]], 1, { ...std, keepWays: true }).fallback?.id;
  check("a single bed only in a small main bedroom", single(1.9, 5.5) === "bedroom-single-bed" && single(1.9, 8) !== "bedroom-single-bed", [single(1.9, 5.5), single(1.9, 8)]);
}

process.exitCode = failed ? 1 : 0;
