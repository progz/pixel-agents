/**
 * One generated room: what it is made of, and whether the one standing in a
 * layout is still what the office built.
 *
 * A room is entirely derived from its spec (place, door, number of posts), so
 * any size it ever had can be rebuilt to compare with: a room that matches one
 * is ours (maybe out of date, from a stale save), anything else was edited by
 * hand. Posts keep their place whatever the size: a room grows by whole rows,
 * downwards.
 */

import { catalogEntry, type FurnitureCatalog } from '../layout/catalog.js';
import type {
  CarpetTile,
  ColorValue,
  OfficeLayout,
  PlacedFurniture,
  TileType as TileTypeVal,
} from '../layout/types.js';
import { TileType } from '../layout/types.js';
import {
  MEETING_BOARD,
  MEETING_POSTS_PER_ROW,
  MEETING_ROOM_ID,
  MEETING_TINT,
  POST_CHAIR,
  POST_DESK,
  POST_PC,
  ROOM_FLOOR,
  ROOM_POSTS_PER_ROW,
  ROOM_SHELF,
  ROOM_TINTS,
  ROOM_UID_PREFIX,
} from './constants.js';

/** Which wall the opening is in. Side and top ones never move as a room grows. */
export type RoomDoor = 'left' | 'right' | 'top';

export interface RoomSpec {
  /** Part of its furniture's uids. */
  id: string;
  col: number;
  row: number;
  door: RoomDoor;
  posts: number;
  /** Its Area's label, unique in the layout. */
  label: string;
  /** Index into ROOM_TINTS (unused by the meeting room). */
  tint: number;
}

/** The office's walls, which the rooms' take after. */
export interface WallLook {
  set: number;
  color: ColorValue;
}

export interface Rect {
  col: number;
  row: number;
  cols: number;
  rows: number;
}

/** A tile of a room, as the layout's parallel arrays hold it. */
export interface RoomTile {
  col: number;
  row: number;
  tile: TileTypeVal;
  color: ColorValue;
  wallSet: number | null;
  area: string | null;
  carpet: CarpetTile | null;
}

const POST_COLS = 3;
const POST_ROWS = 3;

const isMeeting = (spec: Pick<RoomSpec, 'id'>): boolean => spec.id === MEETING_ROOM_ID;
const perRow = (spec: Pick<RoomSpec, 'id'>): number =>
  isMeeting(spec) ? MEETING_POSTS_PER_ROW : ROOM_POSTS_PER_ROW;

/** Width and height of a room with `posts` posts: two walls, an aisle down the
 *  door's side and one along the bottom. */
export function roomSize(id: string, posts: number): { cols: number; rows: number } {
  const per = perRow({ id });
  return { cols: per * POST_COLS + 3, rows: Math.ceil(posts / per) * POST_ROWS + 3 };
}

export function roomRect(spec: RoomSpec, posts = spec.posts): Rect {
  return { col: spec.col, row: spec.row, ...roomSize(spec.id, posts) };
}

export function uidPrefix(id: string): string {
  return `${ROOM_UID_PREFIX}${id}-`;
}

/** Where post `index`'s desk stands. */
export function postTile(spec: RoomSpec, index: number): { col: number; row: number } {
  const per = perRow(spec);
  const first = spec.door === 'right' ? spec.col + 1 : spec.col + 2;
  return {
    col: first + (index % per) * POST_COLS,
    row: spec.row + 1 + Math.floor(index / per) * POST_ROWS,
  };
}

function aisleCol(spec: RoomSpec): number {
  return spec.door === 'right' ? spec.col + roomSize(spec.id, 1).cols - 2 : spec.col + 1;
}

/** The tile of the room's opening. */
export function doorTile(spec: RoomSpec): { col: number; row: number } {
  if (spec.door === 'top') return { col: aisleCol(spec), row: spec.row };
  const { cols } = roomSize(spec.id, 1);
  return { col: spec.door === 'left' ? spec.col : spec.col + cols - 1, row: spec.row + 1 };
}

export function roomTint(spec: RoomSpec): { floor: ColorValue; area: string } {
  return isMeeting(spec) ? MEETING_TINT : ROOM_TINTS[spec.tint % ROOM_TINTS.length];
}

export function roomTiles(spec: RoomSpec, wall: WallLook): RoomTile[] {
  const rect = roomRect(spec);
  const door = doorTile(spec);
  const aisle = aisleCol(spec);
  const { floor } = roomTint(spec);
  const out: RoomTile[] = [];
  for (let r = 0; r < rect.rows; r++) {
    for (let c = 0; c < rect.cols; c++) {
      const col = rect.col + c;
      const row = rect.row + r;
      const edge = r === 0 || c === 0 || r === rect.rows - 1 || c === rect.cols - 1;
      if (edge && !(col === door.col && row === door.row)) {
        out.push({
          col,
          row,
          tile: TileType.WALL,
          color: wall.color,
          wallSet: wall.set,
          area: null,
          carpet: null,
        });
        continue;
      }
      // The rug: down the aisle, along the rows every room has.
      const rug = col === aisle && r >= 2 && r <= POST_ROWS * 2;
      out.push({
        col,
        row,
        tile: ROOM_FLOOR,
        color: floor,
        wallSet: null,
        area: spec.label,
        carpet: rug ? { variant: 0 } : null,
      });
    }
  }
  return out;
}

