// Tests of the app interface in src/core.ts: furnish(request, rules), defaultRules(), checkPlacement().
// Run: node --test test/   (bundles src/core.ts with esbuild into a temp folder first)
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const HERE = dirname(fileURLToPath(import.meta.url));
const req = () => JSON.parse(readFileSync(resolve(HERE, "../debug_req.json"), "utf8"));
let E;

before(async () => {
  const out = join(mkdtempSync(join(tmpdir(), "furnisher-test-")), "core.mjs");
  const raw = { name: "raw-md", setup(b) {
    b.onResolve({ filter: /\.md\?raw$/ }, (a) => ({ path: resolve(a.resolveDir, a.path.replace(/\?raw$/, "")), namespace: "raw-md" }));
    b.onLoad({ filter: /.*/, namespace: "raw-md" }, (a) => ({ contents: readFileSync(a.path, "utf8"), loader: "text" })); } };
  await build({ entryPoints: [resolve(HERE, "../src/core.ts")], bundle: true, format: "esm", platform: "node", outfile: out, plugins: [raw], logLevel: "error" });
  E = await import(pathToFileURL(out).href);
  console.log = console.debug = console.info = () => {};
});

test("without rules, furnish answers as processRequest, and as with the engine's own rules", () => {
  const a = E.processRequest(req());
  assert.deepEqual(E.furnish(req()), a);
  assert.deepEqual(E.furnish(req(), E.defaultRules()), a);
});

test("rules last for one call only", () => {
  const a = E.processRequest(req());
  const rules = E.defaultRules();
  for (const k of Object.keys(rules.pipeline)) rules.pipeline[k] = rules.pipeline[k].slice(0, 1);
  E.furnish(req(), rules);
  assert.deepEqual(E.processRequest(req()), a);
});

test("weights replace the level weights of a room's steps", () => {
  const a = E.processRequest(req());
  const bed = a.rooms.find((r) => r.name === "Bedroom");
  assert.ok(bed.stepScores.length >= 2);
  const w = bed.stepScores.map((_, i) => (i === 1 ? 1 : 0));
  const b = E.furnish(req(), { weights: { Bedroom: w } }).rooms.find((r) => r.name === "Bedroom");
  assert.deepEqual(b.stepScores.map((s) => s.levelWeight), w);
  const want = Math.round(b.stepScores[1].nodeScore * 1000) / 10 - (b.fallback?.penaltyPoints ?? 0);
  assert.equal(b.score, Math.max(0, Math.round(want * 10) / 10));
  // a weight list of the wrong length is ignored
  const c = E.furnish(req(), { weights: { Bedroom: [1] } }).rooms.find((r) => r.name === "Bedroom");
  assert.deepEqual(c, bed);
});

test("levelWeights gives the scorer's defaults", () => {
  assert.deepEqual(E.levelWeights("Bedroom", 2), [0.6, 0.4]);
  assert.deepEqual(E.levelWeights("Children 1", 2), [0.7, 0.3]);
  assert.deepEqual(E.levelWeights("WC", 4), [0.25, 0.25, 0.25, 0.25]);
});

test("a placement order of the caller's is used", () => {
  const rules = E.defaultRules();
  const n = rules.pipeline.Bedroom.length;
  assert.ok(n >= 2);
  rules.pipeline.Bedroom = rules.pipeline.Bedroom.slice(0, n - 1);
  const b = E.furnish(req(), rules).rooms.find((r) => r.name === "Bedroom");
  assert.equal(b.steps.length, n - 1);
});

test("a furniture library of the caller's is used (a bed too deep for every room is not placed)", () => {
  const rules = E.defaultRules();
  const bump = (o) => { if (Array.isArray(o)) o.forEach(bump); else if (o && typeof o === "object") {
    if (/^Bed/.test(o.furnitureName ?? "")) for (const p of o.pieces ?? []) for (const v of p.variants ?? [])
      for (const key of ["bboxBig", "bboxSmall"]) v[key].points = v[key].points.map(([x, y]) => [x * 20, y * 20]);
    Object.values(o).forEach(bump); } };
  bump(rules.library);
  const a = E.processRequest(req()).rooms.find((r) => r.name === "Bedroom");
  const b = E.furnish(req(), rules).rooms.find((r) => r.name === "Bedroom");
  assert.ok(a.steps[0].optionCount > 0);
  assert.equal(b.steps[0].optionCount, 0);
});

const roomOf = (name) => { const r = req(), a = E.processRequest(r), i = a.rooms.findIndex((x) => x.name === name);
  return { room: r.rooms[i], doors: r.doors, steps: a.rooms[i].steps.filter((s) => s.smallBbox.length) }; };
const move = (s, dx, dy) => ({ ...s, bbox: s.bbox.map(([x, y]) => [x + dx, y + dy]), smallBbox: s.smallBbox.map(([x, y]) => [x + dx, y + dy]) });

test("checkPlacement accepts the engine's own placements", () => {
  for (const name of ["Bedroom", "Bathroom", "WC", "Living room", "Children 1"]) {
    const { room, doors, steps } = roomOf(name);
    steps.forEach((p, i) => {
      const r = E.checkPlacement({ room, doors, piece: p, others: steps.filter((_, k) => k !== i) });
      assert.deepEqual(r, { ok: true, violations: [] }, `${name}: ${p.furnitureName}`);
    });
  }
});

test("checkPlacement finds a piece away from the walls, outside the room, and on another piece", () => {
  const { room, doors, steps } = roomOf("Bedroom");
  const [bed, other] = steps;
  const xs = room.polygon.map((p) => p[0]), ys = room.polygon.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const bx = bed.smallBbox.reduce((s, p) => s + p[0], 0) / 4, by = bed.smallBbox.reduce((s, p) => s + p[1], 0) / 4;
  const codes = (piece, others = []) => E.checkPlacement({ room, doors, piece, others }).violations.map((v) => v.code);
  assert.ok(codes(move(bed, 50, 0)).includes("outside-room"));
  const ox = other.smallBbox.reduce((s, p) => s + p[0], 0) / 4, oy = other.smallBbox.reduce((s, p) => s + p[1], 0) / 4;
  assert.ok(codes(move(bed, ox - bx, oy - by), [other]).includes("overlaps-piece"));
  const mid = move(bed, cx - bx, cy - by);
  const c = codes(mid);
  assert.ok(c.includes("off-wall") || c.includes("outside-room") || c.includes("free-area-outside-room"), c.join());
});

test("checkPlacement leaves fitted kitchens to the engine", () => {
  const { room, doors, steps } = roomOf("Kitchen");
  const k = steps.find((s) => /^Kitchen/.test(s.furnitureName));
  assert.deepEqual(E.checkPlacement({ room, doors, piece: k }).violations, [{ code: "fitted" }]);
});
