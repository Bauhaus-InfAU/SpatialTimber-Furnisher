"""
FALLBACK PIECES
===============
Writes the smaller fallback pieces into ./jsons/ as ordinary library files, derived from the
exported pieces by a stretch along the piece's own axes (u along the wall line, v into the room).
build_library.py then merges them into furniture_library.json like every other piece.

A fallback piece is only used when the room cannot be furnished completely with the regular
pieces; which piece replaces which, and the reduction of points for using one, are set in
furnisher-engine/src/library/default/fallbacks.json.

Each fallback is a piecewise-linear remap through knots (metres in the piece frame): the knots
name the edges that move, everything between them is stretched with them. Example: the bathtub
1.70 -> 1.60 m maps u = [0, 1.70] to [0, 1.60].

Usage:
    python make_fallback_pieces.py      # writes jsons/<type>_<Category>_<Name>.json
    python build_library.py             # merges jsons/ into furniture_library.json
    copy furniture_library.json to furnisher-engine/src/library/default/

Source of the numbers: archive study of the SpatialTimber Building Composer (H203, 2026-11-23):
3 x 4 bathrooms, 5 x 5 children's rooms, 4-square bedrooms and 4 x 4 kitchens fail by 2.5 to 55 cm.
"""

import copy
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
JSONS_DIR = os.path.join(HERE, "jsons")


# ---- the piece frame ------------------------------------------------------------------------------

def frame(v):
    """Origin = first point of the placement line, x along its first segment, y into the room
    (towards the centre of bboxBig)."""
    lp = v["linePlacement"]["points"]
    o = lp[0]
    x = (lp[1][0] - o[0], lp[1][1] - o[1])
    n = math.hypot(*x)
    x = (x[0] / n, x[1] / n)
    bb = v["bboxBig"]["points"]
    c = (sum(p[0] for p in bb) / len(bb) - o[0], sum(p[1] for p in bb) / len(bb) - o[1])
    y = (-x[1], x[0])
    if y[0] * c[0] + y[1] * c[1] < 0:
        y = (-y[0], -y[1])
    return o, x, y


def to_uv(p, f):
    o, x, y = f
    d = (p[0] - o[0], p[1] - o[1])
    return (d[0] * x[0] + d[1] * x[1], d[0] * y[0] + d[1] * y[1])


def from_uv(q, f):
    o, x, y = f
    return [round(o[0] + q[0] * x[0] + q[1] * y[0], 6), round(o[1] + q[0] * x[1] + q[1] * y[1], 6)]


def pw(knots_old, knots_new):
    """Piecewise-linear map through the knots (linear beyond the ends)."""
    ko, kn = list(knots_old), list(knots_new)

    def f(t):
        for i in range(len(ko) - 1):
            if t <= ko[i + 1] + 1e-9 or i == len(ko) - 2:
                a, b, A, B = ko[i], ko[i + 1], kn[i], kn[i + 1]
                return A + (t - a) * (B - A) / (b - a) if b != a else A
        return t
    return f


def ident(t):
    return t


def remap(v, fu, fv):
    f = frame(v)
    v = copy.deepcopy(v)

    def m(p):
        u, w = to_uv(p, f)
        return from_uv((fu(u), fv(w)), f)

    v["linePlacement"]["points"] = [m(p) for p in v["linePlacement"]["points"]]
    for k in ("bboxSmall", "bboxBig"):
        v[k]["points"] = [m(p) for p in v[k]["points"]]
        if "origin" in v[k]:
            v[k]["origin"] = m(v[k]["origin"])
        xs = [p[0] for p in v[k]["points"]]
        ys = [p[1] for p in v[k]["points"]]
        if v[k].get("rotation", 0) % 180 == 0:
            v[k]["width"] = round(max(xs) - min(xs), 6)
            v[k]["height"] = round(max(ys) - min(ys), 6)
    for g in v["geometry"]:
        g["points"] = [m(p) for p in g["points"]]
    return v


def u(old, new):
    return lambda v: remap(v, pw(old, new), ident)


def w(old, new):
    return lambda v: remap(v, ident, pw(old, new))


# ---- the fallback pieces --------------------------------------------------------------------------
# (apartment types, category, source name, new name, {variant index or "all": edit}, description)

