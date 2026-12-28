/**
 * Sub-agents at desks of their own: where each sits, that its PC runs while it
 * works, and that its seat is given up on every way out, to a main agent
 * included. With no seat left it stands by its parent (helperFollow.test.ts).
 *
 *   Area "Blue" = columns 0..5, "Red" = columns 6..14
 *   row 1..2  desk + PC over columns 1, 4, 8, 12   (chairs under them, row 3)
 *   row 6     a plain chair at column 2, no PC
 */

import assert from 'node:assert/strict';

import { beforeAll, test, vi } from 'vitest';

import type { FurnitureInteractive } from '../../core/src/furniture/interactive.js';
import { HELPER_FOLLOW_RADIUS_TILES, HELPER_STAND_UP_DELAY_SEC } from '../src/constants.js';
import { getCharacterSprite } from '../src/office/engine/characters.js';
import { OfficeState } from '../src/office/engine/officeState.js';
import type { LoadedAssetData } from '../src/office/layout/furnitureCatalog.js';
import { buildDynamicCatalog } from '../src/office/layout/furnitureCatalog.js';
import type { CharacterSprites } from '../src/office/sprites/spriteData.js';
import type { Character, OfficeLayout, PlacedFurniture } from '../src/office/types.js';
import { CharacterState, TILE_SIZE, TileType } from '../src/office/types.js';

type CatalogAsset = LoadedAssetData['catalog'][number];

const PC: FurnitureInteractive = {
  agentUse: 'workstation',
  label: { name: 'PC', lines: [{ when: ['free'], text: 'Free' }] },
  panel: 'terminal',
  states: [{ state: 'on', when: ['agentWorking', 'panelInUse'] }],
};

beforeAll(() => {
  const asset = (id: string, category: string, extra: Partial<CatalogAsset> = {}) => ({
    id,
    label: id,
    category,
    width: TILE_SIZE,
    height: TILE_SIZE,
    footprintW: 1,
    footprintH: 1,
    isDesk: category === 'desks',
    ...extra,
  });
  const pc = { groupId: 'PC', canPlaceOnSurfaces: true, interactive: PC, orientation: 'front' };
  const catalog: CatalogAsset[] = [
    asset('DESK', 'desks', { height: 2 * TILE_SIZE, footprintH: 2 }),
    asset('PC_OFF', 'misc', { ...pc, state: 'off' }),
    asset('PC_ON', 'misc', { ...pc, state: 'on' }),
    asset('CHAIR_BACK', 'chairs', { groupId: 'CHAIR', orientation: 'back' }),
  ];
  const sprites = Object.fromEntries(catalog.map((a) => [a.id, [['x']]]));
  assert.ok(buildDynamicCatalog({ catalog, sprites }));
});

const COLS = 15;
const ROWS = 9;

const desk = (name: string, col: number): PlacedFurniture[] => [
  { uid: `desk-${name}`, type: 'DESK', col, row: 1 },
  { uid: `pc-${name}`, type: 'PC_OFF', col, row: 1 },
  { uid: name, type: 'CHAIR_BACK', col, row: 3 },
];
const PLAIN: PlacedFurniture = { uid: 'plain', type: 'CHAIR_BACK', col: 2, row: 6 };
const A = desk('a', 1);
const B = desk('b', 4);
const C = desk('c', 8);
const D = desk('d', 12);

function layoutOf(furniture: PlacedFurniture[], areas = false): OfficeLayout {
  const tiles = COLS * ROWS;
  return {
    version: 1,
    cols: COLS,
    rows: ROWS,
    tiles: new Array<TileType>(tiles).fill(TileType.FLOOR_1),
    furniture,
    ...(areas
      ? { areaTiles: Array.from({ length: tiles }, (_, i) => (i % COLS <= 5 ? 'Blue' : 'Red')) }
      : {}),
  };
}

