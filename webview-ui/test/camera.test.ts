/** The camera: what a zoom does to the pan, "View all", and when it comes by itself. */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import { ZOOM_MAX, ZOOM_MIN } from '../src/constants.js';
import { viewAllPan, viewAllZoom, zoomedPan } from '../src/office/engine/camera.js';
import { mapOffset } from '../src/office/projection.js';
import { TILE_SIZE, TileType } from '../src/office/types.js';
import { expectFirstView, takeFirstView } from '../src/rooms/firstView.js';

const W = 1500;
const H = 1300;

/** The point of the office under a canvas point. */
function under(
  x: number,
  y: number,
  map: { cols: number; rows: number },
  zoom: number,
  pan: { x: number; y: number },
) {
  const { offsetX, offsetY } = mapOffset(W, H, map.cols, map.rows, zoom, pan.x, pan.y);
  return { x: (x - offsetX) / zoom, y: (y - offsetY) / zoom };
}

function near(a: { x: number; y: number }, b: { x: number; y: number }): void {
  // The offset is snapped to whole pixels.
  assert.ok(Math.abs(a.x - b.x) <= 1.5 && Math.abs(a.y - b.y) <= 1.5, `${JSON.stringify([a, b])}`);
}

test('a zoom keeps the point under the centre, or under the pointer, in place', () => {
  const map = { cols: 58, rows: 41 };
  const pan = { x: 592, y: 304 }; // what three rooms leave behind at 2x
  for (const [from, to] of [
    [2, 1],
    [1, 2],
    [3, 7],
  ]) {
    for (const at of [
      { x: 0, y: 0 },
      { x: -500, y: 420 },
    ]) {
      const x = W / 2 + at.x;
      const y = H / 2 + at.y;
      near(under(x, y, map, from, pan), under(x, y, map, to, zoomedPan(pan, from, to, at)));
    }
  }
});

test('zooming out and back in returns to the same view', () => {
  const pan = { x: 592, y: -304 };
  const at = { x: 40, y: -90 };
  const back = zoomedPan(zoomedPan(pan, 4, 1, at), 1, 4, at);
  assert.ok(Math.abs(back.x - pan.x) < 1e-6 && Math.abs(back.y - pan.y) < 1e-6);
});

/** A grid with floor from (left, top) for `w` × `h` tiles. */
function office(cols: number, rows: number, left: number, top: number, w: number, h: number) {
  const tiles = Array.from({ length: cols * rows }, (_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const built = col >= left && col < left + w && row >= top && row < top + h;
    return built ? TileType.FLOOR_1 : TileType.VOID;
  });
  return { cols, rows, tiles };
}

/** The built box on the canvas, with the row above it. */
function onCanvas(map: ReturnType<typeof office>, zoom: number, box: number[]) {
  const pan = viewAllPan(map, zoom);
  const { offsetX, offsetY } = mapOffset(W, H, map.cols, map.rows, zoom, pan.x, pan.y);
  const s = TILE_SIZE * zoom;
  const [left, top, w, h] = box;
  return {
    left: offsetX + left * s,
    right: offsetX + (left + w) * s,
    top: offsetY + (top - 1) * s,
    bottom: offsetY + (top + h) * s,
  };
}

test('"View all" takes the largest zoom that shows the whole office, centred', () => {
  const box = [5, 10, 20, 12];
  const map = office(40, 30, 5, 10, 20, 12);
  const zoom = viewAllZoom(map, W, H);
  assert.equal(zoom, 4); // 1500 / 320 = 4.7, 1300 / 208 = 6.3
  const at = onCanvas(map, zoom, box);
  assert.ok(at.left >= 0 && at.top >= 0 && at.right <= W && at.bottom <= H);
  assert.ok(Math.abs(at.left - (W - at.right)) <= 2);
  assert.ok(Math.abs(at.top - (H - at.bottom)) <= 2);
  const closer = onCanvas(map, zoom + 1, box);
  assert.ok(closer.left < 0 || closer.top < 0);
});

test('"View all" stays within the zoom levels, and still centres', () => {
  const map = office(64, 64, 0, 1, 64, 63);
  assert.equal(viewAllZoom(map, 300, 300), ZOOM_MIN);
  assert.deepEqual(viewAllPan(map, ZOOM_MIN), { x: 0, y: 0 });
  assert.equal(viewAllZoom(office(10, 10, 4, 4, 1, 1), W, H), ZOOM_MAX);
  // Nothing built: the grid.
  assert.deepEqual(viewAllPan(office(10, 10, 0, 0, 0, 0), 2), { x: 0, y: 0 });
});

test('turning the rooms on shows the whole office once', () => {
  const rooms = { active: true, meeting: 'Meeting room', rooms: [] };
  assert.equal(takeFirstView(rooms), false); // they were on already
  expectFirstView(true);
  assert.equal(takeFirstView({ active: false, rooms: [] }), false); // not built yet
  assert.equal(takeFirstView(rooms), true);
  assert.equal(takeFirstView(rooms), false); // a room came or grew
  expectFirstView(true);
  expectFirstView(false);
  assert.equal(takeFirstView(rooms), false);
});