FALLBACKS = [
    ([3, 4], "Bathroom", "Bathtube", "Bathtube160",
     {"all": u([0, 1.7], [0, 1.6])},
     "bathtub 1.60 m long instead of 1.70 m"),
    ([1, 2, 3, 4], "Bathroom", "Sinc", "Sinc112",
     {"all": w([0, 0.44, 1.15], [0, 0.44, 1.12])},
     "washbasin with a free area 1.12 m deep instead of 1.15 m (0.68 m in front of the basin)"),
    ([3, 4], "Children", "Bed", "Bed295",
     {"all": u([0, 0.85, 2.95, 3.0], [0, 0.8, 2.9, 2.95])},
     "children's bed with a free strip of 0.80 m at its end instead of 0.85 m"),
    ([1], "Kitchen", "Kitchen", "Kitchen220",
     {"all": w([-0.05, 0, 2.4, 2.45], [-0.05, 0, 2.2, 2.25])},
     "kitchen counter 2.20 m instead of 2.40 m"),
    ([2, 3], "Kitchen", "Kitchen", "Kitchen230",
     {0: u([0, 2.4], [0, 2.3]), 1: w([0, 2.4], [0, 2.3])},
     "L kitchen with a long leg of 2.30 m instead of 2.40 m"),
    ([2, 3, 4], "Bedroom", "Bed", "Bed160",
     {0: u([0, 0.85, 2.85, 3.7], [0, 0.6, 2.2, 2.8]), 1: u([0, 0.8, 2.8, 2.9], [0, 0.6, 2.2, 2.3])},
     "double bed 1.60 m wide with 0.60 m beside it instead of 2.00 m with 0.80 m"),
    # Compact Swiss bathroom (2026-11-27, Bauhaus-Universität Weimar, Grundrisssammlung): measured on the fixtures of
    # 5,150 bathrooms under 4 m² in Swiss Dwellings v3.0.0 (doi:10.5281/zenodo.7788422). Bathtub median 1.64 x 0.70 m
    # (p10 length 1.50), shower median 0.84 x 0.81 (p10 0.74), free depth in front of WC p10 0.62 m and basin p10 0.73 m
    # (kept as before), free space beside the WC p25 0.10 / 0.18 m and beside the basin p25 0.03 / 0.15 m.
    # Source type in brackets: (destination type, source type) where the library has no piece of that type.
    ([1, 2, 3, 4], "Bathroom", "Toilet", "ToiletCH",
     {"all": u([0, 0.25, 0.65, 0.9], [0, 0.15, 0.55, 0.7])},
     "WC with 0.15 m free beside it (free area 0.70 m wide instead of 0.90 m), as in compact Swiss bathrooms"),
    ([1, 2, 3, 4], "Bathroom", "Sinc", "SincCH",
     {"all": lambda v: w([0, 0.44, 1.15], [0, 0.44, 1.12])(u([0, 0.2, 0.7, 0.9], [0, 0.08, 0.58, 0.66])(v))},
     "washbasin with 0.08 m free beside it and 0.68 m in front (free area 0.66 x 1.12 m instead of 0.90 x 1.15 m)"),
    ([3, 4], "Bathroom", "Bathtube", "BathtubeCH",
     {"all": lambda v: w([0, 0.75, 0.9], [0, 0.7, 0.85])(u([0, 1.7], [0, 1.5])(v))},
     "bathtub 1.50 x 0.70 m instead of 1.70 x 0.75 m"),
    ([1, 2, (3, 2), (4, 2)], "Bathroom", "Shower", "ShowerCH",
     {"all": lambda v: w([0, 0.9, 1.275], [0, 0.8, 1.15])(u([0, 0.9], [0, 0.8])(v))},
     "shower 0.80 x 0.80 m instead of 0.90 x 0.90 m"),
    ([4], "WC", "Toilet", "ToiletCH",
     {"all": u([0, 0.25, 0.65, 0.9], [0, 0.15, 0.55, 0.7])},
     "WC with 0.15 m free beside it (free area 0.70 m wide instead of 0.90 m)"),
    ([4], "WC", "Sinc", "SincCH",
     {"all": lambda v: w([0, 0.44, 1.15], [0, 0.44, 1.12])(u([0, 0.2, 0.7, 0.9], [0, 0.08, 0.58, 0.66])(v))},
     "washbasin with 0.08 m free beside it and 0.68 m in front"),
    # Smallest bathroom and WC pieces (2026-12-19, opt-in rules of fallbacks.json): measured on the real fixtures of 518
    # Swiss flats (development part of the KREMLAS floor plan study, Swiss Dwellings v3.0.0): WC washbasin p25 0.48 x 0.32 m,
    # bathroom washbasin p10 0.51 x 0.39 m, toilet length p10 0.54 m, free width beside a toilet p10 0.08 / 0.15 m and beside
    # a basin p10 0.05 / 0.12 m. 0.55 m are kept free in front of each. The free areas of two pieces may overlap.
    ([1, 2, 3, 4], "Bathroom", "Toilet", "ToiletMin",
     {"all": lambda v: w([0, 0.6, 1.2], [0, 0.55, 1.1])(u([0, 0.25, 0.65, 0.9], [0, 0.1, 0.5, 0.6])(v))},
     "WC 0.55 m deep with 0.10 m free beside it and 0.55 m in front (free area 0.60 x 1.10 m)"),
    ([1, 2, 3, 4], "Bathroom", "Sinc", "SincMin",
     {"all": lambda v: w([0, 0.44, 1.15], [0, 0.4, 0.95])(u([0, 0.2, 0.7, 0.9], [0, 0.05, 0.55, 0.6])(v))},
     "washbasin 0.50 x 0.40 m with 0.05 m free beside it and 0.55 m in front"),
    # Single bed 2.00 x 0.90 m with 0.60 m beside it, for small rooms (2026-12-19, opt-in): real second bedrooms of 6 to
    # 9 m2 hold a single bed, not the 1.00 m bed with 0.85 m at its end. (destination category from source category)
    ([3, 4], "Children", "Bed", "BedSingle",
     {"all": lambda v: w([0, 0.05, 1.05, 1.9], [0, 0.05, 0.95, 1.55])(u([0, 0.85, 2.95, 3.0], [0, 0.05, 2.05, 2.1])(v))},
     "single bed 2.00 x 0.90 m with 0.60 m beside it"),
    ([2, 3, 4], ("Bedroom", "Children"), "Bed", "BedSingle",
     {"all": lambda v: w([0, 0.05, 1.05, 1.9], [0, 0.05, 0.95, 1.55])(u([0, 0.85, 2.95, 3.0], [0, 0.05, 2.05, 2.1])(v))},
     "single bed 2.00 x 0.90 m with 0.60 m beside it"),
    # Tub p5 1.47 x 0.62 m, shower p5 to p10 0.67 to 0.71 m.
    ([3, 4], "Bathroom", "Bathtube", "BathtubeMin",
     {"all": lambda v: w([0, 0.75, 0.9], [0, 0.65, 0.8])(u([0, 1.7], [0, 1.45])(v))},
     "bathtub 1.45 x 0.65 m"),
    ([1, 2, (3, 2), (4, 2)], "Bathroom", "Shower", "ShowerMin",
     {"all": lambda v: w([0, 0.9, 1.275], [0, 0.7, 1.05])(u([0, 0.9], [0, 0.7])(v))},
     "shower 0.70 x 0.70 m"),
    ([4], "WC", "Toilet", "ToiletMin",
     {"all": lambda v: w([0, 0.6, 1.2], [0, 0.55, 1.1])(u([0, 0.25, 0.65, 0.9], [0, 0.1, 0.5, 0.6])(v))},
     "WC 0.55 m deep with 0.10 m free beside it and 0.55 m in front (free area 0.60 x 1.10 m)"),
    ([4], "WC", "Sinc", "SincMin",
     {"all": lambda v: w([0, 0.44, 1.15], [0, 0.32, 0.87])(u([0, 0.2, 0.7, 0.9], [0, 0.05, 0.5, 0.55])(v))},
     "hand basin 0.45 x 0.32 m with 0.05 m free beside it and 0.55 m in front"),
]


