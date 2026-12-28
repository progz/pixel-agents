/**
 * Pure seat-placement helpers, extracted from OfficeState so they can be unit
 * tested without pulling the canvas/DOM-touching engine into the Node test
 * project (mirrors officeCanvasCursor.ts). Structural types keep this module
 * dependency-free — OfficeState's real Seat/Character satisfy them.
 */

export interface SeatLike {
  seatCol: number;
  seatRow: number;
  assigned: boolean;
}

export interface AnchorLike {
  seatId: string | null;
  tileCol: number;
  tileRow: number;
}

/**
 * The tile a teammate should cluster around: its lead's SEAT when the lead has
 * one, otherwise the lead's live tile. A lead is assigned its seat at creation
 * but may still be walking toward it when the teammate is placed; anchoring to
 * the stable seat (not the transient walking tile) keeps clustering deterministic
 * so a closer free seat can't open up once the lead lands. Returns undefined when
 * there is no anchor at all.
 */
export function anchorTile(
  anchor: AnchorLike | undefined,
  seats: ReadonlyMap<string, SeatLike>,
): { col: number; row: number } | undefined {
  if (!anchor) return undefined;
  const seat = anchor.seatId ? seats.get(anchor.seatId) : undefined;
  return seat
    ? { col: seat.seatCol, row: seat.seatRow }
    : { col: anchor.tileCol, row: anchor.tileRow };
}

/** A seat that may be given, as chooseSeatNear weighs it. */
export interface SeatCandidate {
  uid: string;
  col: number;
  row: number;
  /** It has a workstation of its own (a PC). */
  hasPc: boolean;
  /** That PC has the user's live PC shell. */
  panelInUse: boolean;
  /** The Area it stands in, or null. */
  area: string | null;
}

/**
 * The seat for whoever works for someone else (a Teammate by its Lead, a
 * Sub-agent by its parent), among the free seats in `candidates`: one at a PC
 * before one without; then in the anchor's Area, before one in no Area, before
 * one in another Area; then the closest (Manhattan; the first listed wins a
 * tie). A PC whose terminal the user has open comes after everything else.
 * Seats `reachable` turns down are skipped. Null when none is left.
 */
export function chooseSeatNear(
  candidates: readonly SeatCandidate[],
  anchor: { col: number; row: number; area: string | null },
  reachable: (uid: string) => boolean = () => true,
): string | null {
  const rank = (seat: SeatCandidate): number[] => [
    seat.panelInUse ? 1 : 0,
    seat.hasPc ? 0 : 1,
    seat.area === anchor.area ? 0 : seat.area === null ? 1 : 2,
    Math.abs(seat.col - anchor.col) + Math.abs(seat.row - anchor.row),
  ];
  const ranked = candidates.map((seat) => ({ uid: seat.uid, rank: rank(seat) }));
  ranked.sort((a, b) => {
    const differs = a.rank.findIndex((value, i) => value !== b.rank[i]);
    return differs < 0 ? 0 : a.rank[differs] - b.rank[differs];
  });
  return ranked.find((seat) => reachable(seat.uid))?.uid ?? null;
}
