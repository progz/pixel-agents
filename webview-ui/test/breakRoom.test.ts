/** The break room: agents with nothing to do, with a room per conversation (breakRoom.ts). */

import assert from 'node:assert/strict';

import { beforeAll, test } from 'vitest';

import { MEETING_ROOM_LABEL } from '../../core/src/rooms/index.js';
import { BREAK_DELAY_SEC } from '../src/constants.js';
import type { Character } from '../src/office/types.js';
import { CharacterState } from '../src/office/types.js';
import { loadOffice, RoomsOffice } from './helpers/roomsOffice.js';

beforeAll(loadOffice);

/** A walk from the farthest corner, at the usual pace. */
const WALK = 40;

/** Agent 1 at work at its desk. */
function working(): RoomsOffice {
  const o = new RoomsOffice();
  o.open(1);
  o.run(15);
  assert.ok(o.isSeated(o.ch(1)));
  return o;
}

/** Where a character is: the seat it is in, whoever's it is. */
const seatUnder = (o: RoomsOffice, ch: Character) => o.os.getSeatAtTile(ch.tileCol, ch.tileRow);

const onSofa = (o: RoomsOffice, ch: Character): boolean => {
  const uid = seatUnder(o, ch);
  return uid !== null && !uid.startsWith('room-') && !o.os.seatWorkstations.has(uid);
};

test('an agent done working goes to a sofa after the delay, its desk kept, and comes back', () => {
  const o = working();
  const desk = o.ch(1).seatId!;
  o.os.setAgentActive(1, false);
  o.run(BREAK_DELAY_SEC - 1);
  assert.ok(o.isSeated(o.ch(1)));
  o.run(WALK);
  assert.ok(onSofa(o, o.ch(1)));
  assert.equal(o.ch(1).state, CharacterState.TYPE);
  assert.equal(o.ch(1).seatId, desk);
  assert.equal(o.os.seats.get(desk)!.assigned, true);
  // The sofa is not its seat: nothing is saved of it.
  assert.equal(o.os.getPersistableSeats()[1].seatId, desk);

  // It stays there.
  o.run(120);
  assert.ok(onSofa(o, o.ch(1)));

  o.os.setAgentActive(1, true);
  o.os.update(0.1);
  assert.equal(o.ch(1).hurries, true);
  o.run(WALK / 2);
  assert.equal(o.ch(1).seatId, desk);
  assert.ok(o.isSeated(o.ch(1)));
  assert.equal(o.ch(1).hurries, false);
});

test('an agent waiting on the user stays at its desk, and comes back to it to ask', () => {
  const o = working();
  o.os.setAgentActive(1, false);
  o.os.showWaitingBubble(1, true);
  o.run(BREAK_DELAY_SEC + WALK);
  assert.ok(o.isSeated(o.ch(1)));

  o.os.showWaitingBubble(1, false);
  o.run(BREAK_DELAY_SEC + WALK);
  assert.ok(onSofa(o, o.ch(1)));
  o.os.showPermissionBubble(1);
  o.run(WALK);
  assert.ok(o.isSeated(o.ch(1)));
});

test('an agent stays while its sub-agents or Teammates work', () => {
  const o = working();
  o.spawn(1, 1);
  o.os.setAgentActive(1, false);
  o.run(BREAK_DELAY_SEC + WALK);
  assert.ok(o.isSeated(o.ch(1)));
  o.os.removeAllSubagents(1);

  o.os.addAgent(5, 0, 0, undefined, true, undefined, 1);
  o.os.setTeamInfo(5, 'team', 'reviewer', false, 1);
  o.os.setAgentActive(5, true);
  o.run(BREAK_DELAY_SEC + WALK);
  assert.ok(o.isSeated(o.ch(1)));

  // Both done: both go, each to a sofa of its own.
  o.os.setAgentActive(5, false);
  o.run(BREAK_DELAY_SEC + WALK);
  assert.ok(onSofa(o, o.ch(1)) && onSofa(o, o.ch(5)));
  assert.notEqual(seatUnder(o, o.ch(1)), seatUnder(o, o.ch(5)));
});

test('a sub-agent rests in its chair, and one launched meanwhile sits in its parent’s room', () => {
  const o = working();
  o.os.setAgentActive(1, false);
  o.run(BREAK_DELAY_SEC + WALK);
  assert.ok(onSofa(o, o.ch(1)));
  const [sub] = o.spawn(1, 1);
  assert.equal(o.standsIn(o.ch(sub)), o.area(1));
  o.run(WALK);
  assert.ok(o.isSeated(o.ch(sub)) && o.zone(o.ch(sub)) === o.area(1));
  assert.ok(o.isSeated(o.ch(1)), 'its parent is back to wait for it');
  o.os.setAgentActive(sub, false);
  o.run(BREAK_DELAY_SEC * 2);
  assert.ok(o.isSeated(o.ch(sub)));
});

test('with every sofa taken an agent walks about in the break room only', () => {
  const o = new RoomsOffice();
  const ids = Array.from({ length: 10 }, (_, i) => i + 1);
  for (const id of ids) o.open(id);
  o.run(30);
  for (const id of ids) o.os.setAgentActive(id, false);
  o.run(BREAK_DELAY_SEC + 60);
  const sitting = ids.filter((id) => onSofa(o, o.ch(id)));
  assert.equal(new Set(sitting.map((id) => seatUnder(o, o.ch(id)))).size, sitting.length);
  const standing = ids.filter((id) => !sitting.includes(id));
  assert.ok(sitting.length > 0 && standing.length > 0);
  const rooms = [MEETING_ROOM_LABEL, ...ids.map((id) => o.area(id))];
  const { layout } = new RoomsOffice().os; // as drawn, before any room
  for (let i = 0; i < 30; i++) {
    o.run(2);
    for (const id of standing) {
      assert.ok(!rooms.includes(o.standsIn(o.ch(id)) ?? ''));
      assert.ok(o.ch(id).tileCol < layout.cols && o.ch(id).tileRow < layout.rows);
    }
  }
  o.checkSeats();
});

test('a room built or grown leaves those on a break where they are', () => {
  const o = working();
  o.os.setAgentActive(1, false);
  o.run(BREAK_DELAY_SEC + WALK);
  const { x, y } = o.ch(1);
  o.open(2);
  o.run(10);
  assert.deepEqual([o.ch(1).x, o.ch(1).y], [x, y]);
  assert.equal(o.ch(1).state, CharacterState.TYPE);
});

test('with the setting off no one goes on a break', () => {
  const o = working();
  o.os.setAgentActive(1, false);
  o.run(BREAK_DELAY_SEC + WALK);
  o.sync({ on: false });
  o.run(1);
  assert.equal(o.ch(1).errands, undefined);
});
