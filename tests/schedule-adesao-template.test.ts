import { describe, expect, it } from "vitest";
import {
  adesaoTemplateRequests,
  adesaoTitle,
  matchesOperationalTitle,
  previousAdesaoTitle,
  usesAdesaoTemplate,
} from "../supabase/functions/_shared/schedule-adesao-template";
import {
  officialMonthTitle,
  parseOfficialMonthTab,
} from "../supabase/functions/_shared/schedule-google-source";
import type { Payload } from "../supabase/functions/_shared/schedule-operational";

const template = {
  sheetId: 988180022,
  index: 46,
  columns: 41,
  header: [
    "Login",
    "Nome",
    "Área",
    ...Array.from({ length: 33 }, (_, i) => i + 1),
    "Plantão",
    "Folgas",
    "Férias",
    "Dias Trabalhados",
    "Folga fixa",
  ],
};
function fixture(start = "2027-01-01", days = 31): Payload {
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10),
  );
  return {
    dates,
    codes: ["M. 1", "Folga"],
    people: [
      {
        name: "PESSOA TESTE",
        login: "00042",
        jobTitle: "Natal",
        fixedRest: "Terça",
        assignments: Object.fromEntries(dates.map((date, i) => [date, i % 2 ? "Folga" : "M. 1"])),
      },
    ],
  };
}
const build = (payload = fixture(), month = "2027-01") =>
  adesaoTemplateRequests(template, 55, month, payload);

describe("criação de aba oficial no padrão RN Adesão", () => {
  it("limita o novo padrão a Natal/Adesão e mantém vínculos antigos", () => {
    const old = officialMonthTitle("adesao-servico", "2027-01");
    expect(usesAdesaoTemplate("natal", "adesao-servico")).toBe(true);
    expect(usesAdesaoTemplate("natal", "controle-operacional")).toBe(false);
    expect(usesAdesaoTemplate("fortaleza", "adesao-servico")).toBe(false);
    expect(adesaoTitle("2027-01-01")).toBe("Janeiro 27 Adesão-Serviço");
    expect(previousAdesaoTitle("2027-01-01")).toBe("Dezembro 26 Adesão-Serviço");
    expect(matchesOperationalTitle("natal", "adesao-servico", "2027-01", old, old)).toBe(true);
    expect(
      matchesOperationalTitle("natal", "adesao-servico", "2027-01", adesaoTitle("2027-01"), old),
    ).toBe(true);
    expect(
      matchesOperationalTitle("natal", "adesao-servico", "2027-01", adesaoTitle("2027-02"), old),
    ).toBe(false);
  });

  it("duplica em um único lote que só escreve no novo ID", () => {
    const requests = build();
    expect(requests[0]).toEqual({
      duplicateSheet: {
        sourceSheetId: 988180022,
        insertSheetIndex: 47,
        newSheetId: 55,
        newSheetName: "Janeiro 27 Adesão-Serviço",
      },
    });
    expect(JSON.stringify(requests.slice(1))).not.toContain("988180022");
    expect(requests[1]).toEqual({
      deleteDimension: {
        range: { sheetId: 55, dimension: "COLUMNS", startIndex: 34, endIndex: 36 },
      },
    });
    expect(requests[2]).toEqual({
      updateCells: { range: { sheetId: 55 }, fields: "userEnteredValue,note" },
    });
    expect(requests.some((r) => "setDataValidation" in r)).toBe(true);
    expect(requests.filter((r) => "addConditionalFormatRule" in r)).toHaveLength(4);
  });

  it("preserva os dados da prévia e relê a aba com o parser usado na sincronização", () => {
    const payload = fixture();
    const data = build(payload)
      .map((x) => x.updateCells)
      .find((x) => (x as { rows?: unknown })?.rows) as {
      rows: { values: { userEnteredValue?: { stringValue?: string; formulaValue?: string } }[] }[];
    };
    const rows = data.rows.map((r) =>
      r.values.map(
        (c) => c.userEnteredValue?.stringValue ?? c.userEnteredValue?.formulaValue ?? "",
      ),
    );
    expect(rows[0]?.slice(0, 5)).toEqual(["Mês-ano:", "01/01/2027", "", "sex.", "sáb."]);
    expect(rows[1]?.slice(-5)).toEqual(template.header.slice(-5));
    expect(rows[2]?.slice(0, 4)).toEqual(["00042", "PESSOA TESTE", "Natal", "M. 1"]);
    expect(rows[2]?.[34]).toContain('D3="M. 1"');
    expect(rows[2]?.[35]).toBe('=COUNTIF(D3:AH3;"Folga")');
    expect(parseOfficialMonthTab(rows, payload, payload, "2027-01").payload.people).toEqual(
      payload.people,
    );
  });

  it("redimensiona fevereiro, mantém dias extras da própria prévia e rejeita outro layout", () => {
    expect(build(fixture("2027-02-01", 28), "2027-02")[1]).toHaveProperty("deleteDimension");
    expect(build(fixture("2027-01-01", 35))[1]).toHaveProperty("insertDimension");
    expect(() =>
      adesaoTemplateRequests(
        { ...template, header: ["Login", "Nome", "Função"] },
        55,
        "2027-01",
        fixture(),
      ),
    ).toThrow(/modelo/);
    expect(() => build(fixture("2026-12-01"), "2027-01")).toThrow(/Calendário/);
  });
});
