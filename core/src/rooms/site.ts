/**
 * Where generated rooms may stand round the office the user drew: only to its
 * right and below it, so nothing already there ever moves.
 *
 * A main corridor runs under the drawn office. Below it: the meeting room, then
 * pairs of room columns on either side of a corridor going down. Above it,
 * right of the drawn office: the same, going up. Each slot keeps the height of
 * a room grown to its most. Once all are given, rooms that never need more floor
 * go wherever one still fits (`tightSlots`).
 */

import { catalogEntry, type FurnitureCatalog } from '../layout/catalog.js';
import { MAX_COLS, MAX_ROWS } from '../layout/constants.js';
import { walkGrid } from '../layout/layoutSerializer.js';
import { isWalkable, walkDistances } from '../layout/tileMap.js';
import { type OfficeLayout, type TilePos, TileType } from '../layout/types.js';
import {
  CORRIDOR_WIDTH,
  MEETING_POSTS,
  MEETING_ROOM_ID,
  ROOM_POSTS_MAX,
  ROOM_POSTS_SMALL,
} from './constants.js';
import { type RoomDoor, roomSize, tileAt } from './roomShape.js';

export interface RoomSite {
  /** The first row of the main corridor. */
  mainRow: number;
  /** The first and last columns of the drawn office. */
  left: number;
  right: number;
  /** The first column of the band right of the drawn office. */
  bandCol: number;
  /** Tiles that link the drawn office's floor to the main corridor. */
  link: TilePos[];
}

export interface Slot {
  col: number;
  row: number;
  door: RoomDoor;
  /** The corridor column (its first) the door opens on. */
  corridorCol: number;
  /** Tall enough for a room grown to its most, else only for a small one. */
  full: boolean;
}

const ROOM = roomSize('', ROOM_POSTS_MAX);
const SMALL_ROWS = roomSize('', ROOM_POSTS_SMALL).rows;
const MEETING = roomSize(MEETING_ROOM_ID, MEETING_POSTS);
/** From one going-down corridor to the next: it, and the two rooms between. */
const PITCH = CORRIDOR_WIDTH + 2 * ROOM.cols;

/** The site round an office, or null when it is empty or leaves no room for the corridor. */
export function findSite(catalog: FurnitureCatalog, layout: OfficeLayout): RoomSite | null {
  let [left, right, bottom] = [Infinity, -1, -1];
  layout.tiles.forEach((tile, i) => {
    if (tile === TileType.VOID) return;
    left = Math.min(left, i % layout.cols);
    right = Math.max(right, i % layout.cols);
    bottom = Math.max(bottom, Math.floor(i / layout.cols));
  });
  for (const item of layout.furniture) {
    const entry = catalogEntry(catalog, item.type);
    right = Math.max(right, item.col + (entry?.footprintW ?? 1) - 1);
    bottom = Math.max(bottom, item.row + (entry?.footprintH ?? 1) - 1);
  }
  const mainRow = bottom + 1;
  if (right < 0 || mainRow + CORRIDOR_WIDTH + MEETING.rows > MAX_ROWS) return null;

  const { link, side } = findLink(catalog, layout, right, bottom);
  return {
    mainRow,
    left: Math.max(0, left),
    right,
    bandCol: right + 1 + (side ? CORRIDOR_WIDTH : 0),
    link,
  };
}

/** The shortest way out of the drawn office: straight down from a floor tile
 *  with nothing under it, else out to the right and round. None = it is closed. */
function findLink(
  catalog: FurnitureCatalog,
  layout: OfficeLayout,
  right: number,
  bottom: number,
): { link: TilePos[]; side: boolean } {
  const { tileMap, blockedTiles } = walkGrid(catalog, layout);
  const open = (col: number, row: number) => isWalkable(col, row, tileMap, blockedTiles);
  const isVoid = (col: number, row: number) => tileAt(layout, col, row) === TileType.VOID;
  // Out of the office's biggest walkable part, not of a closed cupboard.
  const reach = biggestRegion(layout, open, tileMap, blockedTiles);
  const inside = (col: number, row: number) => reach.has(`${col},${row}`);

  let best: TilePos[] | null = null;
  for (let col = 0; col <= right; col++) {
    const tiles: TilePos[] = [];
    let row = bottom;
    while (row >= 0 && isVoid(col, row)) tiles.push({ col, row: row-- });
    if (inside(col, row) && (!best || tiles.length < best.length)) best = tiles;
  }
  if (best) return { link: best, side: false };

  for (let row = bottom; row >= 0; row--) {
    const tiles: TilePos[] = [];
    let col = right;
    while (col >= 0 && isVoid(col, row)) tiles.push({ col: col--, row });
    if (!inside(col, row) || (best && tiles.length >= best.length)) continue;
    for (let r = row; r <= bottom; r++) {
      for (let c = 1; c <= CORRIDOR_WIDTH; c++) tiles.push({ col: right + c, row: r });
    }
    best = tiles;
  }
  return best ? { link: best, side: true } : { link: [], side: false };
}

function biggestRegion(
  layout: OfficeLayout,
  open: (col: number, row: number) => boolean,
  tileMap: Parameters<typeof walkDistances>[1],
  blockedTiles: Set<string>,
): ReadonlySet<string> {
  let biggest: ReadonlySet<string> = new Set();
  const seen = new Set<string>();
  for (let row = 0; row < layout.rows; row++) {
    for (let col = 0; col < layout.cols; col++) {
      if (seen.has(`${col},${row}`) || !open(col, row)) continue;
      const region = new Set(walkDistances({ col, row }, tileMap, blockedTiles).keys());
      for (const key of region) seen.add(key);
      if (region.size > biggest.size) biggest = region;
    }
  }
  return biggest;
}