export function roomFurniture(spec: RoomSpec): PlacedFurniture[] {
  const prefix = uidPrefix(spec.id);
  const out: PlacedFurniture[] = [];
  for (let i = 0; i < spec.posts; i++) {
    const { col, row } = postTile(spec, i);
    out.push(
      { uid: `${prefix}desk-${i}`, type: POST_DESK, col, row },
      { uid: `${prefix}pc-${i}`, type: POST_PC, col: col + 1, row },
      { uid: `${prefix}chair-${i}`, type: POST_CHAIR, col: col + 1, row: row + 2 },
    );
  }
  // On the top wall, clear of the door.
  const { col } = postTile(spec, 1);
  out.push(
    isMeeting(spec)
      ? { uid: `${prefix}board`, type: MEETING_BOARD, col: col + 3, row: spec.row - 1 }
      : { uid: `${prefix}shelf`, type: ROOM_SHELF, col, row: spec.row },
  );
  return out;
}

export function sameLook(a: ColorValue | null | undefined, b: ColorValue | null | undefined) {
  if (!a || !b) return !a && !b;
  return a.h === b.h && a.s === b.s && a.b === b.b && a.c === b.c && !!a.colorize === !!b.colorize;
}

/** The layout's tile at (col, row), VOID outside its grid. */
export function tileAt(layout: OfficeLayout, col: number, row: number): TileTypeVal {
  if (col < 0 || row < 0 || col >= layout.cols || row >= layout.rows) return TileType.VOID;
  return layout.tiles[row * layout.cols + col];
}

/** Whether a rectangle holds nothing at all: void tiles, no furniture on them. */
export function isFree(catalog: FurnitureCatalog, layout: OfficeLayout, rect: Rect): boolean {
  for (let r = rect.row; r < rect.row + rect.rows; r++) {
    for (let c = rect.col; c < rect.col + rect.cols; c++) {
      if (tileAt(layout, c, r) !== TileType.VOID) return false;
    }
  }
  return !layout.furniture.some((item) => standsIn(catalog, item, rect));
}

/** An item with a solid row inside `rect` (what hangs over it from a wall doesn't count). */
function standsIn(catalog: FurnitureCatalog, item: PlacedFurniture, rect: Rect): boolean {
  const entry = catalogEntry(catalog, item.type);
  const w = entry?.footprintW ?? 1;
  const h = entry?.footprintH ?? 1;
  const top = entry?.canPlaceOnWalls ? item.row + h - 1 : item.row;
  return (
    item.col < rect.col + rect.cols &&
    item.col + w > rect.col &&
    top < rect.row + rect.rows &&
    item.row + h > rect.row
  );
}

/**
 * What stands where a room should be: nothing (`absent`), the room as the
 * office built it, at some size (`ours`), the room changed by hand (`edited`),
 * or something else altogether (`taken`).
 */
export type RoomSighting =
  | { is: 'absent' }
  | { is: 'ours'; posts: number }
  | { is: 'edited'; posts: number }
  | { is: 'taken' };

export function inspectRoom(
  catalog: FurnitureCatalog,
  layout: OfficeLayout,
  spec: RoomSpec,
  wall: WallLook,
): RoomSighting {
  const prefix = uidPrefix(spec.id);
  const own = new Map(
    layout.furniture.filter((f) => f.uid.startsWith(prefix)).map((f) => [f.uid, f]),
  );
  const posts = [...own.keys()].filter((uid) => uid.startsWith(`${prefix}chair-`)).length;
  if (own.size === 0 && !layout.areaTiles?.includes(spec.label)) {
    return isFree(catalog, layout, roomRect(spec)) ? { is: 'absent' } : { is: 'taken' };
  }
  const edited: RoomSighting = { is: 'edited', posts };
  if (posts === 0) return edited;

  const built = { ...spec, posts };
  const furniture = roomFurniture(built);
  if (furniture.length !== own.size) return edited;
  for (const want of furniture) {
    const have = own.get(want.uid);
    const same =
      have?.type === want.type && have.col === want.col && have.row === want.row && !have.color;
    if (!same) return edited;
  }
  for (const want of roomTiles(built, wall)) {
    if (!sameTile(layout, want)) return edited;
  }
  const rect = roomRect(built);
  const foreign = layout.furniture.some((f) => !own.has(f.uid) && standsIn(catalog, f, rect));
  return foreign ? edited : { is: 'ours', posts };
}

function sameTile(layout: OfficeLayout, want: RoomTile): boolean {
  if (tileAt(layout, want.col, want.row) !== want.tile) return false;
  const i = want.row * layout.cols + want.col;
  const carpet = layout.carpetTiles?.[i] ?? null;
  return (
    sameLook(layout.tileColors?.[i], want.color) &&
    (want.tile !== TileType.WALL || (layout.wallSets?.[i] ?? 0) === want.wallSet) &&
    (layout.areaTiles?.[i] ?? null) === want.area &&
    (carpet === null) === (want.carpet === null) &&
    (carpet?.variant ?? 0) === (want.carpet?.variant ?? 0)
  );
}
