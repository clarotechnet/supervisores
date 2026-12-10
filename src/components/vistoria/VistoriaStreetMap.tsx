import { useEffect, useRef, useState } from "react";
import { LocateFixed, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  clampStreetZoom,
  fitStreetMap,
  panStreetMap,
  STREET_MAP_CREDIT,
  STREET_MAX_ZOOM,
  STREET_MIN_ZOOM,
  STREET_TILE_SIZE,
  streetMapFrame,
  streetScreenPoint,
  visibleStreetTiles,
  type StreetMapSize,
  type StreetMapView,
} from "@/lib/streets-viewport";
import type { VistoriaHeatRegion } from "@/lib/vistoria-geography";
import { VistoriaHeatMarks, VistoriaHeatPlot } from "./VistoriaHeatPlot";

const keyboardPan: Record<string, readonly [number, number]> = {
  ArrowLeft: [80, 0],
  ArrowRight: [-80, 0],
  ArrowUp: [0, 80],
  ArrowDown: [0, -80],
};
const controlClass =
  "grid size-8 place-items-center text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-red-600 disabled:text-slate-400";

export function VistoriaStreetMap({
  region,
  maximum,
}: {
  region: VistoriaHeatRegion;
  maximum: number;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; view: StreetMapView } | null>(null);
  const [size, setSize] = useState<StreetMapSize>({ width: 0, height: 0 });
  const [visible, setVisible] = useState(false);
  const [custom, setCustom] = useState<StreetMapView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const element = viewport.current;
    if (!element || unavailable) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    // Only request the tiles currently being viewed. The browser handles caching.
    const intersection = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    intersection.observe(element);
    return () => {
      intersection.disconnect();
      resize.disconnect();
    };
  }, [unavailable]);

  if (unavailable) {
    return (
      <>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-xs text-muted-foreground">
            Mapa de ruas indisponível. Exibindo os limites do IBGE.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setVisible(false);
              setLoaded(false);
              setUnavailable(false);
            }}
          >
            Tentar novamente
          </Button>
        </div>
        <VistoriaHeatPlot region={region} maximum={maximum} />
      </>
    );
  }

  const view = custom ?? fitStreetMap(region.streetBounds, size);
  const frame = streetMapFrame(view, size);
  const measured = size.width > 0 && size.height > 0;
  const tiles = visible && measured ? visibleStreetTiles(frame, size) : [];
  const points = region.points.map((point) => ({
    ...point,
    ...streetScreenPoint(point.coordinate, frame),
  }));
  const zoomBy = (delta: number) =>
    setCustom((current) => {
      const previous = current ?? view;
      return { ...previous, zoom: clampStreetZoom(previous.zoom + delta) };
    });

  return (
    <div
      ref={viewport}
      role="region"
      tabIndex={0}
      aria-label={`Mapa de ruas interativo: ${region.label}`}
      className="relative aspect-[560/248] min-h-52 w-full max-h-[500px] touch-pan-y cursor-grab select-none overflow-hidden rounded-md bg-[#e8e9e3] outline-offset-2 active:cursor-grabbing"
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as Element).closest("button, a")) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view };
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active?.id === event.pointerId)
          setCustom(panStreetMap(active.view, event.clientX - active.x, event.clientY - active.y));
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "+" || event.key === "-") {
          event.preventDefault();
          zoomBy(event.key === "+" ? 1 : -1);
        }
        const shift = keyboardPan[event.key];
        if (shift) {
          event.preventDefault();
          setCustom((current) => panStreetMap(current ?? view, ...shift));
        }
      }}
    >
      {tiles.map((tile) => (
        <img
          key={tile.key}
          src={tile.url}
          width={STREET_TILE_SIZE}
          height={STREET_TILE_SIZE}
          alt=""
          draggable={false}
          referrerPolicy="strict-origin-when-cross-origin"
          className="pointer-events-none absolute max-w-none"
          style={{ left: tile.left, top: tile.top }}
          onLoad={() => setLoaded(true)}
          onError={() => setUnavailable(true)}
        />
      ))}

      {measured && (
        <svg
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          aria-label={`Mapa de vistorias por bairro: ${region.label}`}
          role="img"
          className="absolute inset-0"
        >
          {loaded && (
            <VistoriaHeatMarks
              points={points}
              maximum={maximum}
              width={size.width}
              height={size.height}
              street
            />
          )}
        </svg>
      )}
      {!loaded && visible && (
        <p
          role="status"
          className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-slate-700"
        >
          Carregando mapa de ruas…
        </p>
      )}

      <div className="absolute left-2 top-2 grid cursor-auto divide-y divide-slate-200 rounded-md border border-slate-300 bg-white shadow">
        <button
          type="button"
          className={controlClass}
          aria-label="Aumentar zoom"
          title="Aumentar zoom"
          onClick={() => zoomBy(1)}
          disabled={view.zoom >= STREET_MAX_ZOOM}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={controlClass}
          aria-label="Diminuir zoom"
          title="Diminuir zoom"
          onClick={() => zoomBy(-1)}
          disabled={view.zoom <= STREET_MIN_ZOOM}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={controlClass}
          aria-label="Reenquadrar cidade"
          title="Reenquadrar cidade"
          onClick={() => setCustom(null)}
        >
          <LocateFixed size={16} aria-hidden="true" />
        </button>
      </div>
      <a
        className="absolute bottom-0 right-0 rounded-tl bg-white/95 px-2 py-1 text-[11px] text-slate-800 underline"
        href={STREET_MAP_CREDIT}
        target="_blank"
        rel="noreferrer"
      >
        © OpenStreetMap
      </a>
    </div>
  );
}
