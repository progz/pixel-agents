/**
 * Conversation rooms, the pure half (core/src/rooms): what a layout should hold
 * for the open conversations, over the bundled default office.
 */

import * as fs from 'fs';
import * as path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';

import {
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
    expect(posts(p)).toEqual({ a: 6, b: 6, c: 6 });
    expect(p.state.meeting!.posts).toBe(MEETING_POSTS);
    expect(p.linked).toBe(true);
    expect(p.unplaced).toEqual([]);
  });

  it('keeps a room as it is until it is short of posts, then adds just those', () => {
    const p6 = plan(open({ a: 6 }));
    expect(posts(p6)).toEqual({ a: 6 });
    expect(planRooms(catalog, p6.layout, p6.state, open({ a: 3 }))!.changed).toBe(false);
    let last = p6;
    for (const n of [7, 8, 9, 10, 15]) {
      const next = plan(open({ a: n }), last);
      expect(posts(next)).toEqual({ a: n });
      // What stood stays where it stood.
      expect(next.layout.furniture).toEqual(expect.arrayContaining(last.layout.furniture));
      last = next;
    }
    expect(last.canGrow.has('a')).toBe(false);
    // Seventeen agents and the main one: no more than fifteen posts.
    expect(planRooms(catalog, last.layout, last.state, open({ a: 18 }))!.changed).toBe(false);
    // Fewer agents: the posts stay, to be used again.
    expect(posts(plan(open({ a: 1 }), last))).toEqual({ a: 15 });
  });

  it('holds ten rooms of fifteen posts, or twenty-one of six', () => {
    const big = plan(many(10, 15));
    expect(new Set(Object.values(posts(big)))).toEqual(new Set([15]));
    const small = plan(many(21, 1));
    expect(small.unplaced).toEqual([]);
    expect(plan(many(22, 1)).unplaced).toEqual(['c21']);
  });

  it('never grows a room into its neighbour', () => {
    // The twelfth takes the lower half of a slot: the one above it is stuck.
    const p = plan(many(12, 1));
    const stuck = p.state.rooms.filter((r) => !p.canGrow.has(r.key!)).map((r) => r.key!);
    expect(stuck.length).toBeGreaterThan(0);
    const grown = plan(many(12, 15), p);
    for (const key of stuck) expect(posts(grown)[key]).toBe(6);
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
    expect(posts(back)).toEqual({ a: 9, b: 6 });
    // Or the one from before any room.
    const all = plan(open({ a: 9, b: 1 }), { layout: office, state: big.state });
    expect(posts(all)).toEqual({ a: 9, b: 6 });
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