/** An office with agent 1 at desk a. */
function office(furniture: PlacedFurniture[], areas = false): OfficeState {
  const os = new OfficeState(layoutOf(furniture, areas));
  os.addAgent(1, 0, 0, 'a', true);
  return os;
}

/** Run the office for `seconds` in 1/30 s frames. */
function run(os: OfficeState, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 30) os.update(1 / 30);
}

const add = (os: OfficeState, toolId = 'tool-1'): Character =>
  os.characters.get(os.addSubagent(1, toolId))!;

function assertSitsIn(os: OfficeState, ch: Character, uid: string): void {
  const seat = os.seats.get(uid)!;
  assert.equal(ch.seatId, uid);
  assert.equal(ch.state, CharacterState.TYPE);
  assert.deepEqual([ch.tileCol, ch.tileRow, ch.dir], [seat.seatCol, seat.seatRow, seat.facingDir]);
}

/** Every held seat has one holder in the office, and every free one none. */
function assertSeatsAddUp(os: OfficeState): void {
  const held = [...os.characters.values()].flatMap((ch) => (ch.seatId ? [ch.seatId] : []));
  assert.equal(new Set(held).size, held.length, 'no seat held twice');
  const assigned = [...os.seats].flatMap(([uid, seat]) => (seat.assigned ? [uid] : []));
  assert.deepEqual(assigned.sort(), held.sort());
}

function assertStandsByParent(os: OfficeState, ch: Character): void {
  const home = os.seats.get(os.characters.get(1)!.seatId!)!;
  assert.equal(ch.seatId, null);
  const far = Math.max(Math.abs(ch.tileCol - home.seatCol), Math.abs(ch.tileRow - home.seatRow));
  assert.ok(far > 0 && far <= HELPER_FOLLOW_RADIUS_TILES, `${far} tiles away`);
  assert.equal(os.getSeatAtTile(ch.tileCol, ch.tileRow), null, 'not on a chair');
}

const sprites = {
  walk: {},
  typing: [0, 1, 2, 3].map(() => ['typing', 'typing']),
  reading: {},
  seated: [0, 1, 2, 3].map(() => 'seated'),
} as unknown as CharacterSprites;

test('it appears by its parent, walks to the closest PC, past a closer chair, and turns it on', () => {
  const os = office([...A, ...C, ...B, PLAIN]);
  const sub = add(os);
  assert.equal(sub.seatId, 'b');
  assert.equal(sub.matrixEffect, 'spawn');
  assert.notDeepEqual([sub.tileCol, sub.tileRow], [4, 3], 'not in its chair yet');
  run(os, 0.5);
  assert.equal(sub.state, CharacterState.WALK);
  assert.equal(os.pieceShownState('pc-b'), null);

  run(os, 6);
  assertSitsIn(os, sub, 'b');
  assert.equal(os.pieceShownState('pc-b'), 'on');
});

test('a click on its PC leads to the terminal of its parent', () => {
  const os = office([...A, ...B]);
  add(os);
  run(os, 6);
  assert.deepEqual(os.pieces.view('pc-b', { readOnly: false })?.click, {
    kind: 'agentTerminal',
    agentId: 1,
  });
});

test('between two tools it types on, PC on; idle it rests in its chair, PC off, and never wanders', () => {
  const os = office([...A, ...B]);
  const sub = add(os);
  run(os, 6);
  os.setAgentActive(sub.id, false);
  run(os, HELPER_STAND_UP_DELAY_SEC / 2);
  assert.equal(os.pieceShownState('pc-b'), 'on');
  assert.equal(getCharacterSprite(sub, sprites), 'typing');

  run(os, HELPER_STAND_UP_DELAY_SEC);
  assert.equal(os.pieceShownState('pc-b'), null);
  assert.equal(getCharacterSprite(sub, sprites), 'seated');
  for (let i = 0; i < 6; i++) {
    run(os, 10);
    assertSitsIn(os, sub, 'b');
  }

  os.setAgentActive(sub.id, true);
  run(os, 0.1);
  assert.equal(os.pieceShownState('pc-b'), 'on');
});

