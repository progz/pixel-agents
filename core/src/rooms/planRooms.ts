/**
 * The conversation rooms a layout should have, and the layout with them: a pure
 * reconciliation. Given the saved layout, what was built so far (`RoomsState`)
 * and the open conversations, it returns both as they should now be. Run again
 * on its own result, it changes nothing.
 *
 * - One room per open conversation, sized to the agents it has, never smaller
 *   than it already was; plus the one meeting room.
 * - What is read back from the layout decides: a room missing or out of date (a
 *   browser saved an older layout) is built again; one edited by hand is the
 *   user's from then on (`kept`: neither grown nor removed).
 * - Only void tiles are ever built on, right of or below the drawn office, so
 *   nothing there moves and the grid grows right and down only.
 */

import type { FurnitureCatalog } from '../layout/catalog.js';
import { DEFAULT_WALL_COLOR, MAX_COLS, MAX_ROWS } from '../layout/constants.js';
import { expandLayout, shrinkLayout } from '../layout/editOps/grid.js';
import { firstWallLook } from '../layout/editOps/tiles.js';
import type { CarpetTile, ColorValue, OfficeLayout, TilePos } from '../layout/types.js';
import { TileType } from '../layout/types.js';
import {
  CORRIDOR_COLOR,
  CORRIDOR_FLOOR,
  MEETING_POSTS,
  MEETING_ROOM_ID,
  MEETING_ROOM_LABEL,
  ROOM_DESIGN,
  ROOM_POSTS_MAX,
  ROOM_POSTS_SMALL,
  ROOM_POSTS_STEPS,
  ROOM_TINTS,
  ROOM_UID_PREFIX,
} from './constants.js';
import { postsFor } from './roomDrawing.js';
import {
  inspectRoom,
  isFree,
  type Rect,
  roomFurniture,
  roomRect,
  roomSize,
  type RoomSpec,
  roomTiles,
  roomTint,
  sameLook,
  samePiece,
  uidPrefix,
  type WallLook,
} from './roomShape.js';
import {
  anyCorridorTiles,
  corridorTiles,
  findSite,
  isLinked,
  meetingPlace,
  type RoomSite,
  roomSlots,
  tightSlots,
} from './site.js';

/** A conversation open in the office. */
export interface OpenConversation {
  /** Names it for as long as it is open (the server's own key). */
  key: string;
  /** Its Directory, for the Area's label. */
  directory: string;
  /** Its agents: the main one, its Sub-agents and Teammates. */
  members: number;
}

export interface BuiltRoom extends RoomSpec {
  /** The conversation it is for; null once closed (a kept room stays). */
  key: string | null;
  /** Edited by hand: the user's now. */
  kept?: boolean;
}

/** What the office built so far. Saved beside the layout, never in it. */
export interface RoomsState {
  version: 1;
  /** The drawing its rooms were built to (ROOM_DESIGN); absent = the first one. */
  design?: number;
  /** The grid before the first room, given back when the rooms go. */
  grid: { cols: number; rows: number };
  site: RoomSite;
  wall: WallLook;
  /** Null when the office leaves no place for it. */
  meeting: (RoomSpec & { kept?: boolean }) | null;
  rooms: BuiltRoom[];
  nextId: number;
}

export interface RoomsPlan {
  layout: OfficeLayout;
  state: RoomsState;
  /** Whether `layout` differs from the one given. */
  changed: boolean;
  /** Where the change starts (the Buildout's origin). */
  origin: TilePos | null;
  /** The conversations with no room of their own: no place is left. */
  unplaced: string[];
  /** The rooms (by conversation) that can still take one more table. */
  canGrow: Set<string>;
  /** Whether the rooms can be walked to from the drawn office. */
  linked: boolean;
}

/** Whether rooms built to another drawing still stand in the layout. They can't
 *  be told from edited ones here, so nothing is planned round them. */
export function hasOtherDesign(state: RoomsState, layout: OfficeLayout): boolean {
  return (
    state.design !== ROOM_DESIGN && layout.furniture.some((f) => f.uid.startsWith(ROOM_UID_PREFIX))
  );
}

