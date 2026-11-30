import {
  VT_PAYMENT_CLOSURE_TITLE,
  vtClosureExcelValue,
  vtClosureIsMoneyColumn,
  type VtPaymentClosure,
} from "./vt-payment-closure";

const headerRow = 7;
const currency = '"R$" #,##0.00';

export async function buildVtPaymentClosureWorkbook(report: VtPaymentClosure) {
  const { columns, rows } = report;
  const paymentColumn = columns.length;
  const includeReasons = rows.some((row) => row.nonPaymentReason);
  const reasonColumn = includeReasons ? paymentColumn + 1 : 0;
  const lastColumn = reasonColumn || paymentColumn;
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TechNET";
  workbook.title = `${VT_PAYMENT_CLOSURE_TITLE} - ${report.city} - ${report.competence}`;
  const sheet = workbook.addWorksheet("Fechamento", {
    properties: { tabColor: { argb: "FF182F47" } },
    views: [{ state: "frozen", ySplit: headerRow, showGridLines: false }],
    pageSetup: {
      orientation: "landscape",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  sheet.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;
  sheet.columns = [
    ...columns.map(({ excelWidth }) => ({ width: excelWidth })),
    ...(includeReasons ? [{ width: 44 }] : []),
  ];

  sheet.getCell("A2").value = VT_PAYMENT_CLOSURE_TITLE;
  sheet.getCell("A2").font = { name: "Arial", size: 14, bold: true, color: { argb: "FF182F47" } };
  sheet.getRow(2).height = 23;
  sheet.getCell("A3").value = report.city;
  sheet.getCell("C3").value = "Competência";
  sheet.getCell("D3").value = new Date(`${report.month}-01T00:00:00Z`);
  sheet.getCell("D3").numFmt = "mm/yyyy";
  sheet.getCell("A4").value = `Fechado em ${report.closedAt}`;
  sheet.getCell("G4").value = "Técnicos";
  sheet.getCell(4, paymentColumn).value = rows.length;
  sheet.getCell("G5").value = "Total fechado";
  const totalCell = sheet.getCell(5, paymentColumn);
  totalCell.value = report.total / 100;
  totalCell.numFmt = currency;
  for (const address of ["A3", "C3", "G4", "G5", totalCell.address]) {
    sheet.getCell(address).font = {
      name: "Arial",
      size: 10,
      bold: true,
      color: { argb: "FF182F47" },
    };
  }

  const header = sheet.getRow(headerRow);
  header.values = [
    ...columns.map(({ label }) => label),
    ...(includeReasons ? ["Motivo do não pagamento"] : []),
  ];
  header.height = 23;
  header.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF182F47" } };
  header.alignment = { horizontal: "center", vertical: "middle" };

  rows.forEach((row, index) => {
    const record = sheet.addRow([
      ...columns.map(({ key }) => vtClosureExcelValue(row, key)),
      ...(includeReasons ? [row.nonPaymentReason ?? null] : []),
    ]);
    record.height =
      19 *
      Math.max(
        1,
        Math.ceil(row.technician.length / 42),
        Math.ceil((row.nonPaymentReason?.length ?? 0) / 37),
      );
    record.eachCell({ includeEmpty: true }, (cell, column) => {
      const key = columns[column - 1]?.key;
      const text = !key || key === "technician" || key === "login";
      cell.font = { name: "Arial", size: 10, color: { argb: "FF182F47" }, bold: key === "total" };
      cell.alignment = {
        horizontal: text ? "left" : "right",
        vertical: "middle",
        wrapText: !key || key === "technician",
      };
      if (index % 2 === 1)
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F6F9" } };
      if (key === "login") cell.numFmt = "@";
      if (key === "entry") cell.numFmt = "hh:mm:ss";
      if (key && vtClosureIsMoneyColumn(key)) cell.numFmt = currency;
    });
  });
  sheet.autoFilter = {
    from: `A${headerRow}`,
    to: { row: headerRow + report.rows.length, column: lastColumn },
  };
  return workbook;
}
