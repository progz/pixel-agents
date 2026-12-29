/** The user just turned conversation rooms on here: the camera shows the whole
 *  office once, when the rooms are there. Never again for a room that comes or grows. */

import type { ConversationRooms } from '../../../core/src/messages.js';

let due = false;

export function expectFirstView(enabled: boolean): void {
  due = enabled;
}

/** Whether to show it now: true once, with the first rooms after the switch. */
export function takeFirstView(facts: ConversationRooms): boolean {
  if (!due || !facts.active || facts.meeting === undefined) return false;
  due = false;
  return true;
}