/** Null when the drawn office leaves no place for any of it. */
export function planRooms(
  catalog: FurnitureCatalog,
  layout: OfficeLayout,
  before: RoomsState | null,
  open: readonly OpenConversation[],
): RoomsPlan | null {
  const state = before ? structuredClone(before) : firstState(catalog, layout);
  if (!state) return null;
  const draft = new Draft(layout);
  const { site, wall } = state;

  // The meeting room: there whatever happens, as the user left it if they changed it.
  if (state.meeting) {
    const seen = inspectRoom(catalog, draft.layout, state.meeting, wall);
    state.meeting.kept = seen.is === 'edited' || undefined;
    if (seen.is === 'absent') draft.build(state.meeting, wall);
  }

  // What stands of the rooms built so far.
  const byKey = new Map(open.map((c) => [c.key, c]));
  const rooms: BuiltRoom[] = [];
  for (const room of state.rooms) {
    const key = room.key !== null && byKey.has(room.key) ? room.key : null;
    const seen = inspectRoom(catalog, draft.layout, room, wall);
    if (seen.is === 'edited') {
      rooms.push({ ...room, key, kept: true, posts: Math.max(1, seen.posts) });
      continue;
    }
    if (seen.is === 'taken' || (seen.is === 'absent' && room.kept)) continue;
    if (key === null) {
      if (seen.is === 'ours') draft.remove({ ...room, posts: seen.posts });
      continue;
    }
    const { kept: _undone, ...ours } = room;
    rooms.push({ ...ours, key });
    // Out of date (a stale save) or gone: as it was, where that is still free.
    if (seen.is === 'absent') draft.build(room, wall);
    else if (seen.posts !== room.posts) {
      const standing = { ...room, posts: seen.posts };
      if (seen.posts > room.posts) rooms[rooms.length - 1] = standing;
      else if (growthIsFree(catalog, draft.layout, standing, room.posts)) {
        draft.grow(standing, room, wall);
      } else rooms[rooms.length - 1] = standing;
    }
  }

  // Grow the rooms that are short of posts.
  for (const [i, room] of rooms.entries()) {
    if (room.kept || room.key === null) continue;
    const wanted = postsFor(byKey.get(room.key)!.members);
    const posts = ROOM_POSTS_STEPS.filter(
      (n) => n > room.posts && n <= wanted && growthIsFree(catalog, draft.layout, room, n),
    ).at(-1);
    if (posts === undefined) continue;
    rooms[i] = { ...room, posts };
    draft.grow(room, rooms[i], wall);
  }

  // A room for each conversation without one.
  const unplaced: string[] = [];
  for (const { key, directory, members } of open) {
    if (rooms.some((r) => r.key === key)) continue;
    const place = freePlace(catalog, draft.layout, site);
    if (!place) {
      unplaced.push(key);
      continue;
    }
    const id = String(state.nextId++);
    const most = place.full ? ROOM_POSTS_MAX : ROOM_POSTS_SMALL;
    const room: BuiltRoom = {
      id,
      key,
      col: place.col,
      row: place.row,
      door: place.door,
      posts: Math.min(most, postsFor(members)),
      label: freeLabel(draft.layout, rooms, directory),
      tint: (Number(id) - 1) % ROOM_TINTS.length,
    };
    rooms.push(room);
    draft.build(room, wall);
  }
  state.rooms = rooms;

  draft.setCorridors(
    site,
    corridorTiles(
      site,
      rooms.map((r) => ({ ...r, rows: roomRect(r).rows })),
    ),
  );

  const after = draft.layout;
  const canGrow = new Set<string>();
  for (const room of rooms) {
    if (room.key === null || room.kept || room.posts >= ROOM_POSTS_MAX) continue;
    if (growthIsFree(catalog, after, room, postsFor(room.posts + 1))) canGrow.add(room.key);
  }
  return {
    layout: after,
    state,
    changed: draft.changed,
    origin: draft.origin,
    unplaced,
    canGrow,
    linked: isLinked(catalog, after, site),
  };
}

/** The layout without anything generated, on its old grid where that is empty
 *  again. Rooms edited by hand stay, and the corridors to them. */
export function removeRooms(
  catalog: FurnitureCatalog,
  layout: OfficeLayout,
  state: RoomsState,
): { layout: OfficeLayout; changed: boolean; origin: TilePos | null } {
  const draft = new Draft(layout);
  const left: RoomSpec[] = [];
  for (const room of [...(state.meeting ? [state.meeting] : []), ...state.rooms]) {
    const seen = inspectRoom(catalog, draft.layout, room, state.wall);
    if (seen.is === 'ours') draft.remove({ ...room, posts: seen.posts });
    else if (seen.is === 'edited') left.push({ ...room, posts: Math.max(1, seen.posts) });
  }
  const kept = left.filter((r) => r.id !== MEETING_ROOM_ID);
  draft.setCorridors(
    state.site,
    left.length > 0
      ? corridorTiles(
          state.site,
          kept.map((r) => ({ ...r, rows: roomRect(r).rows })),
        )
      : [],
  );
  let out = draft.layout;
  for (const edge of ['right', 'down'] as const) {
    while (edge === 'right' ? out.cols > state.grid.cols : out.rows > state.grid.rows) {
      const cut = shrinkLayout(catalog, out, edge);
      if (!cut) break;
      out = cut.layout;
    }
  }
  return { layout: out, changed: draft.changed || out !== draft.layout, origin: draft.origin };
}

