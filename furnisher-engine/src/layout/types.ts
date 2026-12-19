// ─── Primitive geometry ───────────────────────────────────────────────────────

export type Point2D = [number, number];

export interface Segment {
  start: Point2D;
  end:   Point2D;
}

export type DoorSwing = "near" | "far" | "out";

// ─── Room ─────────────────────────────────────────────────────────────────────

export type RoomName =
  | "Bedroom"
  | "Living room"
  | "Bathroom"
  | "WC"
  | "Kitchen"
  | "Children 1"
  | "Children 2"
  | "Children 3"
  | "Children 4";

export type ApartmentLabel =
  | "Studio (living)"
  | "Studio (bedroom)"
  | "1-Bedroom"
  | "2-Bedroom"
  | "3-Bedroom"
  | "4-Bedroom"
  | "5-Bedroom";

/** A single room as produced by the room generator. */
export interface Room {
  name:     RoomName;
  /** Closed polygon — last point does NOT repeat the first. */
  polygon:  Point2D[];
  /**
   * Points on walls where doors sit.
   * Optional — when omitted the engine skips door-swing subtraction and
   * door-obstacle checks, treating the room as if it has no door constraint.
   */
  doors?:   Point2D[];
  /**
   * The door zone is the quarter circle the leaf actually sweeps (hinge at the jamb nearer a room corner)
   * instead of the full dw x dw square. Pieces still keep out of it; the corner opposite the hinge is free.
   * Set from the request's `doorSwingArc` (2026-11-27, compact Swiss bathrooms).
   */
  doorArc?: boolean;
  /**
   * How each door opens (same order as `doors`): "near" = hinge at the jamb nearer a room corner (default), "far" = hinge
   * at the other jamb, "out" = the leaf opens out of the room or slides (DOOR_OUT_DEPTH stays free behind it).
   * Set by the dense search (2026-12-19): a floor plan fixes where a door is, not which way it opens.
   */
  doorSwing?: DoorSwing[];
  /** Width of this room's doors (m); default: doorWidth(name). Set to 0.7 for bathrooms and WCs by the compact standard. */
  doorLeaf?: number;
  /**
   * Alternatives to try first for a step that has several ("Bathtube | Shower"), matched by name prefix:
   * ["Bathtube"] for a bathroom that has a tub in the source plan, ["Shower"] for one with a shower.
   * Ways that place the preferred piece (also its compact or nearest-type version) come first; when none is
   * complete, the room is furnished as without a preference. Default: none, as before (2026-11-30, Swiss Dwellings).
   */
  prefer?: string[];
  /**
   * Center points of windows on walls.
   * Used to exclude wall segments from wardrobe placement only.
   */
  windows?: Point2D[];
  /**
   * Stretches of this room's boundary that have no wall: the opening between
   * an open kitchen and the living room it belongs to. Each entry is one
   * straight piece [start, end] lying on a polygon edge (a wall may be open
   * only in part, so a piece need not span a whole edge). The kitchen and the
   * living room each carry their own side of the same opening.
   *
   * Optional — when omitted or empty the room is treated as fully walled.
   * When present on a Kitchen, the kitchen step uses the modular placer and
   * no counter module may back onto an open piece; on a Living room, wall-
   * backed furniture may not back onto one. See engine/openKitchen.ts.
   */
  openSegments?: [Point2D, Point2D][];
  /**
   * True for a kitchen that is open to the living room. Its kitchen step is
   * built only from 0.6 m modules (kitchenFlex.ts) under the open-kitchen
   * rules — never from library presets — even when no opening could be
   * located (`openSegments` empty: every wall is then usable).
   */
  openKitchen?: boolean;
  /**
   * Other stretches of the outline without a wall, one list per neighbouring space (e.g. a kitchen niche open to the
   * hall or to the only room of a studio). Read only with keepWays (2026-12-19).
   */
  access?: [Point2D, Point2D][][];
  /** A layout counts only when one way connects every access with every piece and no piece stands across an opening (way.ts). */
  keepWays?: boolean;
  /** Floor in front of a neighbouring kitchen's counter: free of footprints, like a door zone. */
  keepClear?: Point2D[][];
  /**
   * Floor areas taken by a neighbouring room's furniture (e.g. the bar stools
   * of an open kitchen standing on the living-room side of the opening).
   * Subtracted from the room before its first piece is placed.
   */
  reserved?: Point2D[][];
}

/** Full output of one generateApartment() call. */
export interface Apartment {
  label:   ApartmentLabel;
  rooms:   Room[];
}