def main():
    written = []
    for types, cat, src, new, edits, desc in FALLBACKS:
        cat, cs = cat if isinstance(cat, tuple) else (cat, cat)
        for t in types:
            t, ts = t if isinstance(t, tuple) else (t, t)
            if cs != cat:
                ts = max(3, ts)                       # children's pieces exist for types 3 and 4
            path = os.path.join(JSONS_DIR, f"{ts}_{cs}_{src}.json")
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            assert data["furnitureName"] == src and data["category"] == cs and data["apartmentType"] == ts, path
            out = copy.deepcopy(data)
            out["apartmentType"], out["category"] = t, cat
            for piece in out["pieces"]:
                piece["apartmentType"], piece["category"] = t, cat
            out["furnitureName"] = new
            out["fallbackOf"] = src
            out["description"] = desc
            for piece in out["pieces"]:
                piece["furnitureName"] = new
                vs = piece["variants"]
                for i in range(len(vs)):
                    ed = edits.get("all") or edits.get(i)
                    if ed is not None:
                        vs[i] = ed(vs[i])
            dst = os.path.join(JSONS_DIR, f"{t}_{cat}_{new}.json")
            with open(dst, "w", encoding="utf-8") as f:
                json.dump(out, f, indent=2, ensure_ascii=False)
                f.write("\n")
            written.append(os.path.basename(dst))
    print(f"{len(written)} fallback pieces written to {JSONS_DIR}:")
    for n in written:
        print("  " + n)


if __name__ == "__main__":
    main()
