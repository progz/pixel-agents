/**
 * The break room (CONTEXT.md): with a room per conversation, the office as the
 * user drew it is where agents with nothing to do go.
 *
 * A main agent or a Teammate leaves its desk BREAK_DELAY_SEC after its last work,
 * unless it waits on the user (a permission, an answer) or someone it launched is
 * still at work. It sits on a seat without a PC (a sofa, a bench) while one is
 * free, else walks about there. Its desk stays its own, and it hurries back to it
 * as soon as any of that changes. Until it leaves it rests in its chair: here no
 * one wanders from room to room. Sub-agents never go.
 *
 * Each office plays this on its own; nothing is sent.
 */

import { BREAK_DELAY_SEC, WANDER_PAUSE_MAX_SEC, WANDER_PAUSE_MIN_SEC } from '../../constants.js';
import type { Character, CharacterVisit, Errand, Seat } from '../types.js';
import { CharacterState, Direction } from '../types.js';
import type { VisitProgress } from './characters.js';

type Tile = { col: number; row: number };

export interface BreakWorld {
  readonly characters: ReadonlyMap<number, Character>;
  /** Whether each conversation has a room of its own. */
  active(): boolean;
  seats(): ReadonlyMap<string, Seat>;
  /** The free seats without a PC of the office as drawn. */
  sofas(): string[];
  /** Its free tiles to walk about on. */
  floor(): Tile[];
  canWalk(from: Tile, seat: Seat): boolean;
  /** One frame of `visit`, the seat it leads to open to this character. */
  walk(ch: Character, visit: CharacterVisit, dt: number, seatId: string | null): VisitProgress;
  sendToSeat(id: number): void;
}

const pause = (): number =>
  WANDER_PAUSE_MIN_SEC + Math.random() * (WANDER_PAUSE_MAX_SEC - WANDER_PAUSE_MIN_SEC);

class Break implements Errand {
  readonly visit: CharacterVisit = { stops: [], then: 'seat', arrived: false, lingerLeft: 0 };
  /** The sofa it sits on or walks to. */
  sofa: string | null = null;

  private readonly room: BreakRoom;

  constructor(room: BreakRoom) {
    this.room = room;
  }

  step(ch: Character, dt: number): 'wander' | 'seat' | null {
    return this.room.step(ch, this, dt);
  }
}

export class BreakRoom {
  /** Seconds each agent has had nothing to do. */
  private readonly idle = new Map<number, number>();

  private readonly world: BreakWorld;

  constructor(world: BreakWorld) {
    this.world = world;
  }

  /** Whether an agent has nothing to do and no one to wait for. */
  private isFree(ch: Character): boolean {
    if (ch.isActive || ch.waitingAwaitingInput || ch.bubbleType === 'permission') return false;
    for (const other of this.world.characters.values()) {
      if (other.matrixEffect === 'despawn' || !(other.isSubagent || other.isActive)) continue;
      if (this.worksFor(other, ch.id)) return false;
    }
    return true;
  }

  private worksFor(ch: Character, id: number): boolean {
    const seen = new Set<number>();
    let up = ch.parentAgentId ?? ch.leadAgentId;
    while (up !== undefined && !seen.has(up)) {
      if (up === id) return true;
      seen.add(up);
      const next = this.world.characters.get(up);
      up = next?.parentAgentId ?? next?.leadAgentId;
    }
    return false;
  }

  /**
   * One frame of a main agent or a Teammate: count how long it has been free, and
   * send it off once that is long enough. Call before its errands are stepped.
   */
  update(ch: Character, dt: number): void {
    if (ch.state === CharacterState.TYPE) ch.hurries = false;
    if (!this.world.active() || !this.isFree(ch)) {
      this.idle.delete(ch.id);
      return;
    }
    const idle = (this.idle.get(ch.id) ?? 0) + dt;
    this.idle.set(ch.id, idle);
    if (idle < BREAK_DELAY_SEC || ch.errands?.length || ch.moveProgress > 0) return;
    const errand = new Break(this);
    if (!this.aim(ch, errand)) {
      this.idle.set(ch.id, 0); // no way there: try again later
      return;
    }
    ch.hurries = false;
    ch.errands = [errand];
  }

  /**
   * One frame of an agent at rest with no errand: it stays in its chair, and
   * comes back to it when it stands elsewhere. False when the usual FSM moves it.
   */
  restAtDesk(ch: Character, dt: number): boolean {
    if (!this.world.active() || ch.isActive || ch.state === CharacterState.WALK) return false;
    const seat = ch.seatId ? this.world.seats().get(ch.seatId) : undefined;
    if (!seat) return false;
    const there = ch.tileCol === seat.seatCol && ch.tileRow === seat.seatRow;
    if (there && ch.state === CharacterState.TYPE) return true;
    ch.wanderTimer -= dt;
    if (there || ch.wanderTimer <= 0) {
      ch.wanderTimer = pause();
      this.world.sendToSeat(ch.id);
    }
    return true;
  }

  forget(id: number): void {
    this.idle.delete(id);
  }

  /** @internal One frame of a break under way. */
  step(ch: Character, errand: Break, dt: number): 'wander' | 'seat' | null {
    if (!this.world.active()) return 'wander';
    if (!this.isFree(ch)) {
      ch.hurries = true;
      return 'seat';
    }
    const { visit } = errand;
    const sofa = errand.sofa ? this.world.seats().get(errand.sofa) : undefined;
    const stop = visit.stops[0];
    const moved =
      errand.sofa !== null &&
      (!sofa || sofa.assigned || sofa.seatCol !== stop?.col || sofa.seatRow !== stop?.row);
    if (moved || !stop) return this.aim(ch, errand) ? null : 'seat';
    if (visit.arrived && sofa) {
      ch.state = CharacterState.TYPE;
      ch.dir = sofa.facingDir;
      ch.frame = 0;
      return null;
    }
    const progress = this.world.walk(ch, visit, dt, errand.sofa);
    if (progress === 'visiting') return null;
    return this.aim(ch, errand) ? null : 'seat';
  }

  /** Lead a break to the closest free sofa it can walk to, else to somewhere on the floor. */
  private aim(ch: Character, errand: Break): boolean {
    const { world } = this;
    const from = { col: ch.tileCol, row: ch.tileRow };
    const taken = new Set<string>();
    for (const other of world.characters.values()) {
      for (const e of other.errands ?? []) {
        if (e instanceof Break && e !== errand && e.sofa) taken.add(e.sofa);
      }
    }
    const seats = world.seats();
    const far = (uid: string) => {
      const seat = seats.get(uid)!;
      return Math.abs(seat.seatCol - from.col) + Math.abs(seat.seatRow - from.row);
    };
    const sofa = world
      .sofas()
      .filter((uid) => !taken.has(uid))
      .sort((a, b) => far(a) - far(b))
      .find((uid) => far(uid) === 0 || world.canWalk(from, seats.get(uid)!));
    errand.sofa = sofa ?? null;
    errand.visit.arrived = false;
    if (sofa) {
      const { seatCol: col, seatRow: row, facingDir: dir } = seats.get(sofa)!;
      errand.visit.stops = [{ col, row, dir }];
      return true;
    }
    const floor = world.floor();
    if (floor.length === 0) return false;
    const tile = floor[Math.floor(Math.random() * floor.length)];
    errand.visit.stops = [{ ...tile, dir: Direction.DOWN, lingerSec: pause() }];
    return true;
  }
}
