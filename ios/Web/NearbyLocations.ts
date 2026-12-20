type Location = { id: string; longitude: number; latitude: number };
type Point = { x: number; y: number };
type MapProjection = {
  project(coordinate: [number, number]): Point;
  unproject(point: [number, number]): { lng: number; lat: number };
};

const radius = 38;
const wrap = (longitude: number) => longitude - 360 * Math.floor((longitude + 180) / 360);

// Index the original points, independent of the clusters drawn at the current zoom.
export class NearbyLocations {
  private readonly entries: { location: Location; order: number; lng: number }[];

  constructor(locations: Location[]) {
    this.entries = locations.map((location, order) => ({ location, order, lng: wrap(location.longitude) }))
      .sort((a, b) => a.lng - b.lng);
  }

  private lowerBound(lng: number) {
    let lo = 0, hi = this.entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.entries[mid].lng < lng) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  at(map: MapProjection, { x, y }: Point): string[] {
    if (!this.entries.length) return [];
    const center = map.unproject([x, y]).lng;
    // At zero pitch the four corners enclose the hit circle even after rotation.
    // Unwrap them relative to the tap, not Greenwich, for world copies near ±180°.
    const corners = [-radius, radius].flatMap(dx => [-radius, radius].map(dy => map.unproject([x + dx, y + dy])));
    const delta = Math.max(...corners.map(p => Math.abs(wrap(p.lng - center)))) + 1e-8;
    const south = Math.min(...corners.map(p => p.lat)) - 1e-8;
    const north = Math.max(...corners.map(p => p.lat)) + 1e-8;
    const hits: { id: string; distance: number; order: number }[] = [];
    const scan = (west: number, east: number) => {
      for (let i = this.lowerBound(west); i < this.entries.length && this.entries[i].lng <= east; i++) {
        const { location, order, lng } = this.entries[i];
        if (location.latitude < south || location.latitude > north) continue;
        const longitude = lng + Math.round((center - lng) / 360) * 360;
        const point = map.project([longitude, location.latitude]);
        const distance = Math.hypot(point.x - x, point.y - y);
        if (distance <= radius) hits.push({ id: location.id, distance, order });
      }
    };
    const west = wrap(center) - delta, east = wrap(center) + delta;
    scan(west, east);
    if (west < -180) scan(west + 360, 180);
    if (east >= 180) scan(-180, east - 360);
    return hits.sort((a, b) => a.distance - b.distance || a.order - b.order).slice(0, 80).map(hit => hit.id);
  }
}
