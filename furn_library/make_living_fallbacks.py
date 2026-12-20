"""
LIVING ROOM FALLBACK PIECES (proposal, scratch study of 2026-12-19)
====================================================================
Writes the smaller living room pieces into ./jsons/ as ordinary library files, the way make_fallback_pieces.py
does for the bathroom, the kitchen and the beds: derived from the exported pieces by a stretch along the piece's
own axes (u along the wall line, v into the room). One piece (Dining4) also drops the chair at the head of the table.
build_library.py then merges them into furniture_library.json like every other piece.

Usage:
    python make_living_fallbacks.py     # writes jsons/<type>_Livingroom_<Name>.json
    python build_library.py             # merges jsons/ into furniture_library.json
"""
import copy
import json
import os

from make_fallback_pieces import JSONS_DIR, frame, to_uv, remap, pw, ident


def uv(old_u, new_u, old_v, new_v):
    return lambda v: remap(v, pw(old_u, new_u) if old_u else ident, pw(old_v, new_v) if old_v else ident)


def drop_beyond_v(v, v_min):
    """Remove the geometry that lies wholly at or beyond v_min (metres into the room in the piece frame)."""
    f = frame(v)
    v = copy.deepcopy(v)
    v["geometry"] = [g for g in v["geometry"] if min(to_uv(p, f)[1] for p in g["points"]) < v_min - 1e-6]
    return v


def then(*fs):
    def run(v):
        for f in fs:
            v = f(v)
        return v
    return run


# (apartment types, source name, new name, {variant index or "all": edit}, description)
LIVING = [
    # the table with 0.40 m free around it instead of 0.50 m (types 1 to 3) or 0.46 m (type 4)
    ([1, 2], "Dining", "DiningC",
     {"all": uv([0, 0.5, 1.9, 2.4], [0, 0.4, 1.8, 2.2], [0, 0.8, 1.4], [0, 0.8, 1.3])},
     "dining table for 2 with 0.40 m free at its sides and 0.50 m in front (instead of 0.50 m and 0.60 m): 2.20 x 1.30 m"),
    ([3], "Dining", "DiningC",
     {"all": uv([0, 0.5, 1.9, 2.4], [0, 0.4, 1.8, 2.2], [0, 1.6, 2.1], [0, 1.6, 2.0])},
     "dining table for 5 with 0.40 m free around it (instead of 0.50 m): 2.20 x 2.00 m"),
    ([4], "Dining", "DiningC",
     {"all": uv([0, 0.464, 1.864, 2.328], [0, 0.364, 1.764, 2.128], [0, 0.458, 2.358, 2.716], [0, 0.358, 2.258, 2.516])},
     "dining table for 6 with 0.36 m free around it (instead of 0.46 m): 2.13 x 2.52 m"),
    # the table for 4: the table for 5 without the chair at its head
    ([3], "Dining", "Dining4",
     {"all": then(lambda v: drop_beyond_v(v, 1.3), uv(None, None, [0, 1.3, 1.6, 2.1], [0, 1.3, 1.3, 1.8]))},
     "dining table for 4 (the table for 5 without the chair at its head): 2.40 x 1.80 m"),
    # the sofa group with less free floor in front and beside it
    ([2], "Sofa", "SofaC",
     {"all": uv([0, 0.4, 2.5, 2.9], [0, 0.3, 2.4, 2.7], [0, 1.8, 2.8], [0, 1.8, 2.5])},
     "sofa and coffee table with 0.70 m free in front and 0.30 m at the sides (instead of 1.00 m and 0.40 m): 2.70 x 2.50 m"),
    ([3], "Sofa", "SofaC",
     {0: uv([0, 1.0, 4.1], [0, 0.5, 3.6], [0, 1.8, 2.8], [0, 1.8, 2.5]),
      1: uv([0, 3.1, 4.1], [0, 3.1, 3.6], [0, 1.8, 2.8], [0, 1.8, 2.5]),
      2: uv([0, 0.5, 3.6, 4.1], [0, 0.25, 3.35, 3.6], [0, 1.8, 2.8], [0, 1.8, 2.5])},
     "sofa, coffee table and one armchair with 0.70 m free in front and 0.50 m beside (instead of 1.00 m and 1.00 m): 3.60 x 2.50 m"),
    ([4], "Sofa", "SofaC",
     {0: uv([0, 1.0, 3.1, 4.1], [0, 0.5, 2.6, 3.1], [0, 3.1, 4.1], [0, 3.1, 3.6]),
      1: uv(None, None, [0, 1.8, 2.8], [0, 1.8, 2.5])},
     "sofa, coffee table and two armchairs with less free floor: 3.10 x 3.60 m (armchairs opposite, instead of 4.10 x 4.10 m) or 4.10 x 2.50 m (armchairs at the ends, instead of 4.10 x 2.80 m)"),
]


def main():
    written = []
    for types, src, new, edits, desc in LIVING:
        for t in types:
            with open(os.path.join(JSONS_DIR, f"{t}_Livingroom_{src}.json"), encoding="utf-8") as f:
                data = json.load(f)
            assert data["furnitureName"] == src and data["apartmentType"] == t
            out = copy.deepcopy(data)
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
            dst = os.path.join(JSONS_DIR, f"{t}_Livingroom_{new}.json")
            with open(dst, "w", encoding="utf-8") as f:
                json.dump(out, f, indent=2, ensure_ascii=False)
                f.write("\n")
            written.append(os.path.basename(dst))
    print(f"{len(written)} living room fallback pieces written to {JSONS_DIR}:")
    for n in written:
        print("  " + n)


if __name__ == "__main__":
    main()
