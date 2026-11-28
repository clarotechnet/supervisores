import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VtPaymentClosureActions } from "@/components/quality/VtPaymentClosureActions";
import { vtDefaultPaymentRules, vtSeconds, type VtPayment } from "@/lib/vt-revisitas";
import { vtPaymentClosure, type VtPaymentClosureSource } from "@/lib/vt-payment-closure";
import { buildVtPaymentClosureVisual } from "@/lib/vt-payment-closure-visual";
import { buildVtPaymentClosureWorkbook } from "@/lib/vt-payment-closure-xlsx";

function payment(technician: string, fields: Partial<VtPayment> = {}): VtPayment {
  return {
    technician,
    login: "0001",
    productive: 140,
    revisits: 6,
    days: 25,
    entry: 29700,
    base: 30000,
    discount: 12000,
    bonus: 0,
    total: 18000,
    ...fields,
  };
}

const source: VtPaymentClosureSource = {
  city: "fortaleza",
  period: "2026-11-01",
  closed_at: "2026-11-28T13:15:00.000Z",
  snapshot: {
    rules: vtDefaultPaymentRules("fortaleza"),
    payments: [
      payment("Técnico B", { login: "0002", bonus: 20000, total: 38000 }),
      payment("Técnica A"),
    ],
  },
};

describe("exportação do fechamento de pagamentos VT", () => {
  it("só oferece exportação de um fechamento já salvo", () => {
    const open = { ...source, closed_at: null };
    expect(vtPaymentClosure(open)).toBeNull();
    expect(vtPaymentClosure({ ...source, snapshot: null })).toBeNull();
    expect(renderToStaticMarkup(<VtPaymentClosureActions period={open} />)).not.toContain(
      "Exportar fechamento",
    );
    const closed = renderToStaticMarkup(<VtPaymentClosureActions period={source} />);
    expect(closed).toContain("Exportar fechamento");
    expect(closed).toContain("Imagem PNG");
    expect(closed).toContain("PDF");
    expect(closed).toContain("Excel (.xlsx)");
  });

  it("oculta o bônus sem alterar valores gravados ou a ordem do snapshot", () => {
    const report = vtPaymentClosure(source)!;
    expect(report.competence).toBe("11/2026");
    expect(report.file).toBe("technet-fechamento-pagamento-revisitas-vt-fortaleza-2026-11");
    expect(report.total).toBe(56000);
    expect(report.rows.map((row) => row.total)).toEqual([18000, 38000]);
    expect(report.rows.every((row) => !("bonus" in row))).toBe(true);
    expect(source.snapshot?.payments[0]).toMatchObject({
      technician: "Técnico B",
      bonus: 20000,
      total: 38000,
    });
  });

  it("exporta o Excel formatado com valores numéricos, horário e sem a coluna Bônus", async () => {
    const report = vtPaymentClosure({ ...source, city: "natal" })!;
    const workbook = new ExcelJS.Workbook();
    const generated = await buildVtPaymentClosureWorkbook(report);
    await workbook.xlsx.load(await generated.xlsx.writeBuffer());
    const sheet = workbook.getWorksheet("Fechamento")!;
    expect(sheet.getRow(7).values).toEqual([
      undefined,
      "Técnico",
      "Login",
      "O.S. produtivas",
      "Revisitas",
      "Dias",
      "Média de entrada",
      "Base",
      "Desconto",
      "Pagamento final",
    ]);
    expect(sheet.getCell("A2").value).toBe("Fechamento Pagamento Revisitas VT");
    expect(sheet.getCell("A3").value).toBe("Natal / Parnamirim");
    expect(sheet.getCell("B8").value).toBe("0001");
    expect(vtSeconds(sheet.getCell("F8").value)).toBe(29700);
    expect(sheet.getCell("I5").value).toBe(560);
    expect(sheet.getCell("I5").numFmt).toBe('"R$" #,##0.00');
    expect(sheet.getCell("I9").value).toBe(380);
    expect(sheet.autoFilter).toBe("A7:I9");
  });

  it("pagina o PDF e a imagem sem omitir técnicos, horários ou o resumo", async () => {
    const report = vtPaymentClosure({
      ...source,
      snapshot: {
        rules: vtDefaultPaymentRules("fortaleza"),
        payments: Array.from({ length: 28 }, (_, i) =>
          payment(`Técnico fictício ${String(i + 1).padStart(2, "0")}`),
        ),
      },
    })!;
    const visual = await buildVtPaymentClosureVisual(report);
    const svg = visual.svgPages();
    const pdf = await PDFDocument.load(await visual.pdfBytes());
    expect(pdf.getTitle()).toBe("Fechamento Pagamento Revisitas VT - Fortaleza - 11/2026");
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(svg).toHaveLength(pdf.getPageCount());
    expect(
      svg.every(
        (page) =>
          page.includes("TechNET".toUpperCase()) &&
          page.includes("Fechamento Pagamento Revisitas VT") &&
          page.includes("Pagamento final") &&
          !page.includes("Bônus"),
      ),
    ).toBe(true);
    expect(svg.join("")).toContain("Técnico fictício 28");
    expect(svg.join("")).toContain("08:15:00");
    expect(svg.join("")).toContain("Página 2 de 2");
  });
});

const qaDirectory = process.env["VT_PAYMENT_CLOSURE_QA_DIR"];
it.skipIf(!qaDirectory)(
  "gera artefatos de validação do fechamento com dados fictícios",
  async () => {
    const names = [
      "Ana Exemplo de Validação",
      "Bruno Modelo de Conferência",
      "Cláudia Dados de Demonstração",
      "Diego Exemplo de Exportação",
      "Elisa Modelo de Conferência",
      "Fábio Dados Fictícios",
      "Gabriela Exemplo de Revisitas",
      "Henrique Teste de Pagamento",
    ];
    const payments = names.map((name, i) => {
      const days = 25 - i;
      const base = 1200 * days;
      const revisits = (i + 2) % 7;
      const discount = revisits >= 5 ? revisits * 2000 : 0;
      return payment(name, {
        login: `TESTE${String(i + 1).padStart(2, "0")}`,
        productive: 148 - i * 7,
        revisits,
        days,
        entry: 28175 + 363 * i,
        base,
        discount,
        total: base - discount,
      });
    });
    const closure = vtPaymentClosure({
      ...source,
      snapshot: {
        rules: vtDefaultPaymentRules("fortaleza"),
        payments,
      },
    })!;
    const report = { ...closure, city: "Fortaleza - exemplo com dados fictícios" };
    const visual = await buildVtPaymentClosureVisual(report);
    const workbook = await buildVtPaymentClosureWorkbook(report);
    const sample = `${report.file}-exemplo`;
    await Promise.all([
      writeFile(join(qaDirectory!, `${sample}.pdf`), await visual.pdfBytes()),
      writeFile(join(qaDirectory!, `${sample}.svg`), visual.svgPages()[0]!),
      writeFile(
        join(qaDirectory!, `${sample}.xlsx`),
        new Uint8Array(await workbook.xlsx.writeBuffer()),
      ),
    ]);
  },
);
