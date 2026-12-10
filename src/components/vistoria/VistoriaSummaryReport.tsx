import { useMemo, type ReactNode } from "react";
import { formatShortDate } from "@/lib/date-utils";
import type { VistoriaHeatData, VistoriaHeatRegion } from "@/lib/vistoria-geography";
import type { summarizeVistorias, VistoriaCount } from "@/lib/vistoria-supervisores";
import { VistoriaHeatCoverage, VistoriaHeatLegend } from "./VistoriaHeatMap";
import { VistoriaHeatPlot } from "./VistoriaHeatPlot";

export const VISTORIA_REPORT_WIDTH = 794;
export const VISTORIA_REPORT_HEIGHT = 1123;
const number = new Intl.NumberFormat("pt-BR");
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

export interface VistoriaSummaryReportModel {
  summary: ReturnType<typeof summarizeVistorias>;
  heat: VistoriaHeatData;
  periodLabel: string;
  scope: string;
  directoryUnavailable: boolean;
}

interface VistoriaReportBlock {
  key: string;
  section?: string;
  content: ReactNode;
}

function CountLine({ row, share }: { row: VistoriaCount; share?: number }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-[#e5e9ee] px-3 py-2 text-[14px] leading-5">
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {row.label}
        {row.detail && <span className="ml-2 text-[11px] text-[#4f6275]">{row.detail}</span>}
      </span>
      <strong className="text-right tabular-nums">
        {number.format(row.count)}
        {share !== undefined && (
          <span className="ml-2 inline-block min-w-12 text-[11px] font-normal text-[#4f6275]">
            {percent.format(share)}
          </span>
        )}
      </strong>
    </div>
  );
}

