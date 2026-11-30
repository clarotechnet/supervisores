import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import {
  VT_PAYMENT_CLOSURE_TITLE,
  vtClosureDisplay,
  vtClosureMoney,
  type VtPaymentClosure,
} from "./vt-payment-closure";

const width = 842;
const height = 595;
const margin = 30;
const tableWidth = width - 2 * margin;
const headerY = 160;
const firstRowY = headerY + 24;
const footerY = 559;
const red = "#e30613";
const ink = "#182f47";
const muted = "#4f6277";
const line = "#dce4ed";
const white = "#ffffff";

type Shape =
  | { kind: "rect"; x: number; y: number; w: number; h: number; fill: string }
  | { kind: "logo"; x: number; y: number; scale: number }
  | {
      kind: "text";
      x: number;
      y: number;
      size: number;
      value: string;
      fill: string;
      bold: boolean;
    };

type Row = VtPaymentClosure["rows"][number];

function wrap(text: string, fits: (value: string) => boolean) {
  const result: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = current ? `${current} ${word}` : word;
    if (fits(next)) {
      current = next;
      continue;
    }
    if (current) result.push(current);
    current = "";
    for (const character of word) {
      if (current && !fits(current + character)) {
        result.push(current);
        current = "";
      }
      current += character;
    }
  }
  if (current) result.push(current);
  return result.length ? result : ["-"];
}