test('several at once each get a seat, PCs first; past the last one they stand by their parent', () => {
  const os = office([...A, ...B, ...C, PLAIN]);
  const subs = ['t1', 't2', 't3', 't4', 't5'].map((toolId) => add(os, toolId));
  assert.deepEqual(
    subs.map((s) => s.seatId),
    ['b', 'c', 'plain', null, null],
  );
  run(os, 10);
  assertSitsIn(os, subs[0], 'b');
  assertSitsIn(os, subs[1], 'c');
  assertSitsIn(os, subs[2], 'plain');
  assertStandsByParent(os, subs[3]);
  assertStandsByParent(os, subs[4]);
  assertSeatsAddUp(os);
  assert.equal(os.characters.get(1)!.seatId, 'a');
});

test("it sits in its parent's Area before a closer PC in another", () => {
  // Parent at b (4,3), in Blue: a is 3 away in Blue, c 2 away in Red.
  const os = new OfficeState(layoutOf([...A, ...B, ...desk('c', 6)], true));
  os.addAgent(1, 0, 0, 'b', true);
  assert.equal(add(os).seatId, 'a');
});

test('a seat walled off is not given', () => {
  const layout = layoutOf([...A, ...B, ...C]);
  for (const [col, row] of [
    [3, 3],
    [5, 3],
    [4, 4],
  ]) {
    layout.tiles[row * COLS + col] = TileType.WALL;
  }
  const os = new OfficeState(layout);
  os.addAgent(1, 0, 0, 'a', true);
  assert.equal(add(os).seatId, 'c');
});

test('its seat is free and its PC off as soon as it ends, by each way out', () => {
  const ways: Array<(os: OfficeState) => void> = [
    (os) => os.removeSubagent(1, 'tool-1'),
    (os) => os.removeAllSubagents(1),
    (os) => os.detachSubagentsForResync(),
  ];
  for (const end of ways) {
    const os = office([...A, ...B]);
    add(os);
    run(os, 6);
    end(os);
    assert.equal(os.seats.get('b')!.assigned, false);
    // A layout change during the despawn effect must not hand it the seat back.
    os.rebuildFromLayout(os.getLayout());
    run(os, 1);
    assert.equal(os.seats.get('b')!.assigned, false);
    assert.equal(os.pieceShownState('pc-b'), null);
    assertSeatsAddUp(os);
  }
});

test('after a resync it is back in its chair at once; a seat taken meanwhile is another one', () => {
  const os = office([...A, ...B, ...C]);
  add(os);
  run(os, 6);
  os.detachSubagentsForResync();
  const back = add(os);
  assert.equal(back.matrixEffect, null);
  assertSitsIn(os, back, 'b');

  os.detachSubagentsForResync();
  os.addAgent(2, 1, 0, 'b', true);
  assert.equal(add(os).seatId, 'c');
  assertSeatsAddUp(os);
});

test('a layout change while it works: it keeps its seat, follows a moved chair, finds another', () => {
  const os = office([...A, ...B]);
  const sub = add(os);
  run(os, 6);
  os.rebuildFromLayout(layoutOf([...A, ...B, PLAIN]));
  assertSitsIn(os, sub, 'b');

  // Its desk moves: it walks over.
  os.rebuildFromLayout(layoutOf([...A, ...desk('b', 9)]));
  run(os, 10);
  assertSitsIn(os, sub, 'b');

  // Its desk goes, another is there: that one.
  os.rebuildFromLayout(layoutOf([...A, ...C]));
  run(os, 10);
  assertSitsIn(os, sub, 'c');
  assertSeatsAddUp(os);

  // None left: by its parent, in the office still. A desk again: seated again.
  os.rebuildFromLayout(layoutOf(A));
  run(os, 10);
  assertStandsByParent(os, sub);
  os.rebuildFromLayout(layoutOf([...A, ...B]));
  run(os, 10);
  assertSitsIn(os, sub, 'b');
  assertSeatsAddUp(os);
});

