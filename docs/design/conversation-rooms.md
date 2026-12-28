# Conversation rooms

Read this before touching `core/src/rooms/`, `server/src/rooms/`, `webview-ui/src/office/engine/roomsController.ts`, `breakRoom.ts` or `webview-ui/src/rooms/`. Glossary: **Conversation room**, **Meeting room**, **Break room**.

With Settings → General → **A Room per Conversation** on (standalone only, per adapter setting `conversationRooms`, off by default), every open conversation has a generated room beside the office the user drew; the drawn office is where agents rest. Off, nothing below runs and seating is the usual one.

## The plan (core, pure)

`planRooms(catalog, layout, state, conversations)` → the layout that should be, its `state`, `changed`, `origin` (where the Buildout starts), who is `unplaced`, who `canGrow`, and whether the rooms are `linked` to the office on foot. Run on its own result it changes nothing. `removeRooms` undoes it (the setting turned off).

- **The drawing** (`roomDrawing.ts`): a room is 14 wide. The main agent's desk stands apart at the top, tinted, on a rug, the same in every room; below it, tables of four, two side PCs facing each way. A post is a chair and the PC it faces, and `pairWorkstations` gives each chair its own. Post 0 is the main agent's, then the tables' seats, table after table. A door on the right makes the mirror image. The painting and the plants change with the room's number, in the same places. No seat without a PC: it would be counted as a post.
- **Sizes** (`ROOM_POSTS_STEPS`): 5 posts at first, then 9, 13 and 15, a whole table at a time, as many tables as its members need in one change, never fewer than it had. The second table takes the big plant's place in the 11 rows a room opens with; the third makes it 16 high. What stood stays put, but for the plant in the bottom corner.
- **The meeting room** is fixed, 17 × 11: 12 posts (`MEETING_POSTS`) round one `MEETING_TABLE`, there even when empty, its door in the top wall.
- **`ROOM_DESIGN`** numbers the drawing and is kept in the state: raise it whenever the drawing changes. While rooms of another one stand in the layout (`hasOtherDesign`), they can't be told from edited ones, so the server touches nothing, builds nothing and sends the notice `otherDesign`; once the user has erased them it starts over.
- **A room is derived from its spec** (`roomShape.ts`: place, door, posts) and the drawing, so `inspectRoom` can tell one we built, at any size (a stale save put it back smaller: rebuilt), from one edited by hand.
- **Edited by hand** (a tile, a piece, a colour, its Area): the room becomes the user's: never grown, never removed. The meeting room keeps its changes and goes on being used. A room erased whole is built again while its conversation is open.
- **Site** (`site.ts`): rooms and corridors stand only on free void, right of and below the drawing; space for 15 posts is kept for each where possible, then a room of at most 9 goes wherever one still fits (`tightSlots`), and freed places are used again before the grid grows. Beside the bundled office: 9 rooms of 15 posts, 13 of 9. The grid grows right and down only, to 64×64, and shrinks only when the setting goes off. A room with no way to grow sends its next agents to the meeting room.
- **Uids** say what is generated: `room-<id>-chair-N` and `-pc-N` (post N), `-desk`, `-table-N`, `-shelf`, `-plant`…, `room-meeting-…`.

## The server (`server/src/rooms/conversationRooms.ts`)

`ConversationRooms`, composed by `cli.ts` only. It needs neither the Pixel Office MCP nor its consent.

- **A conversation is a main agent**, whatever session it runs, so /clear and /resume keep the room. Closed, it keeps it `ROOM_RETIRE_DELAY_MS` (30 s) more. The record keeps each room's session id: after a restart a restored agent finds its room, and a room no one comes back to is retired.
- **Members** = the main agent, its Teammates, and the Sub-agents of them all (running Agent calls + background spawns, a promoted one counted once).
- **Timing**: a new main agent's room is written at once, in `agentAdded`, ahead of its `agentCreated`; everything else is batched (`ROOM_BATCH_MS`, at most `ROOM_BATCH_MAX_MS`), so agents launched together make one write and one Buildout.
- **Never over a person's work**: nothing is written while an office has unsaved layout changes (`layoutEditing`); a conversation opened meanwhile starts in the meeting room. Every `saveLayout` and outside change of the file is reconciled again.
- **Files**: `~/.pixel-agents/conversation-rooms.json` (the plan's state, session ids, owner) and `layout.before-rooms.json` (the layout before the first room; a copy, never read back).
- **One owner**: the record names the server that runs the rooms and is touched every `ROOM_OWNER_BEAT_MS`; another server sharing the layout leaves them alone, and takes over once the owner is gone or silent.
- **The facts** ride on `layoutLoaded.conversationRooms`: `active`, the meeting room's Area, each main agent's `area`, name, `canGrow`, and a `notice` (`full`: no space for another room; `closed`: the drawn office has no way out to them; `otherDesign`: above). An office seats its agents itself, and nothing else on the wire says whose room is whose. A `layoutLoaded` without them says nothing new; one with the layout already shown carries only news of the rooms. `title` may quote the user, so view-only offices get names without it (`forViewOnly`). The Buildout's `agentId` is 0: no one leaves its desk to build.

## The office

**Seats** (`RoomsController`, asked by OfficeState only while `active`): a free post of the conversation's own room, the desk set apart (post 0) for its main agent alone, even while it is away or not there yet, the tables' seats in order for the others, so a table fills before the next; else none yet, standing in the room, while it is being built or is about to grow enough for everyone waiting (`postsFor` its members, as the server counts); else the meeting room, beside its own people or far from others'; else none, standing in the room until a post is freed in either. Never another conversation's room, nor the drawn office's PCs. A main agent sits in the meeting room only when it has no room, and moves out once it has one; anyone else settled there stays. By hand the user may put a main agent at a table, but no one else at a main agent's desk (`mayBePut`). A desk of a Buildout under way counts once it shows.

- A layout change moves no one: whoever sits stays, whoever walks walks on.
- Looking for a seat happens when one is freed, a desk appears or the facts change, never every frame.
- `RoomsController.labels()` names each room, the meeting room included (Nickname or title, else its Area), with its Area's colour and its top wall; cached until the layout or the facts change. `roomLabels.ts` draws them as pieces of the scene: a plate framed in the Area's colour, then outlined, cut with "…" to the room's width, on the strip just above what hangs on the wall (clock, whiteboard). It lies on the floor, so whoever walks the corridor passes in front of it, and is drawn again on a wall that would cover it (a room right above). `noteGrowth` lets the canvas make up for the centred map growing. The camera moves by itself once only: "View all" as the rooms appear after the user turned the setting on in this office (`rooms/firstView.ts`).
- `RoomsNotice` shows the `notice` in one line, until closed.

**The break room** (`breakRoom.ts`, local to each office): `BREAK_DELAY_SEC` (30 s) after its last work a main agent or a Teammate goes to the closest free seat without a PC of the drawn office, else walks about there. It stays at its desk while it waits on the user or someone it launched is still in the office at work. Its desk stays its own (`seatId` never changes); it walks back `BREAK_RETURN_SPEED` times as fast. It is an errand on the character's stack, so a Visit or a Message show wins. With rooms on no one wanders otherwise.

## Tests

`server/__tests__/planRooms.test.ts` (the plan over the bundled office: every chair its own PC and reachable), `conversationRooms.test.ts` (life cycle, editors, two servers); `webview-ui/test/conversationRooms.test.ts` (seating), `breakRoom.test.ts`, both over `helpers/roomsOffice.ts`.
