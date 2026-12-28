/**
 * A Sub-agent with a seat, for one frame: it walks to its chair, sits and
 * works there, and rests in it between its turns. It never wanders. (One the
 * office has no seat for stands by its parent: characters.ts updateHelper.)
 */

import { TYPE_FRAME_DURATION_SEC } from '../../constants.js';
import type { Character, Seat } from '../types.js';
import { CharacterState } from '../types.js';
import { walkAlong } from './characters.js';

/** False when there is no way to its chair (`pathToSeat` came back empty). */
export function updateSeatedHelper(
  ch: Character,
  dt: number,
  seat: Seat,
  pathToSeat: () => Character['path'],
): boolean {
  ch.helperIdleSec = ch.isActive ? 0 : ch.helperIdleSec + dt;

  if (ch.state === CharacterState.WALK && walkAlong(ch, dt) && ch.path.length > 0) return true;

  if (ch.tileCol !== seat.seatCol || ch.tileRow !== seat.seatRow) {
    ch.path = pathToSeat();
    ch.moveProgress = 0;
    if (ch.path.length === 0) return false;
    ch.state = CharacterState.WALK;
    return true;
  }

  ch.dir = seat.facingDir;
  if (ch.state !== CharacterState.TYPE) {
    ch.state = CharacterState.TYPE;
    ch.frame = 0;
    ch.frameTimer = 0;
    return true;
  }
  ch.frameTimer += dt;
  if (ch.frameTimer >= TYPE_FRAME_DURATION_SEC) {
    ch.frameTimer -= TYPE_FRAME_DURATION_SEC;
    ch.frame = (ch.frame + 1) % 2;
  }
  return true;
}
