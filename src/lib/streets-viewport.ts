export const STREET_TILE_SIZE = 256;
export const STREET_MIN_ZOOM = 9;
export const STREET_MAX_ZOOM = 17;
export const STREET_MAP_CREDIT = "https://www.openstreetmap.org/copyright";

interface MapPoint {
  x: number;
  y: number;
}
export interface StreetMapSize {
  width: number;
  height: number;
}
export interface StreetMapView {
  center: MapPoint;
  zoom: number;
}
export interface StreetMapBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// World coordinates at zoom zero, shared by the OpenStreetMap tiles and overlays.
export function streetWorldPoint([longitude, latitude]: readonly [number, number]): MapPoint {
  const lat = Math.max(-85.05112878, Math.min(85.05112878, latitude));
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((longitude + 180) / 360) * STREET_TILE_SIZE,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * STREET_TILE_SIZE,
  };
}

export function streetMapBounds(points: readonly (readonly [number, number])[]): StreetMapBounds {
  const world = points.map(streetWorldPoint);
  return {
    left: Math.min(...world.map(({ x }) => x)),
    right: Math.max(...world.map(({ x }) => x)),
    top: Math.min(...world.map(({ y }) => y)),
    bottom: Math.max(...world.map(({ y }) => y)),
  };
}

export function clampStreetZoom(zoom: number) {
  return Math.min(STREET_MAX_ZOOM, Math.max(STREET_MIN_ZOOM, zoom));
}

export function fitStreetMap(bounds: StreetMapBounds, size: StreetMapSize): StreetMapView {
  const scale = Math.min(
    Math.max(1, size.width - 64) / Math.max(0.001, bounds.right - bounds.left),
    Math.max(1, size.height - 64) / Math.max(0.001, bounds.bottom - bounds.top),
  );
  return {
    center: { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 },
    zoom: clampStreetZoom(Math.floor(Math.log2(scale))),
  };
}

export function panStreetMap(view: StreetMapView, dx: number, dy: number): StreetMapView {
  const scale = 2 ** view.zoom;
  const clamp = (coordinate: number) => Math.min(STREET_TILE_SIZE, Math.max(0, coordinate));
  return {
    zoom: view.zoom,
    center: { x: clamp(view.center.x - dx / scale), y: clamp(view.center.y - dy / scale) },
  };
}

export function streetMapFrame(view: StreetMapView, size: StreetMapSize) {
  const scale = 2 ** view.zoom;
  return {
    left: view.center.x * scale - size.width / 2,
    top: view.center.y * scale - size.height / 2,
    scale,
    zoom: view.zoom,
  };
}

export function streetScreenPoint(
  coordinate: readonly [number, number],
  frame: ReturnType<typeof streetMapFrame>,
): MapPoint {
  const point = streetWorldPoint(coordinate);
  return { x: point.x * frame.scale - frame.left, y: point.y * frame.scale - frame.top };
}

export function visibleStreetTiles(
  frame: ReturnType<typeof streetMapFrame>,
  { width, height }: StreetMapSize,
) {
  const tiles = [];
  const max = 2 ** frame.zoom;
  for (
    let x = Math.floor(frame.left / STREET_TILE_SIZE);
    x < Math.ceil((frame.left + width) / STREET_TILE_SIZE);
    x++
  ) {
    for (
      let y = Math.floor(frame.top / STREET_TILE_SIZE);
      y < Math.ceil((frame.top + height) / STREET_TILE_SIZE);
      y++
    ) {
      if (x < 0 || x >= max || y < 0 || y >= max) continue;
      const key = `${frame.zoom}/${x}/${y}`;
      tiles.push({
        key,
        url: `https://tile.openstreetmap.org/${key}.png`,
        left: x * STREET_TILE_SIZE - frame.left,
        top: y * STREET_TILE_SIZE - frame.top,
      });
    }
  }
  return tiles;
}