/** Whether the generated rooms can be walked to from the drawn office now. */
export function isLinked(catalog: FurnitureCatalog, layout: OfficeLayout, site: RoomSite): boolean {
  const { tileMap, blockedTiles } = walkGrid(catalog, layout);
  const from = { col: site.left, row: site.mainRow };
  for (let col = site.left; col <= site.right; col++) {
    if (isWalkable(col, site.mainRow, tileMap, blockedTiles)) {
      from.col = col;
      break;
    }
  }
  for (const key of walkDistances(from, tileMap, blockedTiles).keys()) {
    const [col, row] = key.split(',').map(Number);
    if (
      row < site.mainRow &&
      col <= site.right &&
      !site.link.some((t) => t.col === col && t.row === row)
    ) {
      return true;
    }
  }
  return false;
}

export function meetingPlace(site: RoomSite): { col: number; row: number } {
  return { col: 0, row: site.mainRow + CORRIDOR_WIDTH };
}

/** Every slot, in the order rooms are given them: nearest the drawn office first. */
export function roomSlots(site: RoomSite): Slot[] {
  const slots: Array<Slot & { rank: number }> = [];
  const fits = (col: number) => col >= 0 && col + ROOM.cols <= MAX_COLS;

  const below = site.mainRow + CORRIDOR_WIDTH;
  const stackDown = (col: number, door: RoomDoor, corridorCol: number, top: number) => {
    if (!fits(col)) return;
    for (let row = top; row + SMALL_ROWS <= MAX_ROWS; row += ROOM.rows) {
      const full = row + ROOM.rows <= MAX_ROWS;
      const rank = row === below ? 0 : 2 * Math.ceil((row - below) / ROOM.rows);
      slots.push({ col, row, door, corridorCol, full, rank });
    }
  };
  for (let at = MEETING.cols; at + CORRIDOR_WIDTH <= MAX_COLS; at += PITCH) {
    // The first corridor's left column starts under the meeting room.
    stackDown(at - ROOM.cols, 'right', at, at === MEETING.cols ? below + MEETING.rows : below);
    stackDown(at + CORRIDOR_WIDTH, 'left', at, below);
  }

  const stackUp = (col: number, door: RoomDoor, corridorCol: number) => {
    if (!fits(col)) return;
    let rank = 1;
    let row = site.mainRow - ROOM.rows;
    for (; row >= 0; row -= ROOM.rows, rank += 2) {
      slots.push({ col, row, door, corridorCol, full: true, rank });
    }
    row += ROOM.rows - SMALL_ROWS;
    if (row >= 0) slots.push({ col, row, door, corridorCol, full: false, rank });
  };
  for (let at = site.bandCol + ROOM.cols; at + CORRIDOR_WIDTH <= MAX_COLS; at += PITCH) {
    stackUp(at - ROOM.cols, 'right', at);
    stackUp(at + CORRIDOR_WIDTH, 'left', at);
  }

  slots.sort((a, b) => a.rank - b.rank || a.row - b.row || a.col - b.col);
  return slots.map(({ rank: _rank, ...slot }) => slot);
}

/** Where a small room may still go once no whole slot is left: the short slots,
 *  which keep no one from growing, then either end of a whole one, those given
 *  last first (the room above gives up its growth). */
export function tightSlots(site: RoomSite): Slot[] {
  const slots = roomSlots(site);
  const ends = slots
    .filter((s) => s.full)
    .reverse()
    .flatMap((s) => {
      const low = s.row + SMALL_ROWS;
      const limit = s.row < site.mainRow ? site.mainRow : MAX_ROWS;
      return low + SMALL_ROWS <= limit ? [s, { ...s, row: low }] : [s];
    });
  return [...slots.filter((s) => !s.full), ...ends.map((s) => ({ ...s, full: false }))];
}

/** The corridor column a room's door opens on. */
export function corridorColOf(room: { col: number; door: RoomDoor }): number {
  return room.door === 'right' ? room.col + ROOM.cols : room.col - CORRIDOR_WIDTH;
}

/** The tiles of the corridors that reach these rooms, and the meeting room. */
export function corridorTiles(
  site: RoomSite,
  rooms: ReadonlyArray<{ col: number; row: number; door: RoomDoor; rows: number }>,
): TilePos[] {
  const tiles = new Map<string, TilePos>();
  const fill = (col0: number, row0: number, col1: number, row1: number) => {
    for (let row = row0; row <= row1; row++) {
      for (let col = col0; col <= col1; col++) tiles.set(`${col},${row}`, { col, row });
    }
  };
  for (const tile of site.link) tiles.set(`${tile.col},${tile.row}`, tile);
  const mainEnd = site.mainRow + CORRIDOR_WIDTH - 1;
  let end = Math.max(MEETING.cols - 1, site.bandCol - 1);
  for (const room of rooms) {
    const col = corridorColOf(room);
    const last = col + CORRIDOR_WIDTH - 1;
    end = Math.max(end, last);
    if (room.row > site.mainRow) fill(col, mainEnd + 1, last, room.row + room.rows - 1);
    else fill(col, room.row, last, site.mainRow - 1);
  }
  fill(0, site.mainRow, end, mainEnd);
  return [...tiles.values()];
}

/** Every tile a corridor could ever stand on: where one left behind is looked for. */
export function anyCorridorTiles(site: RoomSite): TilePos[] {
  const rooms = [
    ...roomSlots(site).map((s) => ({ ...s, rows: s.full ? ROOM.rows : SMALL_ROWS })),
    ...tightSlots(site).map((s) => ({ ...s, rows: SMALL_ROWS })),
  ];
  return corridorTiles(site, rooms);
}
