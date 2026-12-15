import { describe, expect, it } from "vitest";
import {
  sectorProfile,
  sectorTemplateRequests,
} from "../supabase/functions/_shared/schedule-sector-template.ts";
import {
  CITY_FRONTS,
  columnA1,
  officialMonthTitle,
  parseOfficialMonthTab,
} from "../supabase/functions/_shared/schedule-google-source.ts";
import type { Payload } from "../supabase/functions/_shared/schedule-operational.ts";
import models from "./fixtures/schedule-sector-headers.json";

const dates = Array.from({ length: 35 }, (_, i) =>
  new Date(Date.UTC(2027, 0, i)).toISOString().slice(0, 10),
);
const p: Payload = {
  dates,
  codes: ["Folga", "M. 1", "M. 2", "T. 1", "AT"],
  people: [
    {
      name: "Pessoa Fictícia",
      login: "00015",
      jobTitle: "Técnico",
      fixedRest: "Terça",
      assignments: Object.fromEntries(dates.map((day, i) => [day, i % 2 ? "Folga" : "M. 1"])),
    },
  ],
};
const scopes = Object.entries(CITY_FRONTS).flatMap(([city, sectors]) =>
  sectors
    .filter((s) => !["adesao-servico", "controle-operacional"].includes(s))
    .map((s) => [city, s] as const),
);
type Value = { stringValue?: string; numberValue?: number; formulaValue?: string };
const readRows = (requests: Record<string, unknown>[]) => {
  const { rows } = requests.find((r) => "updateCells" in r && "rows" in (r.updateCells as object))!
    .updateCells as { rows: { values: { userEnteredValue?: Value }[] }[] };
  return rows.map((row) => row.values.map((cell) => cell.userEnteredValue ?? {}));
};
const calendarDate = (day: string) => (Date.parse(day) - Date.UTC(1899, 11, 30)) / 86400000;