export async function buildVtPaymentClosureVisual(report: VtPaymentClosure) {
  const widthScale = tableWidth / report.columns.reduce((sum, column) => sum + column.width, 0);
  const columns = report.columns.map((column) => ({ ...column, width: column.width * widthScale }));
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const characters = new Set(regular.getCharacterSet());
  // Preserve the original Unicode text in PNG and XLSX; unsupported PDF glyphs
  // must not prevent the rest of a saved reason or the report from being exported.
  const pdfText = (value: string) =>
    Array.from(value.normalize("NFC"), (c) => (characters.has(c.codePointAt(0)!) ? c : "?")).join(
      "",
    );
  const measure = (value: string, size: number, strong: boolean) =>
    (strong ? bold : regular).widthOfTextAtSize(pdfText(value), size);
  const bodySize = 9;
  const wrapCell = (row: Row, column: (typeof columns)[number]) =>
    wrap(
      vtClosureDisplay(row, column.key).normalize("NFC"),
      (value) => measure(value, bodySize, column.key === "total") <= column.width - 14,
    );
  const prepared = report.rows.map((row) => {
    const cells = columns.map((column) => wrapCell(row, column));
    const detailsHeight = Math.max(21, ...cells.map((cell) => cell.length * 11 + 8));
    const reason = row.nonPaymentReason
      ? wrap(
          `Sem pagamento: ${row.nonPaymentReason}`,
          (value) => measure(value, bodySize, false) <= tableWidth - 24,
        )
      : [];
    return {
      cells,
      detailsHeight,
      reason,
      height: detailsHeight + (reason.length ? reason.length * 11 + 6 : 0),
    };
  });
  const pageRows: (typeof prepared)[] = [[]];
  let bottom = firstRowY;
  for (const record of prepared) {
    if (bottom + record.height > footerY - 14 && pageRows.at(-1)!.length) {
      pageRows.push([]);
      bottom = firstRowY;
    }
    pageRows.at(-1)!.push(record);
    bottom += record.height;
  }

  const pages = pageRows.map((records, pageIndex) => {
    const shapes: Shape[] = [];
    const rect = (x: number, y: number, w: number, h: number, fill: string) =>
      shapes.push({ kind: "rect", x, y, w, h, fill });
    const text = (
      value: string,
      x: number,
      y: number,
      size: number,
      fill = ink,
      strong = false,
      right = false,
    ) => {
      value = value.normalize("NFC");
      shapes.push({
        kind: "text",
        value,
        x: right ? x - measure(value, size, strong) : x,
        y,
        size,
        bold: strong,
        fill,
      });
    };
    rect(0, 0, width, height, white);
    rect(0, 0, width, 5, red);
    shapes.push({ kind: "logo", x: margin + 21, y: 52, scale: 0.7 });
    text("TECHNET  /  VISITA TÉCNICA", margin + 55, 29, 8.5, red, true);
    text(VT_PAYMENT_CLOSURE_TITLE, margin + 55, 43, 24, ink, true);
    text(report.city, margin + 55, 76, 12, muted);
    text("COMPETÊNCIA FECHADA", width - margin, 33, 9, red, true, true);
    text(`Fechado em ${report.closedAt}`, width - margin, 53, 9, muted, false, true);

    const gap = 10;
    const cardWidth = (tableWidth - 2 * gap) / 3;
    for (const [i, [label, value]] of [
      ["Competência", report.competence],
      ["Técnicos", report.rows.length.toLocaleString("pt-BR")],
      ["Total fechado", vtClosureMoney(report.total)],
    ].entries()) {
      const x = margin + i * (cardWidth + gap);
      const highlighted = i === 2;
      rect(x, 104, cardWidth, 44, highlighted ? ink : "#eff3f7");
      text(label!, x + 11, 112, 8.5, highlighted ? "#c9d6e4" : muted, true);
      text(value!, x + 11, 125, 15, highlighted ? white : ink, true);
    }

    rect(margin, headerY, tableWidth, 24, ink);
    let x = margin;
    for (const [i, column] of columns.entries()) {
      const right = i > 1;
      text(column.label, x + (right ? column.width - 7 : 7), headerY + 7, 8.2, white, true, right);
      x += column.width;
    }
    let y = firstRowY;
    records.forEach((record, rowIndex) => {
      rect(margin, y, tableWidth, record.height, rowIndex % 2 ? "#f4f7fa" : white);
      let offset = margin;
      columns.forEach((column, i) => {
        const values = record.cells[i]!;
        const right = i > 1;
        const top = y + (record.detailsHeight - (values.length - 1) * 11 - bodySize) / 2;
        values.forEach((value, index) =>
          text(
            value,
            offset + (right ? column.width - 7 : 7),
            top + index * 11,
            bodySize,
            column.key === "total" && !record.reason.length ? "#145839" : ink,
            column.key === "total",
            right,
          ),
        );
        offset += column.width;
      });
      if (record.reason.length) {
        const top = y + record.detailsHeight;
        rect(margin + 7, top, 2, record.reason.length * 11, red);
        record.reason.forEach((value, index) =>
          text(value, margin + 14, top + index * 11, bodySize, muted),
        );
      }
      y += record.height;
    });
    rect(margin, y, tableWidth, 1, line);
    rect(margin, footerY, tableWidth, 1, line);
    text("Valores registrados no fechamento da competência.", margin, footerY + 8, 8, muted);
    text(
      `Página ${pageIndex + 1} de ${pageRows.length}`,
      width - margin,
      footerY + 8,
      8,
      muted,
      true,
      true,
    );
    return { shapes, tableBottom: y };
  });

  // Keep a normal paper footer in the PDF, but avoid large blank margins in the shareable PNG.
  const compactFooter = Math.min(footerY, Math.max(...pages.map((page) => page.tableBottom)) + 22);
  const removedSpace = footerY - compactFooter;
  const svgHeight = height - removedSpace;
  // Same logo geometry as public/technet-logo.svg, drawn without network requests.
  const radii = [29, 26, 23, 20, 17, 14, 11];
  const xmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
  const svgEscape = (value: string) =>
    value.replace(/[&<>]/g, (character) => xmlEntities[character]!);
  const svgPages = () =>
    pages.map(
      (page) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${svgHeight}" viewBox="0 0 ${width} ${svgHeight}" xml:space="preserve">${page.shapes
          .map((shape) => {
            const y = shape.y >= footerY ? shape.y - removedSpace : shape.y;
            if (shape.kind === "rect")
              return `<rect x="${shape.x}" y="${y}" width="${shape.w}" height="${shape.h}" fill="${shape.fill}"/>`;
            if (shape.kind === "logo")
              return `<g transform="translate(${shape.x} ${shape.y}) scale(${shape.scale})"><circle r="31" fill="white"/><g fill="none" stroke="${red}" stroke-width="1.8">${radii.map((r) => `<circle r="${r}"/>`).join("")}</g></g>`;
            return `<text x="${shape.x}" y="${y + shape.size}" font-family="Arial, Helvetica, sans-serif" font-size="${shape.size}" font-weight="${shape.bold ? 700 : 400}" fill="${shape.fill}">${svgEscape(shape.value)}</text>`;
          })
          .join("")}</svg>`,
    );
  const renderPdf = async () => {
    pdf.setTitle(`${VT_PAYMENT_CLOSURE_TITLE} - ${report.city} - ${report.competence}`);
    pdf.setAuthor("TechNET");
    const color = (hex: string) =>
      rgb(
        Number.parseInt(hex.slice(1, 3), 16) / 255,
        Number.parseInt(hex.slice(3, 5), 16) / 255,
        Number.parseInt(hex.slice(5, 7), 16) / 255,
      );
    for (const { shapes } of pages) {
      const page = pdf.addPage([width, height]);
      for (const shape of shapes) {
        if (shape.kind === "rect") {
          page.drawRectangle({
            x: shape.x,
            y: height - shape.y - shape.h,
            width: shape.w,
            height: shape.h,
            color: color(shape.fill),
          });
        } else if (shape.kind === "text") {
          page.drawText(pdfText(shape.value), {
            x: shape.x,
            y: height - shape.y - shape.size,
            size: shape.size,
            color: color(shape.fill),
            font: shape.bold ? bold : regular,
          });
        } else {
          for (const r of radii)
            page.drawCircle({
              x: shape.x,
              y: height - shape.y,
              size: r * shape.scale,
              borderColor: color(red),
              borderWidth: 1.8 * shape.scale,
            });
        }
      }
    }
    return pdf.save();
  };
  let pdfBytes: Promise<Uint8Array> | undefined;
  return { width, height: svgHeight, svgPages, pdfBytes: () => (pdfBytes ??= renderPdf()) };
}
