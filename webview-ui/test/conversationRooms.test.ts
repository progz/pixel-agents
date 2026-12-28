/** Conversation rooms, the office's half: who sits where (roomsController.ts). */

import assert from 'node:assert/strict';

import { beforeAll, test } from 'vitest';

import { MEETING_POSTS, MEETING_ROOM_LABEL } from '../../core/src/rooms/index.js';
import {
  fitText,
  labelBox,
  labelSize,
  roomLabelDrawables,
} from '../src/office/engine/roomLabels.js';
import { dismissRoomsNotice, roomsNotice, takeRoomsNotice } from '../src/rooms/roomsNotice.js';
import { loadOffice, RoomsOffice } from './helpers/roomsOffice.js';

const MEETING = MEETING_ROOM_LABEL;

beforeAll(loadOffice);

/** Enough for a Buildout and a walk across a room. */
const SETTLE = 15;

test('three conversations each work in a room of their own', () => {
  const o = new RoomsOffice();
  for (const id of [1, 2, 3]) o.open(id);
  o.run(SETTLE);
  const zones = [1, 2, 3].map((id) => o.zone(o.ch(id)));
  assert.deepEqual(
    zones,
    [1, 2, 3].map((id) => o.area(id)),
  );
  assert.equal(new Set(zones).size, 3);
  for (const id of [1, 2, 3]) assert.ok(o.isSeated(o.ch(id)));
  o.checkSeats();
});

test('a new agent stands in its room while it is built, then sits', () => {
  const o = new RoomsOffice();
  o.open(1);
  assert.equal(o.ch(1).seatId, null);
  assert.equal(o.standsIn(o.ch(1)), o.area(1));
  o.run(SETTLE);
  assert.ok(o.isSeated(o.ch(1)));
});

test('four sub-agents sit in their room as it is', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  const { writes } = o;
  const subs = o.spawn(1, 4);
  o.sync();
  assert.equal(o.writes, writes);
  for (const id of subs) assert.equal(o.standsIn(o.ch(id)), o.area(1));
  o.run(SETTLE);
  for (const id of subs) {
    assert.equal(o.zone(o.ch(id)), o.area(1));
    assert.ok(o.isSeated(o.ch(id)));
  }
  o.checkSeats();
});

test('the main agent has the desk set apart, the others fill one table after another', () => {
  const o = new RoomsOffice();
  o.open(1);
  // Launched before the main agent's desk even shows.
  const early = o.spawn(1, 4, 'early');
  o.sync();
  o.run(SETTLE);
  assert.equal(o.post(1), 0);
  assert.deepEqual(early.map((id) => o.post(id)).sort(), [1, 2, 3, 4]);

  const late = o.spawn(1, 10, 'late');
  o.sync();
  o.run(SETTLE);
  assert.equal(o.post(1), 0);
  assert.deepEqual(
    late.map((id) => o.post(id)),
    [5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  );
  assert.ok([1, ...early, ...late].every((id) => o.isSeated(o.ch(id))));
  o.checkSeats();

  // A seat freed at the first table is given before any other.
  o.os.removeSubagent(1, 'late2');
  o.os.removeSubagent(1, 'early1');
  const [next] = o.spawn(1, 1, 'next');
  assert.equal(o.post(next), o.post(early[0])! === 1 ? 2 : 1);
});

test('the main agent’s desk is kept while it is away, and for it alone', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  o.os.addAgent(5, 0, 0, undefined, true, undefined, 1);
  o.os.setTeamInfo(5, 'team', 'reviewer', false, 1);
  o.run(SETTLE);
  const table = o.ch(1).seatId!.replace('-0', '-4');
  const desk = o.ch(1).seatId!;

  // By hand the main agent may work at a table; its desk stays empty.
  o.os.reassignSeat(1, table);
  assert.equal(o.ch(1).seatId, table);
  o.os.reassignSeat(5, desk);
  assert.equal(o.post(5), 1);
  o.open(2);
  o.run(SETTLE);
  o.os.reassignSeat(2, desk);
  assert.equal(o.zone(o.ch(2)), o.area(2));

  // Five members, five posts: the server adds none, so the last goes to the meeting room.
  const subs = o.spawn(1, 3);
  o.sync();
  o.run(SETTLE);
  assert.equal(o.posts(1), 5);
  assert.deepEqual(
    subs.map((id) => o.zone(o.ch(id))),
    [o.area(1), o.area(1), MEETING],
  );
  assert.equal(o.os.seats.get(desk)!.assigned, false);
  o.os.reassignSeat(1, desk);
  assert.equal(o.post(1), 0);
});

