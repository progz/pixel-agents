/**
 * Conversation rooms (CONTEXT.md), this office's half: who sits where while the
 * setting is on. The server builds the rooms and says whose each one is
 * (`layoutLoaded.conversationRooms`); a room is found by its Area.
 *
 * A conversation is a main agent, its Teammates and the Sub-agents of them all.
 * Its members' seats, in order (`seatFor`):
 *   1. a free post of its room: the main agent's is the desk set apart, kept for
 *      it even while it is away; the others fill the tables in order;
 *   2. none yet, standing in the room, while the room is being built or can
 *      still grow enough for everyone who waits;
 *   3. a post of the meeting room (its members side by side);
 *   4. none, standing in the room until a post is freed in either.
 * Never another conversation's room, nor the break room (the office as drawn).
 *
 * Off (`active` false), nothing here is asked and the usual seating holds.
 */

import type { ConversationRoom, ConversationRooms } from '../../../../core/src/messages.js';
import { MEETING_ROOM_ID, ROOM_UID_PREFIX } from '../../../../core/src/rooms/constants.js';
import { postsFor } from '../../../../core/src/rooms/roomDrawing.js';
import { postOf, uidPrefix } from '../../../../core/src/rooms/roomShape.js';
import { AREA_LABEL_FALLBACK_COLOR } from '../../constants.js';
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

/** A name over a room: its Area's colour, and the room's top wall, in tiles. */
export interface RoomLabel {
  text: string;
  color: string;
  col: number;
  row: number;
  cols: number;
}

const OFF: ConversationRooms = { active: false, rooms: [] };

const isGone = (ch: Character): boolean => ch.matrixEffect === 'despawn';
const isMain = (ch: Character): boolean => !ch.isSubagent && ch.leadAgentId === undefined;
/** The seat of a conversation room's main agent. */
const isMainPost = (seatId: string): boolean =>
  postOf(seatId) === 0 && !seatId.startsWith(uidPrefix(MEETING_ROOM_ID));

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

  /** Whether the user may put a character there: anywhere but at the desk of a
   *  conversation's main agent, its own aside. */
  mayBePut(ch: Character, seatId: string): boolean {
    if (!isMainPost(seatId)) return true;
    const zone = this.world.seatZone(seatId);
    const owner = this.facts.rooms.find((r) => r.area !== undefined && r.area === zone);
    return owner === undefined || owner.agentId === ch.id;
  }

  /** Whether a member may sit there: in its room (at its main agent's desk only
   *  if it is the one), or in the meeting room (a main agent only when it has no
   *  room). */
  mayHold(ch: Character, seatId: string): boolean {
    return this.maySit(this.mainOf(ch), isMain(ch), seatId);
  }

  private maySit(main: number, asMain: boolean, seatId: string): boolean {
    const zone = this.world.seatZone(seatId);
    if (zone === null) return false;
    const area = this.roomOf(main)?.area;
    if (zone === area) return asMain || !isMainPost(seatId);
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
      // The main agent at its desk, the others at the tables. (No such desk in a
      // room the user changed: any post does for it.)
      const own = inRoom.filter((uid) => isMainPost(uid) === asMain);
      const theirs = own.length > 0 ? own : inRoom;
      const free = this.inOrder(theirs.filter((uid) => !world.seats().get(uid)!.assigned));
      const ahead = this.waitingAhead(main, who.id);
      const building = free.some((uid) => !world.isShown(uid));
      // While posts are being built each waits for its own, not for the first to show.
      const its = building ? free.slice(ahead, ahead + 1) : free;
      const pick = its.find((uid) => world.isShown(uid) && this.canReach(uid, from));
      if (pick) return pick;
      // The server gives a room a post for each member, and no more.
      const members = this.members(main).length + (known ? 0 : 1);
      const grows = room.canGrow ? Math.max(0, postsFor(members) - inRoom.length) : 0;
      if ((building ? free.length : 0) + grows > ahead) return null;
    }
    return this.meetingSeat(main, from);
  }

  /** Posts in the order they are given, so a table fills before the next. One
   *  whose terminal the user has open, or with no PC, comes last. */
  private inOrder(uids: string[]): string[] {
    const rank = (uid: string): number => {
      const { hasPc, panelInUse } = this.world.pcOf(uid);
      return (panelInUse ? 2e6 : 0) + (hasPc ? 0 : 1e6) + (postOf(uid) ?? 1e5);
    };
    return [...uids].sort((a, b) => rank(a) - rank(b));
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
    return chooseSeatNear(candidates, { ...anchor, area: null }, (uid) => this.canReach(uid, from));
  }

  /** Whether a seat can be walked to (`from` none: it appears there). */
  private canReach(uid: string, from?: Tile): boolean {
    if (!from) return true;
    const seat = this.world.seats().get(uid)!;
    const there = seat.seatCol === from.col && seat.seatRow === from.row;
    return there || this.world.canWalk(from, seat);
  }

  /** The characters of a conversation, in the order they came. */
  private members(main: number): Character[] {
    return [...this.world.characters.values()].filter(
      (ch) => !isGone(ch) && this.mainOf(ch) === main,
    );
  }

  /** Members with no seat who came before `id`: none for the main agent, whose
   *  desk no one else waits for. */
  private waitingAhead(main: number, id: number): number {
    if (id === main) return 0;
    let ahead = 0;
    for (const ch of this.members(main)) {
      if (ch.id === id) break;
      if (!ch.seatId && ch.id !== main) ahead++;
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

  /** A room's top wall, corners included: round the rows and columns its Area
   *  fills, not those of a door (which belong to the Area too). */
  private topWallOf(area: string): { col: number; row: number; cols: number } | null {
    const { areaTiles, cols } = this.world.layout();
    const perRow = new Map<number, number>();
    const perCol = new Map<number, number>();
    areaTiles?.forEach((label, i) => {
      if (label !== area) return;
      const row = Math.floor(i / cols);
      perRow.set(row, (perRow.get(row) ?? 0) + 1);
      perCol.set(i % cols, (perCol.get(i % cols) ?? 0) + 1);
    });
    if (perRow.size === 0) return null;
    const filled = (counts: Map<number, number>) => {
      const most = Math.max(...counts.values());
      return [...counts].flatMap(([at, n]) => (n * 2 >= most ? [at] : []));
    };
    const across = filled(perCol);
    const col = Math.min(...across) - 1;
    return { col, row: Math.min(...filled(perRow)) - 1, cols: Math.max(...across) + 2 - col };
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
        const wall = this.topWallOf(area);
        const color = layout.areas?.find((a) => a.label === area)?.color;
        return wall ? [{ text, color: color ?? AREA_LABEL_FALLBACK_COLOR, ...wall }] : [];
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
