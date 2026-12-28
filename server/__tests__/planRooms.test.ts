/**
 * Conversation rooms, the pure half (core/src/rooms): what a layout should hold
 * for the open conversations, over the bundled default office.
 */

import * as fs from 'fs';
import * as path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  type ColorValue,
  createFurnitureCatalog,
  findPath,
  type FurnitureCatalog,
  layoutToSeats,
  migrateLayoutColors,
  type OfficeLayout,
  pairWorkstations,
  TileType,
  walkGrid,
} from '../../core/src/layout/index.js';
import {
  MAIN_DESK_COLOR,
  MEETING_POSTS,
  MEETING_ROOM_LABEL,
  type OpenConversation,
  planRooms,
  removeRooms,
  roomRect,
  type RoomsPlan,
} from '../../core/src/rooms/index.js';
import { loadFurnitureAssets } from '../src/assetLoader.js';

const ASSETS_ROOT = path.resolve(__dirname, '../../webview-ui/public');

let catalog: FurnitureCatalog;
let office: OfficeLayout;

beforeAll(async () => {
  const loaded = await loadFurnitureAssets(ASSETS_ROOT);
  catalog = createFurnitureCatalog(loaded!.catalog)!;
  office = migrateLayoutColors(
    JSON.parse(
      fs.readFileSync(path.join(ASSETS_ROOT, 'assets', 'default-layout-1.json'), 'utf-8'),
    ) as OfficeLayout,
  );
});

const open = (members: Record<string, number>, directory = 'app'): OpenConversation[] =>
  Object.entries(members).map(([key, n]) => ({ key, directory, members: n }));

const many = (n: number, members: number) =>
  open(Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, members])));

/** Plan, and check what must hold of any plan. */
function plan(
  conversations: OpenConversation[],
  from?: RoomsPlan | { layout: OfficeLayout; state: RoomsPlan['state'] | null },
): RoomsPlan {
  const out = planRooms(catalog, from?.layout ?? office, from?.state ?? null, conversations)!;
  checkOffice(out.layout);
  // Run again on its own result, it changes nothing.
  const again = planRooms(catalog, out.layout, out.state, conversations)!;
  expect(again.changed).toBe(false);
  expect(again.layout).toBe(out.layout);
  expect(again.state).toEqual(out.state);
  return out;
}

/** The drawn office is untouched; every generated chair has its own PC and can be walked to. */
function checkOffice(layout: OfficeLayout): void {
  for (let row = 0; row < office.rows; row++) {
    for (let col = 0; col < office.cols; col++) {
      const was = office.tiles[row * office.cols + col];
      if (was === TileType.VOID) continue;
      expect(layout.tiles[row * layout.cols + col]).toBe(was);
    }
  }
  expect(layout.furniture.slice(0, office.furniture.length)).toEqual(office.furniture);
  expect(layout.cols).toBeLessThanOrEqual(64);
  expect(layout.rows).toBeLessThanOrEqual(64);

  const seats = layoutToSeats(catalog, layout.furniture);
  const pcs = pairWorkstations(catalog, seats, layout.furniture);
  const { tileMap, blockedTiles } = walkGrid(catalog, layout);
  const unreachable: string[] = [];
  for (const [uid, seat] of seats) {
    if (!uid.startsWith('room-')) continue;
    expect(pcs.get(uid)).toBe(uid.replace('-chair-', '-pc-'));
    const key = `${seat.seatCol},${seat.seatRow}`;
    blockedTiles.delete(key);
    if (!findPath(13, 18, seat.seatCol, seat.seatRow, tileMap, blockedTiles).length) {
      unreachable.push(uid);
    }
    blockedTiles.add(key);
  }
  expect(unreachable).toEqual([]);
  expect(new Set(layout.furniture.map((f) => f.uid)).size).toBe(layout.furniture.length);
}

const posts = (p: RoomsPlan) => Object.fromEntries(p.state.rooms.map((r) => [r.key, r.posts]));

