import assert from 'node:assert/strict';
import { NearbyLocations } from '../Web/NearbyLocations.ts';

// Exercise the real index against the original all-points lookup. No map token or network needed.
function projection(scale, rotation = 0) {
  const c = Math.cos(rotation), s = Math.sin(rotation);
  return {
    calls: 0,
    project([lon, lat]) {
      this.calls++;
      return { x: (c * lon - s * lat) * scale, y: (-s * lon - c * lat) * scale };
    },
    unproject([x, y]) {
      return { lng: (c * x - s * y) / scale, lat: (-s * x - c * y) / scale };
    },
  };
}

function baseline(map, point, locations) {
  const center = map.unproject([point.x, point.y]).lng;
  return locations.map(({ id, longitude, latitude }) => {
    const copy = longitude + Math.round((center - longitude) / 360) * 360;
    const p = map.project([copy, latitude]);
    return { id, distance: Math.hypot(p.x - point.x, p.y - point.y) };
  }).filter(p => p.distance <= 38).sort((a, b) => a.distance - b.distance).slice(0, 80).map(p => p.id);
}

const locations = Array.from({ length: 5000 }, (_, i) => ({
  id: String(i), longitude: ((i * 139) % 3600) / 10 - 180, latitude: ((i * 31) % 1600) / 10 - 80,
}));
const index = new NearbyLocations(locations);
const map = projection(1000);
assert.deepEqual(index.at(map, { x: 125, y: 125 }), []);
assert.equal(map.calls, 0, 'An empty tap should not project any distant locations');
for (const zoom of [1.5, 9, 380]) {
  for (const rotation of [0, 0.73]) {
    const view = projection(zoom, rotation);
    for (const lon of [-540.1, -180, -179.9, 0, 106, 179.9, 180, 540.1]) {
      for (const lat of [-79, 0, 36, 79]) {
        const tap = view.project([lon, lat]);
        assert.deepEqual(index.at(view, tap), baseline(view, tap, locations));
      }
    }
  }
}
const dense = Array.from({ length: 150 }, (_, i) => ({ id: String(i), longitude: i % 2 ? 180 : -180, latitude: 0 }));
assert.deepEqual(new NearbyLocations(dense).at(map, map.project([180, 0])), dense.slice(0, 80).map(p => p.id));
const edge = [38, -38, 38.001].map(x => ({ id: String(x), longitude: x / 1000, latitude: 0 }));
assert.deepEqual(new NearbyLocations(edge).at(map, { x: 0, y: 0 }), ['38', '-38']);
console.log('Nearby checks passed: 5,000 points, 0 projections on empty tap, dateline, rotation, radius and stable top 80.');
