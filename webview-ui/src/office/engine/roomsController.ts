/**
 * Conversation rooms (CONTEXT.md), this office's half: who sits where while the
 * setting is on. The server builds the rooms and says whose each one is
 * (`layoutLoaded.conversationRooms`); a room is found by its Area.
 *
 * A conversation is a main agent, its Teammates and the Sub-agents of them all.
 * Its members' seats, in order (`seatFor`):
 *   1. a free post of its room;
 *   2. none yet, standing in the room, while the room is being built or can
 *      still grow enough for everyone who waits;
 *   3. a post of the meeting room (its members side by side);
 *   4. none, standing in the room until a post is freed in either.
 * Never another conversation's room, nor the break room (the office as drawn).
 *
 * Off (`active` false), nothing here is asked and the usual seating holds.
 */

import type { ConversationRoom, ConversationRooms } from '../../../../core/src/messages.js';
import { ROOM_POSTS_MAX, ROOM_UID_PREFIX } from '../../../../core/src/rooms/constants.js';
import type { Character, OfficeLayout, Seat } from '../types.js';
import { chooseSeatNear } from './seatPlacement.js';

type Tile = { col: number; row: number };

/** What the rooms need of the office (OfficeState supplies it). */
export interface RoomsWorld {
  readonly characters: ReadonlyMap<number, Character>;
  layout(): OfficeLayout;
  seats(): ReadonlyMap<string, Seat>;
  /** The Area a seat stands in, or null. */
  seatZone(uid: string): string | null;
  /** Whether a seat has a PC, and whether the user has that PC's terminal open. */
  pcOf(uid: string): { hasPc: boolean; panelInUse: boolean };
  /** Whether a piece shows yet (a Buildout under way draws them one by one). */
  isShown(uid: string): boolean;
  canWalk(from: Tile, seat: Seat): boolean;
  /** Free a character's seat. */
  release(ch: Character): void;
}

/** A name over a room: its Area's box, in tiles. */
export interface RoomLabel {
  text: string;
  col: number;
  row: number;
  cols: number;
}

const OFF: ConversationRooms = { active: false, rooms: [] };

const isGone = (ch: Character): boolean => ch.matrixEffect === 'despawn';
const isMain = (ch: Character): boolean => !ch.isSubagent && ch.leadAgentId === undefined;

export class RoomsController {
  private readonly world: RoomsWorld;
  private facts: ConversationRooms = OFF;
  /** The rooms were just switched off: the next layout has no rooms. */
  private closing = false;
  private growth: { cols: number; rows: number } | null = null;
  private labelCache: {
    layout: OfficeLayout;
    facts: ConversationRooms;
    labels: RoomLabel[];
  } | null = null;

  constructor(world: RoomsWorld) {
    this.world = world;
  }

  get active(): boolean {
    return this.facts.active;
  }

  /** Whether the layout about to be applied may take the floor from under someone. */
  get mayRemoveFloor(): boolean {
    return this.facts.active || this.closing;
  }

  layoutApplied(): void {
    this.closing = false;
  }

  /**
   * Take what the server says. Members whose own room just came, went or
   * changed give up a seat that is no longer theirs to hold (the caller seats
   * them again); anyone else keeps theirs, wherever the user put them.
   */
  set(facts: ConversationRooms): void {
    const before = this.facts;
    this.facts = facts;
    if (!facts.active) {
      this.closing = before.active;
      return;
    }
    for (const ch of this.world.characters.values()) {
      if (!ch.seatId || isGone(ch)) continue;
      const main = this.mainOf(ch);
      const area = (f: ConversationRooms) => f.rooms.find((r) => r.agentId === main)?.area;
      if (before.active && area(before) === area(facts)) continue;
      if (!this.mayHold(ch, ch.seatId)) this.world.release(ch);
    }
  }

  /** The main agent of a character's conversation. */
  mainOf(ch: Character): number {
    return this.mainFrom(ch.parentAgentId ?? ch.leadAgentId ?? ch.id);
  }

  /** The main agent `id` works for (itself, when it is one). */
  private mainFrom(id: number): number {
    const seen = new Set<number>();
    for (;;) {
      const ch = this.world.characters.get(id);
      const up = ch?.parentAgentId ?? ch?.leadAgentId;
      if (up === undefined || seen.has(id)) return id;
      seen.add(id);
      id = up;
    }
  }

  private roomOf(main: number): ConversationRoom | undefined {
    return this.facts.rooms.find((r) => r.agentId === main);
  }

  /** Whether a member may sit there: in its room, or in the meeting room
   *  (a main agent only when it has no room). */
  mayHold(ch: Character, seatId: string): boolean {
    return this.maySit(this.mainOf(ch), isMain(ch), seatId);
  }

