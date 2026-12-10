import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { vistoriaReportWorkbook } from "@/lib/vistoria-export";
import { vistoriaHeatData } from "@/lib/vistoria-geography";
import { parseVistoriaMatrix, readVistoriaWorkbook } from "@/lib/vistoria-import";
import { recentVistoriaPeriod, vistoriaPeriodBounds } from "@/lib/vistoria-period";
import {
  emptyVistoriaFilters,
  filterVistorias,
  groupVistoriaSupervisorEdits,
  identifyVistoriaRows,
  summarizeVistorias,
  type VistoriaRecord,
} from "@/lib/vistoria-supervisores";

const header = [
  "Data",
  "Núm. Contrato",
  "Serviço",
  "Instalador",
  "Cód. Baixa",
  "Desc. Cód. Baixa",
  "Bairro",
  "Observação Baixa",
  "Supervisor",
  "Cidade",
];
const rawHeader = [...header, "Data da Baixa", "Núm. OS"];
const record = (
  contract: string,
  code: number,
  day = "08/12/2026",
  installer = "Ana Maria",
  supervisor = "",
) => [
  day,
  contract,
  "Instalação",
  installer,
  code,
  "Motivo da baixa",
  "Centro",
  "",
  supervisor,
  "NATAL",
];

describe("Vistoria Supervisores", () => {
  it("prioriza o vínculo manual e separa as vistorias do mesmo nome por cidade", () => {
    const [entry] = parseVistoriaMatrix([header, record("A", 110)], "NATAL/PARNAMIRIM").records;
    const initial: VistoriaRecord = { ...entry!, city: "NATAL/PARNAMIRIM" };
    const complement = identifyVistoriaRows(
      [initial, { ...initial, contract: "B" }, { ...initial, city: "FORTALEZA" }],
      [],
    );
    const groups = groupVistoriaSupervisorEdits(complement);
    expect(
      groups.map(({ city, records }) => [city, records.map(({ contract }) => contract)]),
    ).toEqual([
      ["FORTALEZA", ["A"]],
      ["NATAL/PARNAMIRIM", ["A", "B"]],
    ]);
    const saved = identifyVistoriaRows(
      [
        { ...initial, supervisor: "Do arquivo", supervisor_manual: "Manual QA" },
        { ...initial, contract: "B", supervisor: "Do arquivo", supervisor_manual: null },
      ],
      [],
    );
    expect(
      saved.map(({ supervisorName, supervisorSource }) => [supervisorName, supervisorSource]),
    ).toEqual([
      ["Manual QA", "Manual"],
      ["Do arquivo", "Arquivo"],
    ]);
    expect(
      filterVistorias(saved, { ...emptyVistoriaFilters, supervisor: "MANUAL QA" }),
    ).toHaveLength(1);
    expect(summarizeVistorias(saved)).toMatchObject({ total: 2, unlinked: 0 });
  });

  it("reproduz a macro: primeiro contrato antes dos códigos e usa Data, não Data da Baixa", () => {
    const parsed = parseVistoriaMatrix(
      [
        rawHeader,
        [...record("A", 99), "09/12/2026"],
        [...record("A", 110), "09/12/2026"],
        [...record("B", 206), "10/12/2026"],
        [...record("B", 305), "10/12/2026"],
      ],
      "NATAL/PARNAMIRIM",
    );
    expect(parsed).toMatchObject({ profile: "bruto", total: 4, duplicates: 2, outsideCodes: 1 });
    expect(parsed.records).toMatchObject([
      { contract: "B", close_code: 206, work_day: "2026-12-08" },
    ]);
  });

  it("importa o histórico tratado sem confundir os dias de um contrato", () => {
    const parsed = parseVistoriaMatrix(
      [
        [...header, "Mês"],
        [...record("A", 110), "dezembro 26"],
        [...record("A", 206, "09/12/2026"), "dezembro 26"],
        [...record("A", 305), "dezembro 26"],
        [...record("B", 108, "31/02/2026"), "fevereiro 26"],
      ],
      "NATAL/PARNAMIRIM",
    );
    expect(parsed).toMatchObject({ profile: "tratado", invalid: 1, duplicates: 1 });
    expect(parsed.records.map(({ work_day, close_code }) => [work_day, close_code])).toEqual([
      ["2026-12-08", 110],
      ["2026-12-09", 206],
    ]);
  });

  it("barra a cidade errada e aceita data serial e fórmula com resultado em cache", () => {
    expect(() => parseVistoriaMatrix([rawHeader, record("A", 305)], "FORTALEZA")).toThrow(
      "não pertence",
    );
    const row: unknown[] = record("A", 305);
    row[0] = {
      formula: "B1",
      result: (Date.UTC(2026, 11, 8) - Date.UTC(1899, 11, 30)) / 86_400_000,
    };
    expect(parseVistoriaMatrix([header, row], "NATAL/PARNAMIRIM").days).toEqual(["2026-12-08"]);
  });

  it("identifica a área no bruto sem pedir seleção e une Natal e Parnamirim", () => {
    const natal = record("A", 110);
    const parnamirim = [...record("B", 206).slice(0, -1), "  parnamirim "];
    const parsed = parseVistoriaMatrix([rawHeader, natal, parnamirim]);
    expect(parsed).toMatchObject({
      profile: "bruto",
      fileCity: "NATAL/PARNAMIRIM",
      missingCity: 0,
    });
    expect(parsed.records).toHaveLength(2);
  });

  it("distingue o tratado sem Cidade e um arquivo com cidade incompleta", () => {
    const noCity = parseVistoriaMatrix([header.slice(0, -1), record("A", 110).slice(0, -1)]);
    expect(noCity).toMatchObject({ profile: "tratado", fileCity: null, missingCity: 1 });
    const incomplete = parseVistoriaMatrix([
      rawHeader,
      record("A", 110),
      [...record("B", 206).slice(0, -1), "NÃO INFORMADO"],
      [...record("C", 100).slice(0, -1), ""],
    ]);
    expect(incomplete).toMatchObject({
      fileCity: "NATAL/PARNAMIRIM",
      missingCity: 1,
      outsideCodes: 1,
    });
  });

  it("rejeita áreas diferentes e cidade que ainda não pertence ao cadastro de Vistorias", () => {
    expect(() =>
      parseVistoriaMatrix([
        rawHeader,
        record("A", 110),
        [...record("B", 206).slice(0, -1), "Fortaleza"],
      ]),
    ).toThrow("mistura áreas diferentes");
    expect(() =>
      parseVistoriaMatrix([rawHeader, [...record("C", 206).slice(0, -1), "Sobral"]]),
    ).toThrow("não cadastrada");
  });

  it("preserva o supervisor do arquivo, usa vínculo único e distingue nome ambíguo", () => {
    const parsed = parseVistoriaMatrix(
      [
        header,
        record("1", 110),
        record("2", 305, "09/12/2026", "João Mendes"),
        record("3", 110, "09/12/2026", "Ana Maria", "Supervisor do arquivo"),
      ],
      "NATAL/PARNAMIRIM",
    );
    const directory = [
      {
        login: "Z1",
        full_name: "Ana Silva Maria",
        city: "Parnamirim",
        supervisor: "Aline",
        sector: "",
      },
      {
        login: "Z2",
        full_name: "João Carlos Mendes",
        city: "Natal",
        supervisor: "Alex",
        sector: "",
      },
      {
        login: "Z3",
        full_name: "João Maria Mendes",
        city: "Natal",
        supervisor: "Bruno",
        sector: "",
      },
      {
        login: "Z4",
        full_name: "Ana Machado Maria",
        city: "Fortaleza",
        supervisor: "Outros",
        sector: "",
      },
    ];
    const rows = identifyVistoriaRows(
      parsed.records.map((row): VistoriaRecord => ({
        ...row,
        city: "NATAL/PARNAMIRIM",
      })),
      directory,
    );
    expect(rows.map((row) => row.supervisorName)).toEqual([
      "Aline",
      "Sem supervisor",
      "Supervisor do arquivo",
    ]);
    expect(summarizeVistorias(rows)).toMatchObject({ total: 3, unlinked: 1 });
    const filtered = filterVistorias(rows, {
      ...emptyVistoriaFilters,
      day: "2026-12-09",
      supervisor: "SUPERVISOR DO ARQUIVO",
    });
    expect(summarizeVistorias(filtered)).toMatchObject({
      total: 1,
      technicians: [{ label: "Ana Silva Maria", count: 1 }],
      reasons: [{ count: 1 }],
    });
  });

  it("exporta somente o recorte com datas e códigos tipados", async () => {
    const rows = identifyVistoriaRows(
      parseVistoriaMatrix(
        [header, record("1", 110), record("2", 305)],
        "NATAL/PARNAMIRIM",
      ).records.map((row): VistoriaRecord => ({ ...row, city: "NATAL/PARNAMIRIM" })),
      [],
    );
    const filtered = filterVistorias(rows, { ...emptyVistoriaFilters, reason: rows[0]!.reasonKey });
    const output = await vistoriaReportWorkbook(filtered, "08/12/2026", "Natal / Parnamirim");
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(output);
    expect(book.getWorksheet("Resumo")?.getCell("B4").value).toBe(1);
    expect(book.getWorksheet("Vistorias")?.rowCount).toBe(2);
    expect(book.getWorksheet("Vistorias")?.getCell("A2").value).toEqual(
      new Date("2026-12-08T00:00:00Z"),
    );
    expect(book.getWorksheet("Vistorias")?.getCell("J2").value).toBe(110);
  }, 45_000);

  it("usa o mesmo recorte de supervisor nos totais, nos motivos, nos meses e no mapa", () => {
    const records: VistoriaRecord[] = Array.from({ length: 9 }, (_, i) => ({
      city: "NATAL/PARNAMIRIM",
      contract: `QA-${i}`,
      installer: i < 4 ? "Ana Silva" : i < 8 ? "João Costa" : "Técnico de outra equipe",
      work_day: i < 4 ? "2026-10-07" : "2026-12-08",
      service: "Instalação",
      close_code: i < 4 ? 110 : 305,
      close_reason: i < 4 ? "Problema na tubulação" : "Rua não cabeada",
      neighborhood: i === 0 ? "CENTRO" : i < 4 ? "L NOVA" : "Lagoa Nova",
      observation: "",
      supervisor: i < 8 ? "Equipe A" : "Equipe B",
    }));
    const scoped = filterVistorias(identifyVistoriaRows(records, []), {
      ...emptyVistoriaFilters,
      supervisor: "EQUIPE A",
    });
    const summary = summarizeVistorias(scoped);
    expect(summary.total).toBe(8);
    expect(summary.technicians.map(({ count }) => count)).toEqual([4, 4]);
    expect(summary.reasons.map(({ count }) => count)).toEqual([4, 4]);
    expect(summary.months.map(({ key, count }) => [key, count])).toEqual([
      ["2026-10", 4],
      ["2026-12", 4],
    ]);
    expect(summary.peakDays.map(({ key, count }) => [key, count])).toEqual([
      ["2026-10-07", 4],
      ["2026-12-08", 4],
    ]);
    expect(vistoriaHeatData(scoped)).toMatchObject({
      mapped: 7,
      unmapped: 1,
      maximum: 7,
      regions: [{ points: [{ count: 7, label: "Lagoa Nova · Natal" }], unmapped: 1 }],
    });
  });

  it("não inventa localização e usa os bairros oficiais das quatro áreas", () => {
    const heat = vistoriaHeatData([
      { city: "FORTALEZA", neighborhood: "CENTRO" },
      { city: "NATAL/PARNAMIRIM", neighborhood: "NV PARNAMIRIM" },
      { city: "MOSSORO", neighborhood: "Abolição" },
      { city: "RECIFE", neighborhood: "BOA VIAGEM" },
      { city: "RECIFE", neighborhood: "BAIRRO NÃO CADASTRADO" },
      { city: "RECIFE", neighborhood: "" },
    ]);
    expect(heat.regions.map(({ city, mapped, unmapped }) => [city, mapped, unmapped])).toEqual([
      ["FORTALEZA", 1, 0],
      ["NATAL/PARNAMIRIM", 1, 0],
      ["MOSSORO", 1, 0],
      ["RECIFE", 1, 2],
    ]);
    for (const { points, districts } of heat.regions) {
      expect(districts).toMatch(/^M/);
      expect(
        points.every(({ x, y }) => x > 0 && y > 0 && Number.isFinite(x) && Number.isFinite(y)),
      ).toBe(true);
    }
  });

  it("calcula três competências com virada de ano e limites inclusivos por mês", () => {
    expect(recentVistoriaPeriod("2026-01")).toEqual({ from: "2025-11", through: "2026-01" });
    expect(vistoriaPeriodBounds(recentVistoriaPeriod("2026-01"))).toEqual({
      start: "2025-11-01",
      end: "2026-02-01",
    });
    expect(vistoriaPeriodBounds({ from: "2026-12", through: "2026-12" }).end).toBe("2027-01-01");
    expect(() => vistoriaPeriodBounds({ from: "2027-01", through: "2026-12" })).toThrow(
      "intervalo",
    );
  });

  const sample = process.env.VISTORIA_EXAMPLE_DIRECTORY;
  it.skipIf(!sample)(
    "reconcilia o Excel bruto e tratado fornecidos, sem copiar os dados",
    async () => {
      const parsed = await Promise.all(
        ["vistoria_Basentl.xlsx", "vistoria_como_scriptntl.xlsx"].map(async (name) => {
          const bytes = await readFile(join(sample!, name));
          return readVistoriaWorkbook(new File([new Uint8Array(bytes)], name));
        }),
      );
      expect(parsed[0]).toMatchObject({
        total: 805,
        duplicates: 294,
        outsideCodes: 504,
        fileCity: "NATAL/PARNAMIRIM",
        missingCity: 0,
      });
      expect(parsed[1]).toMatchObject({
        total: 511,
        duplicates: 0,
        outsideCodes: 504,
        fileCity: null,
        missingCity: 7,
      });
      expect(parsed[0]!.records).toEqual(parsed[1]!.records);
      expect(parsed[0]!.records.map((row) => row.close_code).sort()).toEqual([
        110, 110, 110, 110, 110, 206, 305,
      ]);
    },
  );
});