test('reloaded with fourteen sub-agents, the main agent has its desk again', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  const subs = o.spawn(1, 14);
  o.sync();
  o.run(SETTLE);
  assert.ok(subs.every((id) => o.zone(o.ch(id)) === o.area(1)));

  // A page opened now, on the rooms as they are.
  const page = o.reload();
  page.os.addAgent(1, 0, 0, undefined, true);
  page.spawn(1, 14);
  page.run(SETTLE);
  assert.equal(page.post(1), 0);
  assert.ok(page.members(1).every((ch) => page.zone(ch) === page.area(1) && page.isSeated(ch)));
  page.checkSeats();
});

test('eight at once: one change of the layout, nine posts, all seated', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  const { writes } = o;
  const subs = o.spawn(1, 8);
  assert.equal(subs.filter((id) => !o.ch(id).seatId).length, 4); // they wait
  assert.ok(subs.every((id) => o.standsIn(o.ch(id)) === o.area(1)));
  o.sync();
  assert.equal(o.writes, writes + 1);
  assert.equal(o.posts(1), 9);
  o.run(SETTLE);
  for (const id of [1, ...subs]) {
    assert.equal(o.zone(o.ch(id)), o.area(1));
    assert.ok(o.isSeated(o.ch(id)));
  }
  o.checkSeats();
});

test('a room growing moves no one who is in it', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.open(2);
  o.run(SETTLE);
  for (let i = 0; i < 12; i++) {
    const [sub] = o.spawn(1, 1, `one-by-one-${i}-`);
    const others = [...o.os.characters.values()].filter((ch) => ch.id !== sub);
    const before = others.map((ch) => [ch.id, ch.seatId, ch.x, ch.y, ch.state]);
    o.sync();
    o.run(0.1);
    assert.deepEqual(
      others.map((ch) => [ch.id, ch.seatId, ch.x, ch.y, ch.state]),
      before,
    );
    o.run(SETTLE);
    assert.ok(o.isSeated(o.ch(sub)), `sub ${i}`);
    assert.equal(o.zone(o.ch(sub)), o.area(1));
  }
  assert.equal(o.posts(1), 13);
  o.checkSeats();
});

test('seventeen: fifteen posts, three straight to the meeting room, side by side', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  const subs = o.spawn(1, 17);
  const over = subs.filter((id) => o.zone(o.ch(id)) === MEETING);
  assert.equal(over.length, 3);
  assert.ok(over.every((id) => o.standsIn(o.ch(id)) === MEETING));
  o.sync();
  assert.equal(o.posts(1), 15);
  o.run(SETTLE);
  const zones = subs.map((id) => o.zone(o.ch(id)));
  assert.equal(zones.filter((z) => z === o.area(1)).length, 14);
  assert.equal(zones.filter((z) => z === MEETING).length, 3);
  assert.ok(subs.every((id) => o.isSeated(o.ch(id))));
  o.checkSeats();

  // One in the meeting room stays there though a desk of its room is freed.
  const inRoom = subs.findIndex((id) => o.zone(o.ch(id)) === o.area(1));
  o.os.removeSubagent(1, `t${inRoom}`);
  o.run(SETTLE);
  assert.ok(over.every((id) => o.zone(o.ch(id)) === MEETING));
});

test('the posts of those who left serve the next ones', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  o.spawn(1, 8);
  o.sync();
  o.run(SETTLE);
  const { writes } = o;
  o.os.removeAllSubagents(1);
  o.sync();
  o.run(SETTLE);
  const subs = o.spawn(1, 8, 'again');
  o.sync();
  o.run(SETTLE);
  assert.equal(o.writes, writes);
  assert.ok(subs.every((id) => o.isSeated(o.ch(id)) && o.zone(o.ch(id)) === o.area(1)));
  o.checkSeats();
});