  private maySit(main: number, asMain: boolean, seatId: string): boolean {
    const zone = this.world.seatZone(seatId);
    if (zone === null) return false;
    const area = this.roomOf(main)?.area;
    if (zone === area) return true;
    return zone === this.facts.meeting && !(asMain && area !== undefined);
  }

  /**
   * The seat for a member of a conversation: `ch`, or an agent about to arrive
   * (`leadId` set for a Teammate). `from`: where it walks from (none: it
   * appears in its chair). `wanted`: the seat it had, kept when it may be.
   */
  seatFor(who: Character | { id: number; leadId?: number }, from?: Tile, wanted?: string) {
    const known = 'state' in who ? who : undefined;
    const main = known
      ? this.mainOf(known)
      : this.mainFrom((who as { leadId?: number }).leadId ?? who.id);
    const asMain = known ? isMain(known) : main === who.id;
    const { world } = this;

    if (wanted && this.maySit(main, asMain, wanted)) {
      const seat = world.seats().get(wanted);
      if (seat && !seat.assigned && world.isShown(wanted)) return wanted;
    }

    const room = this.roomOf(main);
    if (!room) return null; // the server is about to say
    if (room.area !== undefined) {
      const inRoom = this.seatsIn(room.area);
      const free = inRoom.filter((uid) => !world.seats().get(uid)!.assigned);
      const shown = free.filter((uid) => world.isShown(uid));
      const pick = this.choose(shown, this.anchorIn(main, room.area, inRoom), from);
      if (pick) return pick;
      const coming =
        free.length - shown.length + (room.canGrow ? ROOM_POSTS_MAX - inRoom.length : 0);
      if (coming > this.waitingAhead(main, who.id)) return null;
      if (asMain) {
        const taken = this.takeFromOwnSubagent(main, room.area);
        if (taken) return taken;
      }
    }
    return this.meetingSeat(main, from);
  }

  /** The last Sub-agent of a main agent's own to sit in its room gives it up. */
  private takeFromOwnSubagent(main: number, area: string): string | null {
    const subs = this.members(main).filter(
      (ch) => ch.isSubagent && ch.seatId && this.world.seatZone(ch.seatId) === area,
    );
    const sub = subs[subs.length - 1];
    if (!sub) return null;
    const { seatId } = sub;
    this.world.release(sub);
    return seatId;
  }

  private meetingSeat(main: number, from?: Tile): string | null {
    const { meeting } = this.facts;
    if (meeting === undefined) return null;
    const seats = this.world.seats();
    const all = this.seatsIn(meeting);
    const free = all.filter((uid) => !seats.get(uid)!.assigned && this.world.isShown(uid));
    if (free.length === 0) return null;
    // By its own people, else as far as can be from everyone else's.
    const own = this.members(main).find((ch) => ch.seatId && all.includes(ch.seatId))?.seatId;
    let anchor = own ? seats.get(own)! : seats.get(free[0])!;
    if (!own) {
      const taken = all.filter((uid) => seats.get(uid)!.assigned).map((uid) => seats.get(uid)!);
      let best = -1;
      for (const uid of free) {
        const seat = seats.get(uid)!;
        const room = Math.min(
          Infinity,
          ...taken.map(
            (t) => Math.abs(t.seatCol - seat.seatCol) + Math.abs(t.seatRow - seat.seatRow),
          ),
        );
        if (room > best) [best, anchor] = [room, seat];
      }
    }
    return this.choose(free, { col: anchor.seatCol, row: anchor.seatRow }, from);
  }

  private seatsIn(area: string): string[] {
    return [...this.world.seats().keys()].filter((uid) => this.world.seatZone(uid) === area);
  }

  private choose(uids: string[], anchor: Tile, from?: Tile): string | null {
    const seats = this.world.seats();
    const candidates = uids.map((uid) => {
      const { seatCol: col, seatRow: row } = seats.get(uid)!;
      return { uid, col, row, ...this.world.pcOf(uid), area: null };
    });
    return chooseSeatNear(candidates, { ...anchor, area: null }, (uid) => {
      if (!from) return true;
      const seat = seats.get(uid)!;
      const there = seat.seatCol === from.col && seat.seatRow === from.row;
      return there || this.world.canWalk(from, seat);
    });
  }

  /** What a room fills up from: its main agent's desk, else its first post. */
  private anchorIn(main: number, area: string, inRoom: string[]): Tile {
    const own = this.world.characters.get(main)?.seatId;
    const seats = this.world.seats();
    const seat = seats.get(own && this.world.seatZone(own) === area ? own : (inRoom[0] ?? ''));
    return seat ? { col: seat.seatCol, row: seat.seatRow } : { col: 0, row: 0 };
  }