describe("formatação mensal das escalas 5x2 por setor", () => {
  it.each(scopes)("cria e relê sem mudar o planejamento: %s/%s", (city, sector) => {
    const profile = sectorProfile(city, sector)!;
    const model = models.find((m) => m.sheetId === profile.model)!;
    const title = officialMonthTitle(sector, "2027-01");
    const result = sectorTemplateRequests(model, profile, 99, "2027-01", title, p);
    expect(result[0]).toEqual({
      duplicateSheet: {
        sourceSheetId: model.sheetId,
        newSheetId: 99,
        newSheetName: title,
        insertSheetIndex: model.index + 1,
      },
    });
    expect(result.filter((r) => "deleteConditionalFormatRule" in r)).toHaveLength(
      model.conditionalRules,
    );
    expect(result.some((r) => "setDataValidation" in r)).toBe(true);
    expect(result.some((r) => "addConditionalFormatRule" in r)).toBe(true);
    expect(result.some((r) => "addSheet" in r)).toBe(false);
    const rows = readRows(result);
    expect(rows[0]?.[1]).toEqual({ numberValue: calendarDate("2027-01-01") });
    // Jan starts in the middle of this saved preview (31/12 through 03/02).
    // Assert the exact formulas, then round-trip their values as read by the Sheets API.
    dates.forEach((_, i) => {
      expect(rows[0]?.[i + 3]?.formulaValue).toBe(i === 0 ? "=B1-1" : `=${columnA1(i + 2)}1+1`);
      expect(rows[1]?.[i + 3]?.formulaValue).toBe(`=DAY(${columnA1(i + 3)}1)`);
    });
    if (city !== "natal" || sector !== "vt") {
      const morning = city === "natal" && sector === "desconexao";
      expect(rows[3]?.[1]?.stringValue).toBe("Validação");
      expect(rows[3]?.[2]?.stringValue).toBe(morning ? "M. 1 + M. 2" : "M. 1");
      expect(rows[3]?.slice(3).map((cell) => cell.formulaValue)).toEqual(
        dates.map((_, i) => {
          const col = columnA1(i + 3);
          const range = `${col}$3:${col}$3`;
          return `=COUNTIF(${range};"M. 1")` + (morning ? `+COUNTIF(${range};"M. 2")` : "");
        }),
      );
    }
    expect(result).toContainEqual({
      updateDimensionProperties: {
        range: {
          sheetId: 99,
          dimension: "ROWS",
          startIndex: 3,
          endIndex: city === "natal" && sector === "vt" ? 12 : 4,
        },
        properties: { hiddenByUser: false },
        fields: "hiddenByUser",
      },
    });
    const values = rows.map((row, rowIndex) =>
      row.map((cell, i) => {
        const d = dates[i - 3];
        if (d && rowIndex === 0) return calendarDate(d);
        if (d && rowIndex === 1) return Number(d.slice(8));
        return cell.stringValue ?? cell.numberValue ?? "";
      }),
    );
    const roundtrip = parseOfficialMonthTab(values, p, p, "2027-01");
    expect(roundtrip.changes).toEqual([]);
    expect(roundtrip.payload.people[0]).toEqual(p.people[0]);
    const headers = values[1]!;
    if (sector === "vt")
      expect(headers.slice(-6)).toEqual([
        "Folgas",
        "Férias",
        "Manhã",
        "Tarde",
        "Total",
        "Folga fixa",
      ]);
    if (sector === "desconexao") expect(headers).not.toContain("Plantão");
    const workIndex = headers.indexOf("Dias Trabalhados");
    if (workIndex !== -1 && sector === "desconexao" && city !== "natal")
      expect(rows[2]![workIndex]!.formulaValue).toContain("/2");
  });

  const januaryDates = dates.filter((date) => date.startsWith("2027-01-"));
  const jan: Payload = {
    ...p,
    dates: januaryDates,
    people: [
      { ...p.people[0]!, name: "Pessoa A", jobTitle: "2" },
      { ...p.people[0]!, name: "Pessoa B", login: "00016", jobTitle: "0" },
    ].map((person) => ({
      ...person,
      assignments: Object.fromEntries(januaryDates.map((d, i) => [d, i % 2 ? "M. 2" : "M. 1"])),
    })),
  };
  const januaryRequests = (sector: "vt" | "desconexao") => {
    const profile = sectorProfile("natal", sector)!;
    return sectorTemplateRequests(
      models.find((m) => m.sheetId === profile.model)!,
      profile,
      97,
      "2027-01",
      officialMonthTitle(sector, "2027-01"),
      jan,
      "pt_BR",
      ["01-06"],
    );
  };

  it("VT mantém Plantões numéricos e reconstrói a cobertura de manhã/tarde", () => {
    const requests = januaryRequests("vt");
    const rows = readRows(requests);
    expect(rows[0]?.[3]?.formulaValue).toBe("=B1");
    expect(rows[1]?.[2]?.stringValue).toBe("Plantões");
    expect(rows[1]?.[33]?.formulaValue).toBe("=DAY(AH1)");
    expect(rows[2]?.[2]).toEqual({ numberValue: 2 });
    expect(rows[3]?.[2]).toEqual({ numberValue: 0 });
    expect(rows[2]?.[4]?.stringValue).toBe("M. 2");
    expect(rows[4]?.[0]?.stringValue).toBe("Turno");
    expect(rows[4]?.[3]?.formulaValue).toBe("=COUNTIF(D$3:D$4;$C5)");
    expect(rows[11]?.[2]?.stringValue).toBe("T. 4");
    expect(rows[11]?.[33]?.formulaValue).toBe("=COUNTIF(AH$3:AH$4;$C12)");
    expect(rows[12]?.[0]?.stringValue).toBe("Total");
    expect(rows[12]?.[33]?.formulaValue).toBe("=SUM(AH5:AH12)");
    expect(JSON.stringify(rows)).not.toContain("#REF!");
  });

  it("Desconexão conta M. 1 e M. 2 na validação sem alterar Dias Trabalhados", () => {
    const rows = readRows(januaryRequests("desconexao"));
    expect(rows[1]?.[2]?.stringValue).toBe("Função");
    expect(rows[2]?.[2]).toEqual({ stringValue: "2" });
    expect(rows[1]?.[36]?.stringValue).toBe("Dias Trabalhados");
    expect(rows[2]?.[36]?.formulaValue).toBe('=COUNTIF(D3:AH3;"M. 1")');
    expect(rows[4]?.[1]?.stringValue).toBe("Validação");
    expect(rows[4]?.[3]?.formulaValue).toBe('=COUNTIF(D$3:D$4;"M. 1")+COUNTIF(D$3:D$4;"M. 2")');
    expect(rows[4]?.[33]?.formulaValue).toBe(
      '=COUNTIF(AH$3:AH$4;"M. 1")+COUNTIF(AH$3:AH$4;"M. 2")',
    );
  });

  it("Recife exibe Função e Validação sem perder os cálculos e as cores da Instalação", () => {
    const profile = sectorProfile("recife", "instalacao")!;
    const model = models.find((m) => m.sheetId === profile.model)!;
    const requests = sectorTemplateRequests({
      ...model,
      columnGroups: [
        { range: { dimension: "COLUMNS", startIndex: 2, endIndex: 3 }, depth: 1, collapsed: true },
        { range: { dimension: "COLUMNS", startIndex: 37, endIndex: 40 }, depth: 1, collapsed: true },
      ],
    }, profile, 97, "2027-01", "Janeiro 27 Instalação", jan);
    expect(requests.filter((r) => r.updateDimensionGroup)).toEqual([{
      updateDimensionGroup: {
        dimensionGroup: {
          range: { sheetId: 97, dimension: "COLUMNS", startIndex: 2, endIndex: 3 },
          depth: 1,
          collapsed: false,
        },
        fields: "collapsed",
      },
    }]);
    const rows = readRows(requests);
    expect(rows[1]?.[2]?.stringValue).toBe("Função");
    expect(rows[1]?.slice(34).map((c) => c.stringValue)).toEqual([
      "Plantão", "Folgas", "Férias", "Dias Trabalhados", "Folga fixa",
    ]);
    expect(rows[2]?.[37]?.formulaValue).toContain('COUNTIF(D3:AH3;"M. 2")/2');
    expect(rows[4]?.[1]?.stringValue).toBe("Validação");
    expect(rows[4]?.[33]?.formulaValue).toBe('=COUNTIF(AH$3:AH$4;"M. 1")');
  });

  it.each(["vt", "desconexao"] as const)(
    "adota o padrão visual de Adesão sem herdar as cores ou filtros do mês antigo: %s",
    (sector) => {
      const requests = januaryRequests(sector);
      const formats = requests.flatMap((r) =>
        r.repeatCell
          ? [
              r.repeatCell as {
                range: { startColumnIndex: number; endRowIndex: number; startRowIndex: number };
                fields: string;
                cell: { userEnteredFormat?: { numberFormat?: { pattern: string } } };
              },
            ]
          : [],
      );
      expect(formats.map((f) => f.cell.userEnteredFormat?.numberFormat?.pattern)).toContain(
        "dd/mm/yyyy",
      );
      expect(formats.find((f) => f.fields === "userEnteredFormat")?.range.startRowIndex).toBe(4);
      const redColumns = formats
        .filter((f) => f.fields === "userEnteredFormat.textFormat")
        .map((f) => f.range.startColumnIndex);
      // 01, 03, 06 (local), 10, 17, 24 e 31 de janeiro.
      expect(redColumns).toEqual([3, 5, 8, 12, 19, 26, 33]);
      const filter = requests.find((r) => r.setBasicFilter)?.setBasicFilter;
      expect(filter).toMatchObject({
        filter: { range: { sheetId: 97, startRowIndex: 1, endRowIndex: 4 } },
      });
      expect(JSON.stringify(requests.slice(1))).not.toContain(
        String(sectorProfile("natal", sector)!.model),
      );
      expect(JSON.stringify(requests.find((r) => r.setDataValidation))).toContain(
        '"userEnteredValue":"IMP"',
      );
    },
  );

  it("cresce o modelo quando a equipe supera o tamanho da aba e reduz as colunas em fevereiro", () => {
    const profile = sectorProfile("natal", "mdu")!;
    const model = models.find((m) => m.sheetId === profile.model)!;
    const feb = Array.from({ length: 28 }, (_, i) => `2027-02-${String(i + 1).padStart(2, "0")}`);
    const req = sectorTemplateRequests(model, profile, 98, "2027-02", "MDU 2027-02 - 5X2", {
      ...p,
      dates: feb,
      people: Array.from({ length: 25 }, (_, i) => ({ ...p.people[0]!, name: "Pessoa " + i })),
    });
    expect(req).toContainEqual({ appendDimension: { sheetId: 98, dimension: "ROWS", length: 13 } });
    expect(readRows(req)[27]?.[3]?.formulaValue).toBe('=COUNTIF(D$3:D$27;"M. 1")');
    expect(req).toContainEqual({
      deleteDimension: {
        range: { sheetId: 98, dimension: "COLUMNS", startIndex: 31, endIndex: 36 },
      },
    });
  });

  it("rejeita o cabeçalho de outra frente e mantém o modelo dedicado de Adesão/Controle", () => {
    expect(sectorProfile("natal", "adesao-servico")).toBeUndefined();
    expect(sectorProfile("natal", "controle-operacional")).toBeUndefined();
    expect(() =>
      sectorTemplateRequests(
        models[0]!,
        sectorProfile("natal", "vt")!,
        99,
        "2027-01",
        "VT 2027-01 - 5X2",
        p,
      ),
    ).toThrow("cabeçalho");
  });
});