describe('conversation rooms', () => {
  it('gives three conversations of one Directory a room each, beside the meeting room', () => {
    const p = plan(open({ a: 1, b: 1, c: 1 }));
    expect(p.layout.areas!.map((a) => a.label)).toEqual([
      ...office.areas!.map((a) => a.label),
      MEETING_ROOM_LABEL,
      'app 1',
      'app 2',
      'app 3',
    ]);
    expect(posts(p)).toEqual({ a: 5, b: 5, c: 5 });
    expect(p.state.meeting!.posts).toBe(MEETING_POSTS);
    expect(p.linked).toBe(true);
    expect(p.unplaced).toEqual([]);
  });

  it('grows by whole tables, whichever side the door is on, moving plants only', () => {
    const first = plan(open({ a: 5, b: 1 }));
    expect(posts(first)).toEqual({ a: 5, b: 5 });
    expect(first.state.rooms.map((r) => r.door).sort()).toEqual(['left', 'right']);
    expect(planRooms(catalog, first.layout, first.state, open({ a: 3, b: 1 }))!.changed).toBe(
      false,
    );
    let last = first;
    for (const [members, want] of [
      [6, 9],
      [10, 13],
      [14, 15],
    ]) {
      const next = plan(open({ a: members, b: members }), last);
      expect(posts(next)).toEqual({ a: want, b: want });
      const plants = /-(corner|big-plant)$/;
      expect(next.layout.furniture).toEqual(
        expect.arrayContaining(last.layout.furniture.filter((f) => !plants.test(f.uid))),
      );
      last = next;
    }
    expect(last.layout.furniture.some((f) => f.uid.endsWith('big-plant'))).toBe(false);
    last = plan(open({ a: 15 }), last);
    // Straight to the size needed, in one go, it is the same room.
    const once = plan(open({ a: 15 }), plan(open({ a: 1 })));
    const byUid = (p: RoomsPlan) =>
      [...p.layout.furniture].sort((x, y) => x.uid.localeCompare(y.uid));
    expect(byUid(once)).toEqual(byUid(last));
    expect(last.canGrow.has('a')).toBe(false);
    // Seventeen agents and the main one: no more than fifteen posts.
    expect(planRooms(catalog, last.layout, last.state, open({ a: 18 }))!.changed).toBe(false);
    // Fewer agents: the posts stay, to be used again.
    expect(posts(plan(open({ a: 1 }), last))).toEqual({ a: 15 });
  });

  it('holds nine rooms of fifteen posts, or thirteen of nine', () => {
    const big = plan(many(9, 15));
    expect(new Set(Object.values(posts(big)))).toEqual(new Set([15]));
    const small = plan(many(13, 9));
    expect(new Set(Object.values(posts(small)))).toEqual(new Set([9]));
    expect(small.unplaced).toEqual([]);
    expect(plan(many(14, 1)).unplaced).toEqual(['c13']);
    // The tenth is in no one's way.
    const ten = plan(many(10, 9));
    expect([...ten.canGrow]).toHaveLength(9);
  });

  it('gives the main agent’s desk its colour, and tells any other', () => {
    const p = plan(open({ a: 1 }));
    const recolour = (uid: string, color: ColorValue | undefined): RoomsPlan => {
      const furniture = p.layout.furniture.map((f) => (f.uid === uid ? { ...f, color } : f));
      return planRooms(catalog, { ...p.layout, furniture }, p.state, open({ a: 1 }))!;
    };
    const desk = p.layout.furniture.find((f) => f.uid === 'room-1-desk')!;
    expect(desk.color).toEqual(MAIN_DESK_COLOR);
    expect(recolour('room-1-desk', { ...MAIN_DESK_COLOR }).state.rooms[0].kept).toBeUndefined();
    expect(recolour('room-1-desk', { ...MAIN_DESK_COLOR, h: 10 }).state.rooms[0].kept).toBe(true);
    expect(recolour('room-1-desk', undefined).state.rooms[0].kept).toBe(true);
    expect(recolour('room-1-table-0', { ...MAIN_DESK_COLOR }).state.rooms[0].kept).toBe(true);
  });

  it('never grows a room into its neighbour', () => {
    // The eleventh goes under another room: that one is stuck.
    const p = plan(many(12, 1));
    const small = plan(many(12, 9), p);
    const stuck = small.state.rooms.filter((r) => !small.canGrow.has(r.key!)).map((r) => r.key!);
    expect(stuck.length).toBeGreaterThan(0);
    const grown = plan(many(12, 15), p);
    for (const key of stuck) expect(posts(grown)[key]).toBe(9);
    const rects = grown.state.rooms.map((r) => roomRect(r));
    for (const [i, a] of rects.entries()) {
      for (const b of rects.slice(i + 1)) {
        const apart =
          a.col + a.cols <= b.col ||
          b.col + b.cols <= a.col ||
          a.row + a.rows <= b.row ||
          b.row + b.rows <= a.row;
        expect(apart).toBe(true);
      }
    }
  });

  it('removes a closed conversation, and uses its place again before growing the grid', () => {
    const three = plan(open({ a: 1, b: 1, c: 1 }));
    const two = plan(open({ a: 1, c: 1 }), three);
    expect(two.layout.furniture.length).toBeLessThan(three.layout.furniture.length);
    const again = plan(open({ a: 1, c: 1, d: 1 }), two);
    const at = (p: RoomsPlan, key: string) => {
      const { col, row } = p.state.rooms.find((r) => r.key === key)!;
      return { col, row };
    };
    expect(at(again, 'd')).toEqual(at(three, 'b'));
    expect([again.layout.cols, again.layout.rows]).toEqual([three.layout.cols, three.layout.rows]);
  });

  it('builds again what a stale save lost, at the size it had', () => {
    const small = plan(open({ a: 1 }));
    const big = plan(open({ a: 9, b: 1 }), small);
    // A browser saved the layout it had before.
    const back = plan(open({ a: 9, b: 1 }), { layout: small.layout, state: big.state });
    expect(posts(back)).toEqual({ a: 9, b: 5 });
    // Or the one from before any room.
    const all = plan(open({ a: 9, b: 1 }), { layout: office, state: big.state });
    expect(posts(all)).toEqual({ a: 9, b: 5 });
  });

  it('leaves a room edited by hand to the user', () => {
    const p = plan(open({ a: 1, b: 1 }));
    const edited: OfficeLayout = {
      ...p.layout,
      furniture: p.layout.furniture.filter((f) => f.uid !== 'room-1-shelf'),
    };
    const grown = planRooms(catalog, edited, p.state, open({ a: 9, b: 1 }))!;
    expect(grown.changed).toBe(false);
    expect(grown.canGrow.has('a')).toBe(false);
    const closed = planRooms(catalog, edited, grown.state, open({ b: 1 }))!;
    expect(closed.changed).toBe(false);
    // Turned off: it stays, the rest goes.
    const off = removeRooms(catalog, edited, closed.state);
    expect(off.layout.furniture.some((f) => f.uid.startsWith('room-1-'))).toBe(true);
    expect(off.layout.furniture.some((f) => f.uid.startsWith('room-2-'))).toBe(false);
  });

  it('keeps the user’s changes to the meeting room', () => {
    const p = plan([]);
    const edited: OfficeLayout = {
      ...p.layout,
      furniture: p.layout.furniture.filter((f) => f.uid !== 'room-meeting-board'),
    };
    expect(planRooms(catalog, edited, p.state, [])!.changed).toBe(false);
  });

  it('never builds over what the user drew below the office', () => {
    const p = plan([]);
    const drawn = plan(open({ a: 1 })).state.rooms[0];
    const layout = structuredClone(plan(open({ a: 1 })).layout);
    const clean = removeRooms(catalog, layout, plan(open({ a: 1 })).state).layout;
    expect(clean.cols).toBe(office.cols);
    // A lone wall where the first room would stand.
    const wide = structuredClone(p.layout);
    while (wide.cols <= drawn.col + 3) {
      const c = wide.cols;
      const widen = <T>(a: T[] | undefined, fill: T) =>
        a?.flatMap((v, i) => (i % c === c - 1 ? [v, fill] : [v]));
      wide.tiles = widen(wide.tiles, TileType.VOID)!;
      wide.tileColors = widen(wide.tileColors, null);
      wide.wallSets = widen(wide.wallSets, null);
      wide.areaTiles = widen(wide.areaTiles, null);
      wide.carpetTiles = widen(wide.carpetTiles, null);
      wide.cols = c + 1;
    }
    const at = (drawn.row + 2) * wide.cols + drawn.col + 3;
    wide.tiles[at] = TileType.WALL;
    const next = planRooms(catalog, wide, p.state, open({ a: 1 }))!;
    expect(next.layout.tiles[(drawn.row + 2) * next.layout.cols + drawn.col + 3]).toBe(
      TileType.WALL,
    );
    expect(next.state.rooms[0].col).not.toBe(drawn.col);
  });

  it('gives the office back as it was when turned off', () => {
    const p = plan(many(5, 9));
    const { layout } = removeRooms(catalog, p.layout, p.state);
    expect([layout.cols, layout.rows]).toEqual([office.cols, office.rows]);
    expect(layout.tiles).toEqual(office.tiles);
    expect(layout.furniture).toEqual(office.furniture);
    expect(layout.areas).toEqual(office.areas);
    expect(layout.areaTiles).toEqual(office.areaTiles);
    expect(layout.tileColors).toEqual(office.tileColors);
  });

  it('says when the office is closed all round', () => {
    const closed = structuredClone(office);
    for (let col = 0; col < 20; col++) closed.tiles[20 * closed.cols + col] = TileType.WALL;
    const p = planRooms(catalog, closed, null, open({ a: 1 }))!;
    expect(p.linked).toBe(false);
    // With an opening on its right, the corridor goes round.
    closed.tiles[18 * closed.cols + 19] = TileType.FLOOR_1;
    const right = planRooms(catalog, closed, null, open({ a: 1 }))!;
    expect(right.linked).toBe(true);
  });
});