function firstState(catalog: FurnitureCatalog, layout: OfficeLayout): RoomsState | null {
  const site = findSite(catalog, layout);
  if (!site) return null;
  // Ids go on from any left in the layout, so no uid is ever given twice.
  let nextId = 1;
  for (const { uid } of layout.furniture) {
    const id = uid.startsWith(ROOM_UID_PREFIX)
      ? Number(uid.slice(ROOM_UID_PREFIX.length).split('-')[0])
      : NaN;
    if (id >= nextId) nextId = id + 1;
  }
  const labels = new Set((layout.areas ?? []).map((a) => a.label));
  let label = MEETING_ROOM_LABEL;
  for (let n = 2; labels.has(label); n++) label = `${MEETING_ROOM_LABEL} ${n}`;
  const meeting: RoomSpec = {
    id: MEETING_ROOM_ID,
    ...meetingPlace(site),
    door: 'top',
    posts: MEETING_POSTS,
    label,
    tint: 0,
  };
  const wall = firstWallLook(layout) ?? { set: 0, color: DEFAULT_WALL_COLOR };
  const fits = isFree(catalog, layout, roomRect(meeting));
  return {
    version: 1,
    design: ROOM_DESIGN,
    grid: { cols: layout.cols, rows: layout.rows },
    site,
    wall,
    meeting: fits ? meeting : null,
    rooms: [],
    nextId,
  };
}

/** Whether the rows `room` needs to have `posts` posts are free (its second
 *  table stands on floor it already has). */
function growthIsFree(
  catalog: FurnitureCatalog,
  layout: OfficeLayout,
  room: RoomSpec,
  posts: number,
): boolean {
  const now = roomRect(room);
  const then = roomRect(room, posts);
  if (then.row + then.rows > MAX_ROWS) return false;
  const more: Rect = { ...then, row: now.row + now.rows, rows: then.rows - now.rows };
  return more.rows === 0 || isFree(catalog, layout, more);
}

/** The next place for a room: a slot free from top to bottom, so it can grow;
 *  once there is none, wherever a small one fits. */
function freePlace(catalog: FurnitureCatalog, layout: OfficeLayout, site: RoomSite) {
  const tall = roomSize('', ROOM_POSTS_MAX);
  const small = roomSize('', ROOM_POSTS_SMALL);
  const free = (col: number, row: number, size: { cols: number; rows: number }) =>
    isFree(catalog, layout, { col, row, ...size });
  return (
    roomSlots(site).find((s) => s.full && free(s.col, s.row, tall)) ??
    tightSlots(site).find((s) => free(s.col, s.row, small)) ??
    null
  );
}

function freeLabel(layout: OfficeLayout, rooms: readonly BuiltRoom[], directory: string): string {
  const taken = new Set([...(layout.areas ?? []), ...rooms].map((a) => a.label));
  for (let n = 1; ; n++) {
    const label = `${directory} ${n}`;
    if (!taken.has(label)) return label;
  }
}

/** A layout being changed: copied on the first change, and only then. */
class Draft {
  layout: OfficeLayout;
  changed = false;
  origin: TilePos | null = null;

  constructor(layout: OfficeLayout) {
    this.layout = layout;
  }

  build(spec: RoomSpec, wall: WallLook): void {
    this.open(spec);
    this.reach(roomRect(spec));
    this.setTiles(spec, wall);
    this.layout.furniture.push(...roomFurniture(spec));
    if (!this.layout.areas!.some((a) => a.label === spec.label)) {
      this.layout.areas!.push({ label: spec.label, color: roomTint(spec).area });
    }
  }