test('two conversations overflowing at once, a full meeting room, then freed posts', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.open(2);
  o.run(SETTLE);
  // Neither room can grow (walled in): 4 more each, then the meeting room's 12.
  o.sync({ canGrow: false });
  const a = o.spawn(1, 12, 'a');
  const b = o.spawn(2, 8, 'b');
  const c = o.spawn(1, 2, 'c');
  o.run(SETTLE);
  const meeting = [...a, ...b].filter((id) => o.zone(o.ch(id)) === MEETING);
  assert.equal(meeting.length, MEETING_POSTS);
  for (const id of c) {
    assert.equal(o.ch(id).seatId, null);
    assert.equal(o.standsIn(o.ch(id)), o.area(1), 'waits in its own room');
  }
  o.checkSeats();

  // A post of its room goes to the first who waits, one of the meeting room to the next.
  o.os.removeSubagent(1, `a${a.findIndex((id) => o.zone(o.ch(id)) === o.area(1))}`);
  o.run(1);
  assert.equal(o.zone(o.ch(c[0])), o.area(1));
  assert.equal(o.ch(c[1]).seatId, null);
  o.os.removeSubagent(2, `b${b.findIndex((id) => o.zone(o.ch(id)) === MEETING)}`);
  o.run(1);
  assert.equal(o.zone(o.ch(c[1])), MEETING);
  o.run(60);
  assert.ok(c.every((id) => o.isSeated(o.ch(id))));
  o.checkSeats();
});

test('a Teammate and its sub-agents work in the room of its Lead', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  o.os.addAgent(5, 0, 0, undefined, true, undefined, 1);
  o.os.setTeamInfo(5, 'team', 'reviewer', false, 1);
  const [sub] = o.spawn(5, 1);
  o.sync();
  o.run(SETTLE);
  assert.equal(o.zone(o.ch(5)), o.area(1));
  assert.equal(o.zone(o.ch(sub)), o.area(1));
});

test('a session found to be a Teammate leaves its room for its Lead’s', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.open(2);
  o.run(SETTLE);
  o.os.setTeamInfo(2, 'team', 'reviewer', false, 1);
  o.sync();
  o.run(60);
  assert.equal(o.zone(o.ch(2)), o.area(1));
  assert.ok(o.isSeated(o.ch(2)));
  o.checkSeats();
});

test('without space for its room, a conversation works in the meeting room', () => {
  const o = new RoomsOffice();
  let id = 1;
  do o.open(id);
  while (o.area(id++) !== undefined);
  const last = id - 1;
  const [sub] = o.spawn(last, 1);
  o.sync();
  o.run(60);
  assert.equal(o.zone(o.ch(last)), MEETING);
  assert.equal(o.zone(o.ch(sub)), MEETING);
  assert.ok(o.isSeated(o.ch(sub)));

  // A conversation closes: its room makes one for the agent that had none.
  o.os.removeAgent(1);
  o.sync();
  o.run(90);
  assert.equal(o.zone(o.ch(last)), o.area(last));
  assert.ok(o.isSeated(o.ch(last)));
  assert.equal(o.zone(o.ch(sub)), MEETING); // settled there
  o.checkSeats();
});

test('the setting turned on moves everyone to their rooms, off back to the office', () => {
  const o = new RoomsOffice();
  for (const id of [1, 2]) o.os.addAgent(id, 0, 0, undefined, true);
  const [sub] = o.spawn(1, 1);
  o.sync();
  o.run(90);
  for (const id of [1, 2]) assert.ok(o.isSeated(o.ch(id)) && o.zone(o.ch(id)) === o.area(id));
  assert.equal(o.zone(o.ch(sub)), o.area(1));

  o.sync({ on: false });
  o.run(30);
  assert.ok(![...o.os.seats.keys()].some((uid) => uid.startsWith('room-')));
  for (const id of [1, 2, sub]) {
    const ch = o.ch(id);
    assert.ok(ch.seatId);
    assert.notEqual(o.os.getLayout().tiles[ch.tileRow * o.os.getLayout().cols + ch.tileCol], 255);
  }
});

test('a saved seat is kept in its own room only', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.open(2);
  o.run(SETTLE);
  const mine = [...o.os.seats.keys()].filter((uid) => o.os.seatZone(uid) === o.area(1));
  const theirs = [...o.os.seats.keys()].filter((uid) => o.os.seatZone(uid) === o.area(2));
  o.os.syncAgent(1, 0, 0, theirs[3]);
  assert.equal(o.zone(o.ch(1)), o.area(1));
  o.os.syncAgent(1, 0, 0, mine[3]);
  assert.equal(o.ch(1).seatId, mine[3]);
});

