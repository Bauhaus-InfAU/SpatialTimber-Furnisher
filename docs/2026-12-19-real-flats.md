# The update of 2026-12-19: the standard of real flats

How to furnish a flat so that nearly every real flat passes, and what changed in the engine. Written for people and coding agents who open the repository without any other context. By Prof. Dr. Reinhard König in collaboration with Claude by Anthropic.

## In short

Set `realFlats: true` in a batch request (or `doorSwingArc`, `denseSearch`, `compactStandard` and `keepWays` in a call of `furnishApartment`). All options are off by default. One correction applies always: no furniture in front of a door (below).

```
cd furnisher-for-rhino/engine-cli && npm install && node build.mjs
node dist/furnisher-batch.cjs requests.jsonl results.jsonl --geometry
```

One request per line (metres, polygons counter-clockwise, first point not repeated):

```json
{"id": "a", "aptType": 1, "realFlats": true, "rooms": [
  {"name": "Kitchen", "polygon": [[0,0],[1.3,0],[1.3,2.4],[0,2.4]], "doors": [], "access": [[[[1.3,0],[1.3,2.4]]]]},
  {"name": "Bedroom", "polygon": [[1.3,0],[4.5,0],[4.5,4],[1.3,4]], "doors": [[3,4]], "windows": [[4.5,2]], "access": [[[[1.3,0],[1.3,2.4]]]]}]}
```

- `rooms[].doors`: the room's own doors. Without it every door closer than 0.4 m counts, also a neighbour's.
- `rooms[].access`: the sides without a wall, one list of segments per neighbouring space. Both rooms name the side. Not for an open kitchen beside the living room: give the kitchen `"open": true` instead.
- `aptType`: number of bedrooms, 1 to 4. A flat has one living room per storey.
- Turn the flat to the main direction of its walls before the call, and the furniture back afterwards.
- A flat passes when every room in the answer has `furnished: true`.

## What the options do

| Option | Effect |
|---|---|
| `denseSearch` | A room the regular search leaves incomplete is searched again over nearly all positions, with the same pieces and clearances. |
| `compactStandard` | When that fails too, the sizes of real flats apply: smaller sofas and tables, kitchens of 0.6 m modules, small washbasins and showers, a single bed in a main bedroom of up to 14 m², bathroom and WC doors 0.7 m wide or opening outwards, a piece that another room of the flat already has. |
| `keepWays` | Every layout leaves one way between all doors, open sides and pieces: 0.6 m wide, 0.5 m in bathrooms, 0.45 m in WCs. No piece stands across an open side, and 0.7 m of it stays free. Washbasins and beds avoid windows where they can. A studio may have a kitchen of two modules. |

Always on: a door point that lay a hair inside the room was overlooked, and furniture could stand in the doorway. This is corrected, also for kitchen counters and bedside tables. Results of earlier versions can therefore change for such rooms.

## Measured

Storeys of real Swiss flats (Swiss Dwellings v3.0.0, doi:10.5281/zenodo.7788422) in which every room could be furnished. "Before" is commit `b0c2b38` with `doorSwingArc`. The rules were developed on the first set; the other two served as checks, but were looked at during the work.

| Set | Storeys | Before | With `realFlats` |
|---|---|---|---|
| development | 518 | 47.5 % | 97.1 % |
| check 1 | 555 | 49.4 % | 95.9 % |
| check 2 | 580 | 44.5 % | 94.1 % |

The same development set made smaller on purpose, to see whether the standard still tells bad plans from good ones:

| Change | Before | With `realFlats` |
|---|---|---|
| both sides 90 % | 17.0 % | 90.7 % |
| both sides 80 % | 1.4 % | 67.4 % |
| both sides 70 % | 0.0 % | 17.0 % |
| one direction 75 % | 7.9 % | 82.2 % |

So "can be furnished" is a lower limit, not a sign of quality: a flat that fails is too tight by the measure of real flats, but a flat that passes may still have narrow halls or rooms that are too small. Check widths and areas separately.

Most rooms that stay empty are bathrooms, WCs and kitchens with less floor than their pieces need. The median time per storey is about 1.2 s, single storeys take up to 44 s.

`keepWays` follows a review of 58 furnished plans by Reinhard König: counters had stood across open sides, and a bathtub had cut off the washbasin.

## Tests

In `furnisher-for-rhino/engine-cli`: `node test/run.mjs` (app and CLI agree) and `node test/dense-search.mjs` (the rules above).
