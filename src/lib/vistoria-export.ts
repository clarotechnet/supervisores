import { formatShortDate } from "./date-utils";
import {
  summarizeVistorias,
  vistoriaCityLabel,
  type VistoriaViewRow,
} from "./vistoria-supervisores";

export async function vistoriaReportWorkbook(
  rows: VistoriaViewRow[],
  period: string,
  scope: string,
) {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.creator = "TechNET Supervisores";
  const summary = summarizeVistorias(rows);
  const overview = book.addWorksheet("Resumo");
  overview.columns = [{ width: 55 }, { width: 20 }, { width: 23 }];
  overview.addRows([
    ["Vistoria Supervisores"],
    ["Período", period],
    ["Filtros", scope],
    ["Vistorias", summary.total],
    ["Técnicos", summary.technicians.length],
    ["Sem supervisor", summary.unlinked],
    [],
    ["Motivo de baixa", "Vistorias", "Participação no recorte"],
    ...summary.reasons.map(({ label, count }) => [label, count, count / summary.total]),
    [],
    ["Técnico", "Vistorias", "Cidade"],
    ...summary.technicians.map(({ label, detail, count }) => [label, count, detail]),
    [],
    ["Data", "Vistorias"],
    ...summary.days.map(({ key, count }) => [formatShortDate(key), count]),
  ]);
  for (let i = 9; i < 9 + summary.reasons.length; i++) overview.getCell(i, 3).numFmt = "0.0%";

  const detail = book.addWorksheet("Vistorias", { views: [{ state: "frozen", ySplit: 1 }] });
  detail.columns = [
    { header: "Data", width: 15 },
    { header: "Cidade", width: 22 },
    { header: "Contrato", width: 18 },
    { header: "Bairro", width: 23 },
    { header: "Serviço", width: 38 },
    { header: "Instalador no arquivo", width: 34 },
    { header: "Técnico identificado", width: 34 },
    { header: "Supervisor", width: 25 },
    { header: "Origem do vínculo", width: 21 },
    { header: "Cód. Baixa", width: 13 },
    { header: "Desc. Baixa", width: 48 },
    { header: "Observação Baixa", width: 55 },
  ];
  detail.getColumn(1).numFmt = "dd/mm/yyyy";
  detail.addRows(
    rows.map((row) => [
      new Date(`${row.work_day}T00:00:00Z`),
      vistoriaCityLabel(row.city),
      row.contract,
      row.neighborhood,
      row.service,
      row.installer,
      row.technicianName,
      row.supervisorName,
      row.supervisorSource,
      row.close_code,
      row.close_reason,
      row.observation,
    ]),
  );
  detail.autoFilter = "A1:L1";

  for (const [sheet, indexes] of [
    [
      overview,
      [1, 8, 10 + summary.reasons.length, 12 + summary.reasons.length + summary.technicians.length],
    ],
    [detail, [1]],
  ] as const) {
    for (const index of indexes) {
      const row = sheet.getRow(index);
      row.font = { bold: true, color: { argb: "FFFFFFFF" } };
      row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFAA2635" } };
      row.height = 22;
    }
  }
  overview.mergeCells("B2:C2");
  overview.mergeCells("B3:C3");
  overview.getCell("B3").alignment = { wrapText: true, vertical: "middle" };
  overview.getRow(3).height = 40;
  return book.xlsx.writeBuffer();
}

export async function downloadVistoriaReport(
  rows: VistoriaViewRow[],
  key: string,
  period: string,
  scope: string,
) {
  const bytes = await vistoriaReportWorkbook(rows, period, scope);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = `TechNET-Vistoria-Supervisores-${key}.xlsx`;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
