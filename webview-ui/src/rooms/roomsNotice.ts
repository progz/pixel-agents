/** Why the last conversation got no room of its own (`conversationRooms.notice`),
 *  until the user closes it or it no longer holds. Shown by RoomsNotice.tsx. */

import type { ConversationRooms, ConversationRoomsNotice } from '../../../core/src/messages.js';

let current: ConversationRoomsNotice | null = null;
let dismissed: ConversationRoomsNotice | null = null;
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) listener();
}

/** Take the server's word: the same notice again stays closed once closed. */
export function takeRoomsNotice(facts: ConversationRooms): void {
  const next = facts.notice ?? null;
  if (next === current) return;
  current = next;
  if (next === null) dismissed = null;
  tell();
}

export function dismissRoomsNotice(): void {
  dismissed = current;
  tell();
}

export function roomsNotice(): ConversationRoomsNotice | null {
  return current === dismissed ? null : current;
}

export function subscribeRoomsNotice(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