test('a layout change while it walks to its chair, the grid grown on the left', () => {
  const os = office([...A, ...D]);
  const sub = add(os);
  run(os, 1.5);
  assert.equal(sub.state, CharacterState.WALK);
  const col = sub.tileCol;
  const moved = [...A, ...D].map((f) => ({ ...f, col: f.col + 1 }));
  const grown = { ...layoutOf(moved), cols: COLS + 1 };
  grown.tiles = new Array<TileType>(grown.cols * ROWS).fill(TileType.FLOOR_1);
  os.rebuildFromLayout(grown, { col: 1, row: 0 });
  assert.equal(sub.tileCol, col + 1, 'walks on from where it was');
  run(os, 12);
  assertSitsIn(os, sub, 'd');
});

test('a main agent takes a free seat first; with none, that of a sub-agent, who stands by its parent', () => {
  const os = office([...A, ...B, ...C]);
  const sub = add(os);
  run(os, 6);
  os.addAgent(2, 1, 0, undefined, true);
  assert.equal(os.characters.get(2)!.seatId, 'c');
  assert.equal(sub.seatId, 'b');

  os.addAgent(3, 2, 0, undefined, true);
  assert.equal(os.characters.get(3)!.seatId, 'b');
  run(os, 8);
  assertStandsByParent(os, sub);
  assertSeatsAddUp(os);

  // Every seat is an agent's now: the next one gets none.
  os.addAgent(4, 3, 0, undefined, true);
  assert.equal(os.characters.get(4)!.seatId, null);
});

test("of several sub-agents' seats, it takes the PC in its Directory's Area", () => {
  for (let i = 0; i < 10; i++) {
    const os = office([...A, ...B, ...C, PLAIN], true);
    for (const toolId of ['t1', 't2', 't3']) add(os, toolId);
    os.setAreaMappings({ web: ['Red'], api: ['Blue'] });
    os.addAgent(2, 1, 0, undefined, true, 'web');
    assert.equal(os.characters.get(2)!.seatId, 'c');
    os.addAgent(3, 1, 0, undefined, true, 'api');
    assert.equal(os.characters.get(3)!.seatId, 'b', 'not the plain chair in Blue');
    assertSeatsAddUp(os);
  }
});

test('a main agent asking for the seat of a sub-agent gets it, and the sub-agent another', () => {
  const os = office([...A, ...B, ...C]);
  const sub = add(os);
  run(os, 6);
  os.addAgent(2, 1, 0, 'b', true);
  assert.equal(os.characters.get(2)!.seatId, 'b');
  run(os, 8);
  assertSitsIn(os, sub, 'c');
  assertSeatsAddUp(os);
});

test('a Teammate takes no seat from a sub-agent, and gives its own to no one', () => {
  const os = office([...A, ...B, ...C]);
  os.addAgent(2, 1, 0, undefined, true, undefined, 1);
  const sub = add(os);
  assert.deepEqual([os.characters.get(2)!.seatId, sub.seatId], ['b', 'c']);

  os.addAgent(3, 2, 0, undefined, true, undefined, 1);
  assert.equal(os.characters.get(3)!.seatId, null);
  assert.equal(sub.seatId, 'c');

  os.addAgent(4, 3, 0, 'b', true);
  assert.equal(os.characters.get(2)!.seatId, 'b', 'the Teammate stays');
  assert.equal(os.characters.get(4)!.seatId, 'c', "the sub-agent's");
});

test('a Teammate prefers a PC to a closer chair', () => {
  const os = office([...A, PLAIN, ...C]);
  os.addAgent(2, 1, 0, undefined, true, undefined, 1);
  assert.equal(os.characters.get(2)!.seatId, 'c');
});

