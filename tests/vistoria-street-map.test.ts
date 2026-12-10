import { describe, expect, it } from "vitest";
import {
  fitStreetMap,
  panStreetMap,
  STREET_TILE_SIZE,
  streetMapBounds,
  streetMapFrame,
  streetScreenPoint,
  streetWorldPoint,
  visibleStreetTiles,
} from "@/lib/streets-viewport";
import { vistoriaHeatData } from "@/lib/vistoria-geography";

describe("mapa de ruas das vistorias", () => {
  it("projeta bairros no mesmo sistema dos mosaicos e preserva o enquadramento", () => {
    expect(streetWorldPoint([0, 0])).toEqual({ x: 128, y: 128 });
    const { regions } = vistoriaHeatData([
      { city: "FORTALEZA", neighborhood: "MEIRELES" },
      { city: "NATAL/PARNAMIRIM", neighborhood: "L NOVA" },
      { city: "MOSSORO", neighborhood: "Abolição" },
      { city: "RECIFE", neighborhood: "Boa Viagem" },
    ]);
    for (const region of regions) {
      expect(region.points).toHaveLength(1);
      for (const size of [
        { width: 330, height: 208 },
        { width: 1350, height: 500 },
      ]) {
        const view = fitStreetMap(region.streetBounds, size);
        const frame = streetMapFrame(view, size);
        const coordinate = region.points[0]!.coordinate;
        const point = streetScreenPoint(coordinate, frame);
        expect(point.x).toBeGreaterThan(0);
        expect(point.y).toBeGreaterThan(0);
        expect(point.x).toBeLessThan(size.width);
        expect(point.y).toBeLessThan(size.height);
        const pixel = streetWorldPoint(coordinate);
        const tileX = Math.floor((pixel.x * frame.scale) / STREET_TILE_SIZE);
        const tileY = Math.floor((pixel.y * frame.scale) / STREET_TILE_SIZE);
        expect(visibleStreetTiles(frame, size).map(({ key }) => key)).toContain(
          `${view.zoom}/${tileX}/${tileY}`,
        );
      }
    }
  });

  it("mantém o deslocamento do bairro sincronizado ao arrastar a base", () => {
    const coordinate = [-38.521, -3.73] as const;
    const size = { width: 640, height: 300 };
    const view = fitStreetMap(streetMapBounds([coordinate]), size);
    const start = streetScreenPoint(coordinate, streetMapFrame(view, size));
    const moved = streetScreenPoint(coordinate, streetMapFrame(panStreetMap(view, 70, -40), size));
    expect(moved.x - start.x).toBeCloseTo(70);
    expect(moved.y - start.y).toBeCloseTo(-40);
  });

  it("não solicita um mosaico além da borda nem vizinhos fora da janela", () => {
    const size = { width: 256, height: 256 };
    expect(visibleStreetTiles({ left: 0, top: 0, scale: 2, zoom: 1 }, size)).toEqual([
      { key: "1/0/0", url: "https://tile.openstreetmap.org/1/0/0.png", left: 0, top: 0 },
    ]);
    expect(visibleStreetTiles({ left: -128, top: -128, scale: 2, zoom: 1 }, size)).toEqual([
      { key: "1/0/0", url: "https://tile.openstreetmap.org/1/0/0.png", left: 128, top: 128 },
    ]);
  });
});