  /** `from` becomes `to`: more tables, the posts it has left alone; only plants
   *  move or go. */
  grow(from: RoomSpec, to: RoomSpec, wall: WallLook): void {
    const wanted = roomFurniture(to);
    const added = wanted.find((f) => f.uid === `${uidPrefix(to.id)}chair-${from.posts}`);
    this.open(added ?? to);
    this.reach(roomRect(to));
    this.setTiles(to, wall);
    const missing = new Map(wanted.map((f) => [f.uid, f]));
    const prefix = uidPrefix(to.id);
    this.layout.furniture = this.layout.furniture.flatMap((f) => {
      if (!f.uid.startsWith(prefix)) return [f];
      const want = missing.get(f.uid);
      missing.delete(f.uid);
      return want ? [samePiece(f, want) ? f : want] : [];
    });
    this.layout.furniture.push(...missing.values());
  }

  remove(spec: RoomSpec): void {
    this.open(spec);
    const rect = roomRect(spec);
    for (let row = rect.row; row < rect.row + rect.rows; row++) {
      for (let col = rect.col; col < rect.col + rect.cols; col++) this.clear(col, row);
    }
    const prefix = uidPrefix(spec.id);
    this.layout.furniture = this.layout.furniture.filter((f) => !f.uid.startsWith(prefix));
    this.layout.areas = this.layout.areas!.filter((a) => a.label !== spec.label);
  }

  /** Lay the corridors wanted on void tiles, and take away ours that are not. */
  setCorridors(site: RoomSite, wanted: readonly TilePos[]): void {
    const keep = new Set(wanted.map((t) => `${t.col},${t.row}`));
    for (const tile of [...anyCorridorTiles(site), ...wanted]) {
      const { col, row } = tile;
      const inGrid = col < this.layout.cols && row < this.layout.rows;
      const i = row * this.layout.cols + col;
      const now = inGrid ? this.layout.tiles[i] : TileType.VOID;
      if (keep.has(`${col},${row}`)) {
        if (now !== TileType.VOID || col >= MAX_COLS || row >= MAX_ROWS) continue;
        this.open(tile);
        this.reach({ col, row, cols: 1, rows: 1 });
        this.set(col, row, CORRIDOR_FLOOR, CORRIDOR_COLOR, null, null, null);
      } else if (
        now === CORRIDOR_FLOOR &&
        sameLook(this.layout.tileColors?.[i], CORRIDOR_COLOR) &&
        !this.layout.areaTiles?.[i] &&
        !this.layout.carpetTiles?.[i]
      ) {
        this.open(tile);
        this.clear(col, row);
      }
    }
  }

  private open(at: TilePos): void {
    this.origin ??= { col: at.col, row: at.row };
    if (this.changed) return;
    this.changed = true;
    const n = this.layout.tiles.length;
    const arr = <T>(a: Array<T | null> | undefined): Array<T | null> =>
      a ? [...a] : new Array<T | null>(n).fill(null);
    this.layout = {
      ...this.layout,
      tiles: [...this.layout.tiles],
      furniture: [...this.layout.furniture],
      areas: [...(this.layout.areas ?? [])],
      tileColors: arr<ColorValue>(this.layout.tileColors),
      wallSets: arr<number>(this.layout.wallSets),
      areaTiles: arr<string>(this.layout.areaTiles),
      carpetTiles: arr<CarpetTile>(this.layout.carpetTiles),
    };
  }

  /** Grow the grid, right and down, until it holds `rect`. */
  private reach(rect: Rect): void {
    while (this.layout.cols < Math.min(MAX_COLS, rect.col + rect.cols)) {
      this.layout = expandLayout(this.layout, 'right')!.layout;
    }
    while (this.layout.rows < Math.min(MAX_ROWS, rect.row + rect.rows)) {
      this.layout = expandLayout(this.layout, 'down')!.layout;
    }
  }

  private setTiles(spec: RoomSpec, wall: WallLook): void {
    for (const t of roomTiles(spec, wall)) {
      this.set(t.col, t.row, t.tile, t.color, t.wallSet, t.area, t.carpet);
    }
  }

  private clear(col: number, row: number): void {
    this.set(col, row, TileType.VOID, null, null, null, null);
  }

  private set(
    col: number,
    row: number,
    tile: TileType,
    color: ColorValue | null,
    wallSet: number | null,
    area: string | null,
    carpet: CarpetTile | null,
  ): void {
    const i = row * this.layout.cols + col;
    this.layout.tiles[i] = tile;
    this.layout.tileColors![i] = color;
    this.layout.wallSets![i] = wallSet;
    this.layout.areaTiles![i] = area;
    this.layout.carpetTiles![i] = carpet;
  }
}