test('sub-agents come back to their own seats after a resync', () => {
  const o = new RoomsOffice();
  o.open(1);
  o.run(SETTLE);
  const seats = o.spawn(1, 4).map((id) => o.ch(id).seatId);
  o.run(SETTLE);
  o.os.detachSubagentsForResync();
  assert.deepEqual(
    o.spawn(1, 4).map((id) => o.ch(id).seatId),
    seats,
  );
  o.checkSeats();
});

test('the rooms are named, and their growth told once to the camera', () => {
  const o = new RoomsOffice();
  assert.deepEqual(o.os.rooms.labels(), []);
  const before = o.os.getLayout();
  o.open(1);
  assert.deepEqual(
    o.os.rooms.labels().map((l) => l.text),
    [o.area(1), MEETING],
  );
  const after = o.os.getLayout();
  o.os.rooms.noteGrowth(before, after);
  assert.deepEqual(o.os.rooms.takeGrowth(), {
    cols: after.cols - before.cols,
    rows: after.rows - before.rows,
  });
  assert.equal(o.os.rooms.takeGrowth(), null);
  assert.equal(
    fitText('abcdefgh', 5, (t) => t.length),
    'abcd…',
  );
});

test("a room's label wears its Area's colour, above what hangs on its wall and no wider", () => {
  const o = new RoomsOffice();
  for (const id of [1, 2, 3]) o.open(id);
  const { areas, furniture } = o.os.getLayout();
  const labels = o.os.rooms.labels();
  assert.equal(labels.length, 4);
  assert.equal(o.os.rooms.labels(), labels, 'the same labels until something changes');
  for (const label of labels) {
    assert.equal(label.color, areas!.find((a) => a.label === label.text)!.color);
    assert.equal(label.cols, label.text === MEETING ? 17 : 14);
    const wide = { ...label, text: 'a very long title '.repeat(9) };
    // What hangs on this wall: placed from the row above it.
    const hung = furniture.filter(
      (f) => f.row === label.row - 1 && f.col >= label.col && f.col < label.col + label.cols,
    );
    assert.ok(
      hung.some((f) => f.type === 'CLOCK'),
      label.text,
    );
    for (const zoom of [1, 2, 3, 4]) {
      const s = 16 * zoom;
      const measure = (t: string) => t.length * labelSize(zoom).font * 0.6;
      const box = labelBox(wide, zoom, measure);
      assert.ok(box.text.endsWith('…'));
      assert.ok(box.x >= label.col * s && box.x + box.width <= (label.col + label.cols) * s);
      assert.ok(box.y + box.height <= (label.row - 1) * s);
      assert.equal(labelBox(label, zoom, measure).text, label.text);
    }
  }
  const meeting = labels.find((l) => l.text === MEETING)!;
  assert.ok(labels.every((l) => l === meeting || l.color !== meeting.color));
});

test('a label lies under whoever walks by, and over a wall that would cover it', () => {
  const ctx = { save() {}, restore() {}, measureText: (t: string) => ({ width: t.length * 9 }) };
  const label = { text: 'app 1', color: 'red', col: 0, row: 3, cols: 14 };
  const zs = (above: 0 | 1) => {
    const map = ([1, 1, above, 0] as const).map((tile) => Array<0 | 1>(14).fill(tile));
    const c = ctx as unknown as CanvasRenderingContext2D;
    return roomLabelDrawables(c, [label], map, 0, 0, 2).map((d) => d.zY);
  };
  assert.deepEqual(zs(1), [-Infinity], 'a corridor above: on its floor');
  assert.deepEqual(zs(0), [-Infinity, 3 * 16], 'a room above: on its bottom wall too');
});

test('the notice shows once, until it is closed', () => {
  const full = { active: true, rooms: [], notice: 'full' as const };
  takeRoomsNotice(full);
  assert.equal(roomsNotice(), 'full');
  dismissRoomsNotice();
  takeRoomsNotice({ ...full });
  assert.equal(roomsNotice(), null);
});
