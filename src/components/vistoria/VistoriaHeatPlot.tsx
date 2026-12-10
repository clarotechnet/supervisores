import { useId } from "react";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  VISTORIA_HEAT_COLORS,
  type VistoriaHeatRegion,
} from "@/lib/vistoria-geography";

const number = new Intl.NumberFormat("pt-BR");

export function VistoriaHeatMarks({
  points,
  maximum,
  width,
  height,
  street = false,
}: {
  points: VistoriaHeatRegion["points"];
  maximum: number;
  width: number;
  height: number;
  street?: boolean;
}) {
  const id = useId();
  const labels: {
    key: string;
    text: string;
    x: number;
    y: number;
    half: number;
    cx: number;
    cy: number;
  }[] = [];
  for (const { key, label, count, x: cx, y: cy } of points
    .filter(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height)
    .slice(0, 3)) {
    const name = label.split(" · ")[0]!;
    const text = `${name.length > 24 ? `${name.slice(0, 23)}…` : name} (${number.format(count)})`;
    const half = text.length * 3.2;
    const x = Math.max(half + 5, Math.min(cx, width - half - 5));
    const y = [-19, 26, -33, 40]
      .map((offset) => cy + offset)
      .find(
        (candidate) =>
          candidate > 14 &&
          candidate < height - 6 &&
          !labels.some(
            (other) =>
              Math.abs(other.y - candidate) < 14 && Math.abs(other.x - x) < other.half + half + 4,
          ),
      );
    if (y !== undefined) labels.push({ key, text, x, y, half, cx, cy });
  }
  return (
    <>
      <defs>
        {VISTORIA_HEAT_COLORS.map((color, i) => (
          <radialGradient key={color} id={`${id}-${i}`}>
            <stop offset="0%" stopColor={color} stopOpacity={street ? 0.82 : 0.94} />
            <stop offset="45%" stopColor={color} stopOpacity={street ? 0.48 : 0.61} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </radialGradient>
        ))}
      </defs>
      {[...points].reverse().map(({ key, label, count, x, y }) => {
        const strength = count / Math.max(1, maximum);
        const color = strength <= 1 / 3 ? 0 : strength <= 2 / 3 ? 1 : 2;
        return (
          <circle
            key={key}
            cx={x}
            cy={y}
            r={13 + Math.sqrt(strength) * 19}
            fill={`url(#${id}-${color})`}
          >
            <title>
              {label}: {number.format(count)} {count === 1 ? "vistoria" : "vistorias"}
            </title>
          </circle>
        );
      })}
      {points.map(({ key, x, y }) => (
        <circle
          key={key}
          cx={x}
          cy={y}
          r={1.6}
          fill="#6d2630"
          opacity={0.75}
          pointerEvents="none"
        />
      ))}
      <g aria-hidden="true" pointerEvents="none">
        {labels.map(({ key, text, x, y, cx, cy }) => (
          <g key={key}>
            <line
              x1={cx}
              y1={cy}
              x2={x}
              y2={cy > y ? y + 3 : y - 9}
              stroke="#6d5555"
              strokeWidth={0.85}
            />
            <text
              x={x}
              y={y}
              textAnchor="middle"
              fontSize={11}
              fontWeight={700}
              fill="#293441"
              stroke="#fff"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {text}
            </text>
          </g>
        ))}
      </g>
    </>
  );
}

export function VistoriaHeatPlot({
  region,
  maximum,
}: {
  region: VistoriaHeatRegion;
  maximum: number;
}) {
  return (
    <svg
      className="block h-auto w-full overflow-hidden rounded-md"
      viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
      width={MAP_WIDTH}
      height={MAP_HEIGHT}
      role="img"
      aria-label={`Mapa de vistorias por bairro: ${region.label}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill={region.land ? "#d2e8f0" : "#e5eaef"} />
      {region.land && <path d={region.land} fill="#f1f2ec" fillRule="evenodd" />}
      {region.outlines.map(({ name, main, path }) => (
        <path
          key={name}
          d={path}
          fill={main ? "#f8f7ea" : "#edf0e7"}
          fillRule="evenodd"
          stroke="#a1afb6"
          strokeWidth={main ? 1.2 : 0.8}
        />
      ))}
      <path d={region.districts} fill="none" stroke="#b7b8a7" strokeWidth={0.8} />
      <VistoriaHeatMarks
        points={region.points}
        maximum={maximum}
        width={MAP_WIDTH}
        height={MAP_HEIGHT}
      />
    </svg>
  );
}
