import { useSyncExternalStore } from 'react';

import type { ConversationRoomsNotice } from '../../../core/src/messages.js';
import { Button } from '../components/ui/Button.js';
import { dismissRoomsNotice, roomsNotice, subscribeRoomsNotice } from './roomsNotice.js';

const TEXTS: Record<ConversationRoomsNotice, string> = {
  full: 'No space left for another room: new conversations work in the meeting room.',
  closed: 'The rooms cannot be reached: leave an opening in the outer wall of your office.',
  otherDesign:
    'These rooms were built by an older version, so no new ones are added. Erase them and their corridors in the Layout editor, then save: new rooms will be built.',
};

/** One quiet line at the top of the office when a conversation has no room. */
export function RoomsNotice() {
  const notice = useSyncExternalStore(subscribeRoomsNotice, roomsNotice);
  if (!notice) return null;
  return (
    <div
      role="status"
      className="absolute top-8 left-1/2 -translate-x-1/2 z-40 pixel-panel py-6 px-12 flex items-center gap-12 max-w-[60%]"
    >
      <span>{TEXTS[notice]}</span>
      <Button size="sm" onClick={dismissRoomsNotice}>
        OK
      </Button>
    </div>
  );
}