  /** The characters of a conversation, in the order they came. */
  private members(main: number): Character[] {
    return [...this.world.characters.values()].filter(
      (ch) => !isGone(ch) && this.mainOf(ch) === main,
    );
  }

  /** Members with no seat who came before `id`. */
  private waitingAhead(main: number, id: number): number {
    let ahead = 0;
    for (const ch of this.members(main)) {
      if (ch.id === id) break;
      if (!ch.seatId) ahead++;
    }
    return ahead;
  }

  /** Everyone without a seat, in the order they may take one: main agents, then
   *  the others as they came. */
  waiting(): Character[] {
    const all = [...this.world.characters.values()].filter((ch) => !ch.seatId && !isGone(ch));
    return [...all.filter(isMain), ...all.filter((ch) => !isMain(ch))];
  }

  /** Where a member without a seat stands about: near its parent's or its main
   *  agent's desk in their room, and the Area it stays in. Null when there is no
   *  room to stand in. */
  home(who: Character | { id: number; leadId?: number }): (Tile & { area: string }) | null {
    const known = 'state' in who ? who : undefined;
    const up = known
      ? (known.parentAgentId ?? known.leadAgentId)
      : (who as { leadId?: number }).leadId;
    const main = this.mainFrom(up ?? who.id);
    const area = this.roomOf(main)?.area ?? this.facts.meeting;
    if (area === undefined) return null;
    for (const id of [up, main]) {
      const seatId = id === undefined ? undefined : this.world.characters.get(id)?.seatId;
      const seat = seatId ? this.world.seats().get(seatId) : undefined;
      if (seat && this.world.seatZone(seatId!) === area) {
        return { col: seat.seatCol, row: seat.seatRow, area };
      }
    }
    const box = this.boxOf(area);
    return box && { col: box.col, row: box.row + 2, area };
  }

  /** The box round an Area's tiles. */
  private boxOf(area: string): { col: number; row: number; cols: number } | null {
    const { areaTiles, cols } = this.world.layout();
    let left = Infinity;
    let right = -1;
    let top = -1;
    areaTiles?.forEach((label, i) => {
      if (label !== area) return;
      if (top < 0) top = Math.floor(i / cols);
      left = Math.min(left, i % cols);
      right = Math.max(right, i % cols);
    });
    return top < 0 ? null : { col: left, row: top, cols: right - left + 1 };
  }

  /** Whether the office generated a piece (a room's desk, chair…), not the user. */
  isGenerated(uid: string): boolean {
    return uid.startsWith(ROOM_UID_PREFIX);
  }

  /** The tiles of the office as the user drew it, the break room: round their
   *  own furniture (the corridor to the rooms is not), outside every room. */
  drawnFloor(walkable: readonly Tile[]): Tile[] {
    const { areaTiles, cols, furniture } = this.world.layout();
    const own = furniture.filter((f) => !this.isGenerated(f.uid));
    const rooms = new Set([this.facts.meeting, ...this.facts.rooms.map((r) => r.area)]);
    const span = (at: (f: { col: number; row: number }) => number) =>
      own.length > 0 ? [Math.min(...own.map(at)), Math.max(...own.map(at))] : [-Infinity, Infinity];
    const [left, right] = span((f) => f.col);
    const [top, bottom] = span((f) => f.row);
    return walkable.filter(({ col, row }) => {
      const area = areaTiles?.[row * cols + col];
      if (area && rooms.has(area)) return false;
      return col >= left && col <= right && row >= top && row <= bottom;
    });
  }

  // ── What is drawn ──────────────────────────────────────────

  /** The names over the rooms. */
  labels(): RoomLabel[] {
    if (!this.facts.active) return [];
    const layout = this.world.layout();
    const { facts } = this;
    if (this.labelCache?.layout !== layout || this.labelCache.facts !== facts) {
      const named = facts.rooms.flatMap((r) =>
        r.area === undefined ? [] : [{ area: r.area, text: r.title ?? r.name }],
      );
      if (facts.meeting !== undefined) named.push({ area: facts.meeting, text: facts.meeting });
      const labels = named.flatMap(({ area, text }) => {
        const box = this.boxOf(area);
        return box ? [{ text, ...box }] : [];
      });
      this.labelCache = { layout, facts, labels };
    }
    return this.labelCache.labels;
  }

  /** The grid grew right and down by this much: the camera makes up for it. */
  noteGrowth(before: OfficeLayout, after: OfficeLayout): void {
    const cols = after.cols - before.cols + (this.growth?.cols ?? 0);
    const rows = after.rows - before.rows + (this.growth?.rows ?? 0);
    this.growth = cols || rows ? { cols, rows } : null;
  }

  takeGrowth(): { cols: number; rows: number } | null {
    const { growth } = this;
    this.growth = null;
    return growth;
  }
}