function MapTile({
  region,
  maximum,
  wide,
}: {
  region: VistoriaHeatRegion;
  maximum: number;
  wide: boolean;
}) {
  const leaders = region.points.slice(0, 3);
  return (
    <div className="min-w-0 rounded-lg border border-[#dce3ea] p-3 text-xs">
      <h3 className="text-sm font-bold">{region.label}</h3>
      <p className="mb-2 mt-1 text-[#4f6275]">
        <VistoriaHeatCoverage {...region} />
      </p>
      {region.mapped ? (
        <div
          className={wide ? "grid grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)] items-start gap-3" : ""}
        >
          <VistoriaHeatPlot region={region} maximum={maximum} />
          <div className={wide ? "" : "mt-2"}>
            <p className="font-semibold">Bairros localizados com mais vistorias</p>
            <ul className="mt-1">
              {leaders.map(({ key, label, count }) => (
                <li key={key} className="flex justify-between gap-2 border-t border-[#e5e9ee] py-1">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
                  <strong>{number.format(count)}</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="rounded bg-[#f1f4f7] p-3 text-[#4f6275]">
          Nenhum bairro pôde ser localizado neste recorte. Esses registros continuam no total.
        </p>
      )}
    </div>
  );
}

function vistoriaReportBlocks({
  summary,
  heat,
}: VistoriaSummaryReportModel): VistoriaReportBlock[] {
  const peak = summary.peakDays[0];
  const peakDates = summary.peakDays
    .slice(0, 4)
    .map(({ key }) => formatShortDate(key))
    .join(" · ");
  const peakRemaining = Math.max(0, summary.peakDays.length - 4);
  const blocks: VistoriaReportBlock[] = [
    {
      key: "overview",
      content: (
        <div className="grid grid-cols-[1fr_2fr] gap-3 pb-2 pt-4">
          <div className="rounded-lg bg-[#f1f4f7] px-4 py-3">
            <p className="text-xs font-semibold text-[#4f6275]">Técnicos no recorte</p>
            <strong className="text-xl">{number.format(summary.technicians.length)}</strong>
          </div>
          <div className="rounded-lg border-l-[3px] border-[#d71936] bg-[#fff0f2] px-4 py-3">
            <p className="text-xs font-semibold text-[#7d2734]">Dia com mais vistorias</p>
            <p className="mt-0.5 text-sm font-bold">
              {peak
                ? `${number.format(peak.count)} ${peak.count === 1 ? "vistoria" : "vistorias"}${summary.peakDays.length > 1 ? " por dia (empate)" : ""}`
                : "Sem registros"}
            </p>
            <p className="mt-0.5 text-xs text-[#4f6275]">
              {peakDates}
              {peakRemaining > 0 && ` e mais ${number.format(peakRemaining)}`}
            </p>
          </div>
        </div>
      ),
    },
    ...summary.technicians.map((row) => ({
      key: `technician-${row.key}`,
      section: "Vistorias por técnico",
      content: <CountLine row={row} />,
    })),
    ...summary.reasons.map((row) => ({
      key: `reason-${row.key}`,
      section: "Volume por motivo de baixa",
      content: <CountLine row={row} share={row.count / summary.total} />,
    })),
    ...(summary.months.length > 1
      ? summary.months.map((row) => ({
          key: `month-${row.key}`,
          section: "Vistorias por mês",
          content: <CountLine row={row} />,
        }))
      : []),
  ];

  const total = (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-3 rounded-lg bg-[#132438] px-4 py-3 text-white">
        <div>
          <p className="text-sm font-bold">Total geral de vistorias</p>
          <p className="text-[11px] text-[#e0e8ef]">
            Soma das vistorias de todos os técnicos no recorte
          </p>
        </div>
        <strong className="text-2xl tabular-nums">{number.format(summary.total)}</strong>
      </div>
    </div>
  );
  for (let i = 0; i < heat.regions.length; i += 2) {
    const pair = heat.regions.slice(i, i + 2);
    const section = "Mapa de calor · vistorias por bairro";
    blocks.push({
      key: `map-${i}`,
      section,
      content: (
        <div className="pb-2 pt-2">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-[#4f6275]">
            <span>Manchas no centro dos bairros · Cartografia: IBGE</span>
            {heat.mapped > 0 && <VistoriaHeatLegend />}
          </div>
          <div
            className={`grid gap-2 ${pair.length === 2 ? "grid-cols-2" : "grid-cols-[minmax(0,1fr)]"}`}
          >
            {pair.map((region) => (
              <MapTile
                key={region.city}
                region={region}
                maximum={heat.maximum}
                wide={pair.length === 1}
              />
            ))}
          </div>
          {i + 2 >= heat.regions.length && total}
        </div>
      ),
    });
  }

  if (!heat.regions.length) blocks.push({ key: "total", content: total });
  return blocks;
}

export function VistoriaSummaryReportPage({
  model,
  range,
  page = 1,
  pages = 1,
}: {
  model: VistoriaSummaryReportModel;
  range?: { start: number; end: number };
  page?: number;
  pages?: number;
}) {
  const allBlocks = useMemo(() => vistoriaReportBlocks(model), [model]);
  const blocks = range ? allBlocks.slice(range.start, range.end) : allBlocks;
  const latestDay = model.summary.days.at(-1)?.key;
  return (
    <article
      data-vistoria-report-page
      className="flex flex-col bg-white px-8 py-7 text-[#132438]"
      style={{
        width: VISTORIA_REPORT_WIDTH,
        height: VISTORIA_REPORT_HEIGHT,
        fontFamily: "Arial, sans-serif",
      }}
    >
      <header className="shrink-0 border-b-2 border-[#d71936] pb-3">
        <div className="flex items-center gap-3">
          <img src="/technet-logo.svg" width={49} height={49} alt="Logo TechNET" />
          <div>
            <p className="text-[12px] font-bold uppercase tracking-widest text-[#c1112a]">
              TechNET · Supervisores
            </p>
            <h1 className="text-[25px] font-bold leading-tight">
              Relatório de Vistoria Supervisores
            </h1>
          </div>
        </div>
        <p className="mt-2 text-[13px] font-bold">
          Período: {model.periodLabel}
          {latestDay && (
            <span className="ml-2 font-normal text-[#4f6275]">
              · Dados do recorte até <time dateTime={latestDay}>{formatShortDate(latestDay)}</time>
            </span>
          )}
        </p>
        <p className="mt-0.5 text-[12px] text-[#4f6275] [overflow-wrap:anywhere]">{model.scope}</p>
        {model.directoryUnavailable && (
          <p className="mt-1 text-[11px] text-[#7d2734]">
            Cadastro indisponível: somente os supervisores informados no arquivo foram
            identificados.
          </p>
        )}
      </header>
      <div data-vistoria-report-body className="min-h-0 flex-1">
        {blocks.map((block, index) => (
          <div key={block.key} data-vistoria-report-block data-section={block.section}>
            {block.section && (!range || blocks[index - 1]?.section !== block.section) && (
              <div data-vistoria-report-heading className="pb-0.5 pt-3">
                <h2 className="rounded bg-[#eaf0f5] px-3 py-1.5 text-[15px] font-bold">
                  {block.section}
                </h2>
              </div>
            )}
            <div data-vistoria-report-item>{block.content}</div>
          </div>
        ))}
      </div>
      <footer className="flex shrink-0 justify-between border-t border-[#dce3ea] pt-2 text-[10px] text-[#4f6275]">
        <span>
          Fonte: vistorias importadas no Supervisores · Contagem de ocorrências, não uma taxa de
          falha.
        </span>
        <span>
          {page} / {pages}
        </span>
      </footer>
    </article>
  );
}
