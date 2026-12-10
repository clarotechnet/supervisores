import { nameKey } from "./quality-directory";
import { streetMapBounds } from "./streets-viewport";
import {
  VT_GEOGRAPHY_SOURCE,
  vtGeography,
  vtMapArea,
  type VtGeoCity,
  type VtGeoPoint,
} from "./vt-revisitas-geography";
import supplemental from "./vistoria-geography.json";
import {
  VISTORIA_CITIES,
  vistoriaCityLabel,
  type VistoriaCity,
  type VistoriaViewRow,
} from "./vistoria-supervisores";

export const VISTORIA_MAP_SOURCE = VT_GEOGRAPHY_SOURCE;
export const MAP_WIDTH = 560;
export const MAP_HEIGHT = 248;
export const VISTORIA_HEAT_COLORS = ["#dc9300", "#f2561d", "#d71936"];

interface Geography {
  land: VtGeoPoint[][];
  cities: VtGeoCity[];
  districts?: VtGeoPoint[][];
}
const extra = supplemental as unknown as Record<
  "fortaleza" | "natal" | "mossoro" | "recife",
  Geography & { districts: VtGeoPoint[][] }
>;
const regions: Record<VistoriaCity, Geography> = {
  FORTALEZA: { ...vtGeography.fortaleza, districts: extra.fortaleza.districts },
  "NATAL/PARNAMIRIM": { ...vtGeography.natal, districts: extra.natal.districts },
  MOSSORO: extra.mossoro,
  RECIFE: extra.recife,
};

const areaKey = (name: string) =>
  nameKey(name)
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
const supplementalLocations = new Map(
  [extra.mossoro, extra.recife].map(({ cities: [city] }) => {
    const areas = new Map<string, { label: string; point: VtGeoPoint } | null>();
    for (const [label, lng, lat] of city!.neighborhoods) {
      const key = areaKey(label);
      areas.set(key, areas.has(key) ? null : { label, point: [lng, lat] });
    }
    return [areaKey(city!.name), areas] as const;
  }),
);

function locate(city: VistoriaCity, name: string) {
  const key = areaKey(name);
  if (!key) return null;
  if (city === "FORTALEZA") {
    const found = vtMapArea({ municipality: "Fortaleza", neighborhood: name });
    return found?.point ? { label: found.label, point: found.point } : null;
  }
  if (city === "NATAL/PARNAMIRIM") {
    // The stored city is shared. Do not pick an arbitrary municipality for a
    // neighborhood that may refer to either one (including the generic Centro).
    if (key === "CENTRO") return null;
    const matches = ["Natal", "Parnamirim"].flatMap((municipality) => {
      const found = vtMapArea({ municipality, neighborhood: name });
      return found?.point ? [{ label: found.label, point: found.point }] : [];
    });
    return matches.length === 1 ? matches[0]! : null;
  }
  return supplementalLocations.get(city)?.get(key) ?? null;
}

interface VistoriaMapArea {
  key: string;
  label: string;
  count: number;
  point: VtGeoPoint | null;
}

function viewport({ land, cities, districts }: Geography) {
  const coords = cities.flatMap((city) =>
    city.neighborhoods.map(([, lng, lat]) => [lng, lat] as const),
  );
  const west = Math.min(...coords.map(([lng]) => lng!));
  const east = Math.max(...coords.map(([lng]) => lng!));
  const north = Math.max(...coords.map(([, lat]) => lat!));
  const south = Math.min(...coords.map(([, lat]) => lat!));
  const latitude = (north + south) / 2;
  const longitude = (west + east) / 2;
  const lonScale = Math.cos((latitude * Math.PI) / 180);
  const scale = Math.min(
    (MAP_WIDTH - 64) / Math.max(0.01, (east - west) * lonScale),
    (MAP_HEIGHT - 66) / Math.max(0.01, north - south),
  );
  const project = ([lng, lat]: VtGeoPoint) => ({
    x: MAP_WIDTH / 2 + (lng - longitude) * lonScale * scale,
    y: MAP_HEIGHT / 2 + (latitude - lat) * scale,
  });
  const path = (rings: VtGeoPoint[][]) =>
    rings
      .map(
        (ring) =>
          ring
            .map((point, i) => {
              const { x, y } = project(point);
              return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
            })
            .join("") + "Z",
      )
      .join("");
  return {
    project,
    streetBounds: streetMapBounds(coords),
    land: path(land),
    districts: path(districts ?? []),
    outlines: cities.map(({ name, main, rings }) => ({ name, main, path: path(rings) })),
  };
}

const viewports = new Map<VistoriaCity, ReturnType<typeof viewport>>();

export function vistoriaHeatData(rows: readonly Pick<VistoriaViewRow, "city" | "neighborhood">[]) {
  const groups = new Map<VistoriaCity, { areas: Map<string, VistoriaMapArea>; total: number }>();
  const locations = new Map<string, ReturnType<typeof locate>>();
  for (const { city, neighborhood } of rows) {
    let group = groups.get(city);
    if (!group) {
      group = { areas: new Map(), total: 0 };
      groups.set(city, group);
    }
    group.total++;
    const name = areaKey(neighborhood);
    if (!name) continue;
    const lookup = `${city}:${name}`;
    if (!locations.has(lookup)) locations.set(lookup, locate(city, neighborhood));
    const location = locations.get(lookup);
    const key = location ? `geo:${areaKey(location.label)}` : `unmapped:${name}`;
    const area = group.areas.get(key);
    if (area) area.count++;
    else {
      group.areas.set(key, {
        key,
        label: location?.label ?? neighborhood,
        point: location?.point ?? null,
        count: 1,
      });
    }
  }

  const maps = VISTORIA_CITIES.flatMap((city) => {
    const group = groups.get(city);
    if (!group) return [];
    let view = viewports.get(city);
    if (!view) {
      view = viewport(regions[city]);
      viewports.set(city, view);
    }
    const areas = [...group.areas.values()].sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, "pt-BR"),
    );
    const points = areas.flatMap(({ key, label, point, count }) =>
      point ? [{ key, label, count, coordinate: point, ...view.project(point) }] : [],
    );
    const mapped = points.reduce((sum, point) => sum + point.count, 0);
    return [
      {
        city,
        label: vistoriaCityLabel(city),
        land: view.land,
        districts: view.districts,
        outlines: view.outlines,
        areas,
        points,
        streetBounds: view.streetBounds,
        mapped,
        unmapped: group.total - mapped,
      },
    ];
  });
  return {
    regions: maps,
    mapped: maps.reduce((sum, map) => sum + map.mapped, 0),
    unmapped: maps.reduce((sum, map) => sum + map.unmapped, 0),
    maximum: maps.reduce((max, map) => Math.max(max, map.points[0]?.count ?? 0), 0),
  };
}

export type VistoriaHeatData = ReturnType<typeof vistoriaHeatData>;
export type VistoriaHeatRegion = VistoriaHeatData["regions"][number];
