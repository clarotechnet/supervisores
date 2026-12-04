import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VtPaymentClosureActions } from "@/components/quality/VtPaymentClosureActions";
import { VT_CITIES, vtDefaultPaymentRules, vtSeconds, type VtPayment } from "@/lib/vt-revisitas";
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

  it("oculta o bônus em Fortaleza sem alterar valores gravados ou a ordem do snapshot", () => {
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

  it("exporta o valor manual do fechamento sem identificar quem o editou", async () => {
    const editorName = "Administradora Interna QA";
    const closed = {
      ...source,
      payment_adjustments: {
        "0001": {
          mode: "amount",
          cents: 18550,
          editorName,
          editedBy: "uid-qa",
          editedAt: "2026-11-28",
        },
      },
      snapshot: {
        rules: vtDefaultPaymentRules("fortaleza"),
        payments: [payment("Técnica A", { total: 18550 })],
      },
    };
    const report = vtPaymentClosure(closed)!;
    expect(report.total).toBe(18550);
    expect(report.rows[0]).toMatchObject({ total: 18550, base: 30000, discount: 12000 });
    expect(JSON.stringify(report)).not.toMatch(/Administradora Interna QA|uid-qa|editorName/);
    const generated = await buildVtPaymentClosureWorkbook(report);
    const sheet = generated.getWorksheet("Fechamento")!;
    expect(sheet.getCell("I8").value).toBe(185.5);
    expect(
      JSON.stringify(sheet.getRows(1, sheet.rowCount)?.map((row) => row.values)),
    ).not.toContain(editorName);
    const pages = (await buildVtPaymentClosureVisual(report)).svgPages().join("");
    expect(pages).toMatch(/R\$\s185,50/);
    expect(pages).not.toMatch(/Administradora Interna QA|uid-qa|Editado por/);
  });

  it("exporta o Excel formatado com valores numéricos, horário e sem a coluna Bônus", async () => {
    const report = vtPaymentClosure(source)!;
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
    expect(sheet.getCell("A3").value).toBe("Fortaleza");
    expect(sheet.getCell("B8").value).toBe("0001");
    expect(vtSeconds(sheet.getCell("F8").value)).toBe(29700);
    expect(sheet.getCell("I5").value).toBe(560);
    expect(sheet.getCell("I5").numFmt).toBe('"R$" #,##0.00');
    expect(sheet.getCell("I9").value).toBe(380);
    expect(sheet.autoFilter).toBe("A7:I9");
  });

  it("mostra o bônus salvo em Natal / Parnamirim no Excel e no layout de PDF e PNG", async () => {
    const report = vtPaymentClosure({ ...source, city: "natal" })!;
    expect(report.city).toBe("Natal / Parnamirim");
    expect(report.rows.map(({ bonus, total }) => [bonus, total])).toEqual([
      [0, 18000],
      [20000, 38000],
    ]);
    expect(report.total).toBe(56000);

    const workbook = new ExcelJS.Workbook();
    const generated = await buildVtPaymentClosureWorkbook(report);
    await workbook.xlsx.load(await generated.xlsx.writeBuffer());
    const sheet = workbook.getWorksheet("Fechamento")!;
    expect(sheet.getCell("I7").value).toBe("Bônus");
    expect(sheet.getCell("I8").value).toBe(0);
    expect(sheet.getCell("I9").value).toBe(200);
    expect(sheet.getCell("I9").numFmt).toBe('"R$" #,##0.00');
    expect(sheet.getCell("J7").value).toBe("Pagamento final");
    expect(sheet.getCell("J9").value).toBe(380);
    expect(sheet.getCell("J5").value).toBe(560);
    expect(sheet.autoFilter).toBe("A7:J9");

    const visual = await buildVtPaymentClosureVisual(report);
    expect(visual.svgPages()[0]).toMatch(/>Bônus<.*>R\$\s200,00</);
    const pdf = await PDFDocument.load(await visual.pdfBytes());
    expect(pdf.getTitle()).toBe("Fechamento Pagamento Revisitas VT - Natal / Parnamirim - 11/2026");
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

  it.each(["fortaleza", "natal"] as const)(
    "exporta zero e motivo do fechamento de %s",
    async (city) => {
      const reason = "Férias & licença registradas para esta competência.";
      const report = vtPaymentClosure({
        ...source,
        city,
        snapshot: {
          rules: vtDefaultPaymentRules(city),
          payments: [
            payment("Técnica A", { days: 1, base: 1200, total: 0, nonPaymentReason: reason }),
            payment("Técnico B"),
          ],
        },
      })!;
      expect(report.total).toBe(18000);
      expect(report.rows[0]).toMatchObject({ total: 0, base: 1200, nonPaymentReason: reason });
      expect(report.rows[1]).not.toHaveProperty("nonPaymentReason");

      const workbook = new ExcelJS.Workbook();
      const generated = await buildVtPaymentClosureWorkbook(report);
      await workbook.xlsx.load(await generated.xlsx.writeBuffer());
      const sheet = workbook.getWorksheet("Fechamento")!;
      const totalColumn = city === "natal" ? 10 : 9;
      expect(sheet.getCell(5, totalColumn).value).toBe(180);
      expect(sheet.getCell(8, totalColumn).value).toBe(0);
      expect(sheet.getCell(7, totalColumn + 1).value).toBe("Motivo do não pagamento");
      expect(sheet.getCell(8, totalColumn + 1).value).toBe(reason);
      expect(sheet.getCell(8, totalColumn + 1).alignment.wrapText).toBe(true);
      expect(sheet.getCell(9, totalColumn + 1).value).toBeNull();

      const visual = await buildVtPaymentClosureVisual(report);
      const svg = visual.svgPages()[0]!;
      expect(svg).toContain(
        "Sem pagamento: Férias &amp; licença registradas para esta competência.",
      );
      expect(svg).toMatch(/>R\$\s0,00</);
      expect(svg.includes(">Bônus<")).toBe(city === "natal");
      expect((await PDFDocument.load(await visual.pdfBytes())).getPageCount()).toBe(1);
    },
  );
});

const qaDirectory = process.env["VT_PAYMENT_CLOSURE_QA_DIR"];
const qaCity = process.env["VT_PAYMENT_CLOSURE_QA_CITY"] === "natal" ? "natal" : "fortaleza";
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
    const rules = vtDefaultPaymentRules(qaCity);
    const payments = names.map((name, i) => {
      const days = 25 - i;
      const base = 1200 * days;
      const revisits = (i + 2) % 7;
      const discount = revisits >= 5 ? revisits * 2000 : 0;
      const productive = 148 - i * 7;
      const entry = 28175 + 363 * i;
      const bonus =
        productive >= rules.bonusOrders && entry <= rules.entryLimit ? rules.bonusCents : 0;
      return payment(name, {
        login: `TESTE${String(i + 1).padStart(2, "0")}`,
        productive,
        revisits,
        days,
        entry,
        base,
        discount,
        bonus,
        total: i === 1 ? 0 : base - discount + bonus,
        ...(i === 1 && {
          nonPaymentReason:
            "Férias durante a competência. Sem pagamento de revisitas neste fechamento.",
        }),
      });
    });
    const closure = vtPaymentClosure({
      ...source,
      city: qaCity,
      snapshot: {
        rules,
        payments,
      },
    })!;
    const report = { ...closure, city: `${VT_CITIES[qaCity]} - exemplo com dados fictícios` };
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
