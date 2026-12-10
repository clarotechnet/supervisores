import { describe, expect, it } from "vitest";
import {
  parseSlaTarget,
  slaLogBreakdown,
  slaLogCodeOptions,
  slaMonthlyBreakdowns,
  slaMonthlyOutsideTarget,
} from "../src/lib/sla-breakdowns";
import { calc, groupRows, normalizeSlaRows } from "../src/lib/sla-math";

const detailed = (
  id: string,
  date: string,
  codes: number[],
  values: Record<string, unknown> = {},
) => ({
  NM_INDICADOR_NEGOCIO_BI: "Sla Garantia Total",
  DT_NOTA: date,
  NR_CONTRATO: id,
  NR_ORDEM_SERVICO: `OS-${id}`,
  MUNICIPIO: "Natal",
  UF: "RN",
  CD_LOGIN_TECNICO: "Z1",
  DSC_TIPO_OS: "VISITA TÉCNICA",
  NM_TIPO_FECHAMENTO_SOLIC_BI: "EXECUTADA",
  DSC_QUALIFICADOR_OS: codes.length ? "SEM PADRAO" : "COM PADRAO",
  QTD_ATEND_PADRAO: Number(!codes.length),
  QT_LOG_VISITA: codes.length,
  LIST_NR_ORDEM_SERVICO_OFENSOR: codes.map((_, i) => `${id}-${i}`).join(","),
  LIST_COD_BX_OS_OFENSOR: codes.join(","),
  ...values,
});
const consolidated = (id: string, codes: number, values: Record<string, unknown> = {}) => ({
  DAT_NOTA: "01/10/2026",
  DAT_BAIXA: "01/09/2026",
  NUM_CONTA: id,
  COD_OS: `OS-${id}`,
  DSC_MUNICIPIO_BI: "Natal",
  COD_LOGIN_TECNICO: "Z1",
  DSC_TIPO_ORDEM_SERVICO: "VISITA TÉCNICA",
  DSC_QUALIFICADOR_OS: codes ? "SEM PADRAO" : "COM PADRAO",
  QTD_OS_ATEND_PADRAO: Number(!codes),
  QTD_LOG_OS_VT: codes,
  QTD_TAREFAS: 3,
  ...values,
});

