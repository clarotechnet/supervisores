import { resolvePersonCity, resolvePersonSector } from "@/lib/quark";
import {
  deviationStatuses,
  formatDeviation,
  summarizeQuarkDeviations,
  type QuarkDeviationRow,
} from "@/lib/quark-deviations";

export async function createQuarkDeviationsWorkbook(
  rows: readonly QuarkDeviationRow[],
  filters: { from: string; to: string; buckets: readonly string[]; description: string },
): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.creator = "TechNET — Quark";
  book.subject = "Desvios de horário entre Quark e TOA";
  const totals = summarizeQuarkDeviations(rows);
  const summary = book.addWorksheet("Resumo");
  summary.addRows([
    ["TECHNET | QUARK • DESVIOS"],
    ["De", filters.from, "Até", filters.to],
    ["Buckets", filters.buckets.join(", ") || "Todos"],
    ["Filtros", filters.description || "Nenhum"],
    ["Dias comparados", totals.count, "Dias sem comparação", totals.pending],
    ["Início (min)", totals.start, "Fim (min)", totals.end, "Total (min)", totals.total],
    [
      "Início (h:mm)",
      formatDeviation(totals.start),
      "Fim (h:mm)",
      formatDeviation(totals.end),
      "Total (h:mm)",
      formatDeviation(totals.total),
    ],
    ["No TOA, início = Fim da primeira atividade concluída; fim = Fim da última."],
    ["Δ início = início TOA − primeira batida; Δ fim = última batida − fim TOA."],
    ["O total é uma diferença entre janelas, não uma apuração de horas extras."],
  ]);
  summary.getRow(1).font = { bold: true, size: 16, color: { argb: "FFBE123C" } };
  for (const col of summary.columns) col.width = 24;

  function table(
    name: string,
    labels: string[],
    widths: number[],
    data: (string | number | Date | null)[][],
  ) {
    const tab = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    tab.addRow(labels);
    tab.addRows(data);
    tab.getRow(1).height = 28;
    tab.getRow(1).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF991B1B" } };
      cell.alignment = { vertical: "middle", wrapText: true };
    });
    widths.forEach((width, index) => (tab.getColumn(index + 1).width = width));
    if (data.length) {
      tab.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: data.length + 1, column: labels.length },
      };
    }
    return tab;
  }

  const excelDate = (date: string) => new Date(`${date}T00:00:00Z`);
  const excelTime = (minutes: number | null) => (minutes === null ? null : minutes / 1440);
  const details = table(
    "Detalhamento",
    [
      "Data",
      "Técnico",
      "Login TOA",
      "Bucket",
      "Unidade",
      "Cidade",
      "Setor",
      "Supervisor",
      "Primeira batida",
      "Última batida",
      "Primeira conclusão TOA",
      "Última conclusão TOA",
      "Δ início (min)",
      "Δ fim (min)",
      "Δ total (min)",
      "Δ total (h:mm)",
      "Situação",
    ],
    [14, 44, 18, 20, 20, 22, 22, 24, 17, 17, 22, 22, 15, 15, 15, 19, 38],
    rows.map((row) => [
      excelDate(row.date),
      row.name,
      row.logins.join(", "),
      row.buckets.join(", "),
      row.person?.unit_name ?? "",
      row.person ? resolvePersonCity(row.person) : "",
      row.person ? resolvePersonSector(row.person) : "",
      row.person?.directory?.supervisor ?? "",
      excelTime(row.quarkStart),
      excelTime(row.quarkEnd),
      excelTime(row.toaStart),
      excelTime(row.toaEnd),
      row.startDelta,
      row.endDelta,
      row.totalDelta,
      row.totalDelta === null ? null : formatDeviation(row.totalDelta),
      deviationStatuses[row.status],
    ]),
  );
  details.getColumn(1).numFmt = "dd/mm/yyyy";
  for (const index of [9, 10, 11, 12]) details.getColumn(index).numFmt = "hh:mm";
  for (const index of [13, 14, 15]) details.getColumn(index).numFmt = "+0;-0;0";
  const readings = [
    "Dias comparados",
    "Δ início (min)",
    "Δ fim (min)",
    "Δ total (min)",
    "Δ total (h:mm)",
  ];
  const technicians = table(
    "Por técnico",
    ["Técnico", "Login", ...readings],
    [44, 18, 18, 16, 16, 17, 19],
    totals.technicians.map((row) => [
      row.name,
      row.login,
      row.count,
      row.start,
      row.end,
      row.total,
      formatDeviation(row.total),
    ]),
  );
  const days = table(
    "Por dia",
    ["Data", ...readings],
    [14, 18, 16, 16, 17, 19],
    totals.days.map((row) => [
      excelDate(row.date),
      row.count,
      row.start,
      row.end,
      row.total,
      formatDeviation(row.total),
    ]),
  );
  days.getColumn(1).numFmt = "dd/mm/yyyy";
  for (const index of [4, 5, 6]) technicians.getColumn(index).numFmt = "+0;-0;0";
  for (const index of [3, 4, 5]) days.getColumn(index).numFmt = "+0;-0;0";
  return book.xlsx.writeBuffer();
}