test('a Teammate linked late moves closer, but never from a PC to a chair without one', () => {
  const os = office([...A, PLAIN, ...C, ...D]);
  os.addAgent(2, 1, 0, 'd', true);
  os.setTeamInfo(2, 'team', 'reviewer', false, 1);
  assert.equal(os.characters.get(2)!.seatId, 'c', 'a closer PC');

  os.addAgent(3, 2, 0, 'd', true);
  os.setTeamInfo(3, 'team', 'tester', false, 1);
  assert.equal(os.characters.get(3)!.seatId, 'd', 'keeps its PC');
  assertSeatsAddUp(os);
});

/** Desks a, b: agent 1 at a, the first sub-agent at b, the others standing. */
function crowded(...toolIds: string[]): { os: OfficeState; subs: Character[] } {
  const os = office([...A, ...B]);
  const subs = toolIds.map((toolId) => add(os, toolId));
  run(os, 6);
  assertSitsIn(os, subs[0], 'b');
  for (const sub of subs.slice(1)) assertStandsByParent(os, sub);
  return { os, subs };
}

test('a sub-agent ends: the oldest one standing takes its seat, then the next', () => {
  const { os, subs } = crowded('t1', 't2', 't3');
  os.removeSubagent(1, 't1');
  run(os, 8);
  assertSitsIn(os, subs[1], 'b');
  assertStandsByParent(os, subs[2]);
  assertSeatsAddUp(os);

  os.removeSubagent(1, 't2');
  run(os, 8);
  assertSitsIn(os, subs[2], 'b');
  assertSeatsAddUp(os);
});

test("another agent's sub-agents all end: a standing one takes a seat of theirs", () => {
  const os = office([...A, ...B, ...C]);
  os.addAgent(2, 1, 0, 'c', true);
  os.addSubagent(2, 'other');
  const sub = add(os);
  run(os, 6);
  assertStandsByParent(os, sub);
  os.removeAllSubagents(2);
  run(os, 8);
  assertSitsIn(os, sub, 'b');
  assertSeatsAddUp(os);
});

test('one spawned as a seat is freed does not jump the queue', () => {
  const { os, subs } = crowded('t1', 't2');
  os.removeSubagent(1, 't1');
  const late = add(os, 't3');
  assert.deepEqual([subs[1].seatId, late.seatId], ['b', null]);
  assertSeatsAddUp(os);
});

test('the main agent that took its seat leaves: the sub-agent sits there again', () => {
  const { os, subs } = crowded('t1');
  os.addAgent(2, 1, 0, undefined, true);
  run(os, 8);
  assertStandsByParent(os, subs[0]);
  os.removeAgent(2);
  run(os, 8);
  assertSitsIn(os, subs[0], 'b');
  assertSeatsAddUp(os);
});

test('a Teammate leaves: a standing sub-agent takes its seat', () => {
  const os = office([...A, ...B]);
  os.addAgent(2, 1, 0, undefined, true, undefined, 1);
  const sub = add(os);
  run(os, 3);
  assertStandsByParent(os, sub);
  os.removeAgent(2);
  run(os, 8);
  assertSitsIn(os, sub, 'b');
  assertSeatsAddUp(os);
});

test('an agent changes seats: a standing sub-agent takes the one it left', () => {
  const os = office([...A, ...B, ...C]);
  os.addAgent(2, 1, 0, 'b', true);
  os.addAgent(3, 2, 0, 'c', true);
  const sub = add(os);
  run(os, 3);
  assertStandsByParent(os, sub);
  // Someone else's seat: agent 2 keeps its own, and it is not given twice.
  os.reassignSeat(2, 'c');
  assert.equal(os.characters.get(2)!.seatId, 'b');
  run(os, 3);
  assert.equal(sub.seatId, null);
  assertSeatsAddUp(os);

  os.removeAgent(3);
  os.reassignSeat(2, 'c');
  run(os, 8);
  assertSitsIn(os, sub, 'b');
  assertSeatsAddUp(os);
});