describe("detalhamentos do SLA Garantia", () => {
  it("preserva campos disponíveis nas duas fontes sem inventar dados ausentes", () => {
    const raw = [
      detailed("1", "01/10/2026", [], { Migração: 0, Tecnologia: "GPON", Produto: "TV" }),
      detailed("2", "01/10/2026", [], { Tecnologia: "NULL", FLAG_MIGRACAO: "" }),
    ];
    const [a, b] = normalizeSlaRows(raw).records;
    expect(a).toMatchObject({ migration: "0", technology: "GPON", product: "TV" });
    expect(b).not.toHaveProperty("technology");
    expect(b).not.toHaveProperty("migration");
    expect(
      normalizeSlaRows([
        consolidated("1", 0, {
          FLAG_MIGRACAO: true,
          NM_TECNOLOGIA: "HFC",
          PARCEIRA: "Parceira QA",
        }),
      ]).records[0],
    ).toMatchObject({ migration: "true", technology: "HFC", company: "Parceira QA" });
  });

  it("recalcula o percentual de cada período e deixa lacunas sem classificação", () => {
    const raw = normalizeSlaRows([
      detailed("1", "01/10/2026", [], { FLAG_MIGRACAO: 0, TECNOLOGIA: "GPON", SEGMENTACAO: "TV" }),
      detailed("2", "01/10/2026", [517, 540], {
        FLAG_MIGRACAO: "não",
        TECNOLOGIA: "GPON",
        SEGMENTACAO: "TV",
      }),
      detailed("3", "01/11/2026", [], {
        FLAG_MIGRACAO: "SIM",
        TECNOLOGIA: "HÍBRIDA",
        SEGMENTACAO: "Virtua",
      }),
      detailed("4", "01/12/2026", [], { FLAG_MIGRACAO: "n/a", SEGMENTACAO: "Residencial" }),
    ]).records;
    const groups = groupRows(raw);
    const data = slaMonthlyBreakdowns(groups, "attendance");
    expect(data.months).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(data.unclassified).toEqual({ migration: 1, technology: 1, product: 1 });
    expect(data.product[0]?.points.map((row) => row.metric?.sla ?? null)).toEqual([25, null, null]);
    expect(data.migration[1]?.points.map((row) => row.metric?.sla ?? null)).toEqual([
      null,
      100,
      null,
    ]);
    expect(data.technology[2]?.points[1]?.metric?.sla).toBe(100);
    expect(calc(groups, "attendance").sla).toBe(50);
  });

  it("mantém a validação de duplicados independente dos campos de gráfico", () => {
    const attendance = detailed("1", "01/10/2026", [], { TECNOLOGIA: "GPON" });
    const data = normalizeSlaRows([attendance, { ...attendance, TECNOLOGIA: "HFC" }]);
    expect(data.stats.duplicates).toBe(1);
    expect(data.records).toHaveLength(1);
    expect(data.records[0]?.technology).toBe("GPON");
    expect(() => normalizeSlaRows([attendance, { ...attendance, CODIGO_BAIXA: "123" }])).toThrow(
      "registros conflitantes",
    );
  });

  it("respeita o modo de tarefas e não duplica um atendimento com tecnologia conflitante", () => {
    const consolidatedRows = normalizeSlaRows([
      consolidated("1", 0, { TECNOLOGIA: "GPON", QTD_TAREFAS: 2 }),
      consolidated("2", 2, { TECNOLOGIA: "GPON" }),
    ]).records;
    const data = slaMonthlyBreakdowns(groupRows(consolidatedRows), "tasks");
    expect(data.technology[0]?.points[0]?.metric).toMatchObject({ total: 5, logs: 6 });
    expect(data.technology[0]?.points[0]?.metric?.sla).toBeCloseTo((2 / 11) * 100);
    const conflicting = normalizeSlaRows([
      detailed("1", "01/10/2026", [], { TECNOLOGIA: "GPON" }),
      detailed("1", "01/10/2026", [], { TECNOLOGIA: "HFC", NR_ORDEM_SERVICO: "other" }),
    ]).records;
    const mixed = slaMonthlyBreakdowns(groupRows(conflicting), "attendance");
    expect(mixed.unclassified.technology).toBe(1);
    expect(mixed.technology.every((line) => line.points[0]?.metric === null)).toBe(true);
  });

  it("calcula a participação em logs e mantém os códigos baixos fora apenas do filtro", () => {
    const rows = normalizeSlaRows([
      detailed("1", "01/10/2026", [39]),
      detailed("2", "01/10/2026", [537]),
      detailed("3", "01/10/2026", [537, 555]),
      detailed("4", "01/10/2026", []),
    ]).records;
    const groups = groupRows(rows);
    expect(slaLogCodeOptions(groups)).toEqual(["537", "555"]);
    expect(
      slaLogBreakdown(groups).map(({ quantity, total, share }) => [quantity, total, share]),
    ).toEqual([
      [1, 2, 50],
      [2, 2, 50],
    ]);
    const selection = slaLogBreakdown(groups, "537");
    expect(selection.map(({ total }) => total)).toEqual([1, 2]);
    expect(selection[0]?.share).toBeCloseTo(100 / 3);
    expect(slaLogBreakdown(groups, "39")).toEqual([]);
    expect(calc(groups).logs).toBe(4);
    const con = groupRows(
      normalizeSlaRows([
        consolidated("5", 3, { COD_BAIXA_OFENSOR: "39", DSC_LISTA_BAIXA_OS_OFENSORA: 39.537 }),
      ]).records,
    );
    expect(slaLogCodeOptions(con)).toEqual(["39"]);
    expect(slaLogBreakdown(con, "39")[0]?.total).toBe(3);
  });

  it("distingue 0% fora da meta de um mês sem parceira identificada", () => {
    const rows = normalizeSlaRows([
      detailed("1", "01/10/2026", [], { NM_EMPRESA_EXECUCAO: "A" }),
      detailed("2", "01/10/2026", [537], {
        MUNICIPIO: "Fortaleza",
        UF: "CE",
        NM_EMPRESA_EXECUCAO: "B",
        CD_LOGIN_TECNICO: "Z2, Z2",
      }),
      detailed("3", "01/11/2026", [], { CD_LOGIN_TECNICO: "Z1" }),
    ]).records;
    const data = slaMonthlyOutsideTarget(rows, ["2026-10", "2026-11"], "attendance", 100);
    expect(data.map(({ points }) => points.map(({ percent }) => percent))).toEqual([
      [50, 0],
      [50, null],
      [50, 0],
    ]);
    expect(data[2]?.points[0]).toMatchObject({ total: 2, outside: 1 });
    expect(parseSlaTarget("95,5")).toBe(95.5);
    for (const invalid of ["", "0", "100,01", "96%", "-5", "abc"])
      expect(parseSlaTarget(invalid)).toBeNull();
  });
});