test('a resync: a seat goes back to the one that sat there, or to one standing if it ended', () => {
  const { os } = crowded('t1', 't2');
  os.detachSubagentsForResync();
  run(os, 0.5); // frames go by before the replay
  // The replay lists the standing one first.
  const standing = add(os, 't2');
  run(os, 0.5);
  assert.equal(standing.seatId, null, 'the seat waits for the one that sat there');
  assertSitsIn(os, add(os, 't1'), 'b');
  run(os, 5);
  assertStandsByParent(os, standing);
  assertSeatsAddUp(os);

  os.detachSubagentsForResync();
  const left = add(os, 't2'); // t1 ended meanwhile
  run(os, 10);
  assertSitsIn(os, left, 'b');
  assertSeatsAddUp(os);
});

test('a resync keeps their order: the oldest still goes first, however the replay lists them', () => {
  const { os } = crowded('t1', 't2', 't3');
  os.detachSubagentsForResync();
  const [third, second, first] = ['t3', 't2', 't1'].map((toolId) => add(os, toolId));
  assert.ok(first.id > second.id && second.id > third.id);
  run(os, 3);
  os.removeSubagent(1, 't1');
  run(os, 8);
  assertSitsIn(os, second, 'b');
  assertStandsByParent(os, third);
});

test('a new main agent comes before a standing sub-agent for a freed seat', () => {
  const { os, subs } = crowded('t1', 't2');
  os.removeSubagent(1, 't1');
  os.addAgent(2, 1, 0, undefined, true);
  run(os, 8);
  assert.equal(os.characters.get(2)!.seatId, 'b');
  assertStandsByParent(os, subs[1]);

  // Even once the sub-agent is on its way there.
  os.removeAgent(2);
  run(os, 0.5);
  assert.equal(subs[1].seatId, 'b');
  os.addAgent(3, 1, 0, undefined, true);
  assert.equal(os.characters.get(3)!.seatId, 'b');
  assertSeatsAddUp(os);
});

test('a seated sub-agent stays put when a better seat is freed', () => {
  const os = office([...A, ...B, PLAIN]);
  os.addAgent(2, 1, 0, 'b', true);
  const sub = add(os);
  run(os, 6);
  assertSitsIn(os, sub, 'plain');
  os.removeAgent(2);
  run(os, 5);
  assertSitsIn(os, sub, 'plain');
  assertSeatsAddUp(os);
});

test('seats are looked for once per freed seat, not on every frame', () => {
  // Desk b is walled off: agent 2 sits there, and leaves a seat no one can walk to.
  const layout = layoutOf([...A, ...B]);
  for (const [col, row] of [
    [3, 3],
    [5, 3],
    [4, 4],
  ]) {
    layout.tiles[row * COLS + col] = TileType.WALL;
  }
  const os = new OfficeState(layout);
  os.addAgent(1, 0, 0, 'a', true);
  os.addAgent(2, 1, 0, 'b', true);
  const sub = add(os);
  run(os, 3);
  const search = vi.spyOn(os as unknown as { seatNear: () => string | null }, 'seatNear');
  run(os, 5);
  assert.equal(search.mock.calls.length, 0);
  os.removeAgent(2);
  run(os, 5);
  assert.equal(search.mock.calls.length, 1);
  assertStandsByParent(os, sub);

  // The wall goes: a layout change looks again.
  os.rebuildFromLayout(layoutOf([...A, ...B]));
  run(os, 8);
  assertSitsIn(os, sub, 'b');
  assertSeatsAddUp(os);
});

test('its seat is never saved', () => {
  const os = office([...A, ...B]);
  add(os);
  assert.deepEqual(Object.keys(os.getPersistableSeats()), ['1']);
});
