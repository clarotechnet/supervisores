import { describe, expect, it } from "vitest";
import {
  officialMonthValues,
  parseOfficialMonthTab,
} from "../supabase/functions/_shared/schedule-google-source";
import type { Payload } from "../supabase/functions/_shared/schedule-operational";

const month = "2027-01";
const scope = { city: "natal", sector: "vt" };
const dates = Array.from({ length: 31 }, (_, i) => month + "-" + String(i + 1).padStart(2, "0"));
const day = "2027-01-12";
const planned: Payload = {
  dates,
  codes: ["M. 1"],
  people: [2, 1].map((count, i) => ({
    name: "Pessoa teste " + (i + 1),
    login: "Z0000" + (i + 1),
    jobTitle: String(count),
    assignments: Object.fromEntries(dates.map((date) => [date, "M. 1"])),
  })),
};
function sheetRows(): unknown[][] {
  const rows: unknown[][] = officialMonthValues(planned, month);
  rows[1]![2] = "Plantões";
  rows[2]![2] = 2;
  rows[3]![2] = 2;
  rows[3]![3 + dates.indexOf(day)] = "Folga";
  return rows;
}

describe("sincronização da aba mensal da VT de Natal", () => {
  it("não compara a contagem de Plantões com a identificação e sincroniza os dias", () => {
    const result = parseOfficialMonthTab(sheetRows(), planned, planned, month, scope);
    expect(result.payload.people[1]).toMatchObject({
      name: "Pessoa teste 2",
      login: "Z00002",
      jobTitle: "1",
      assignments: { [day]: "Folga" },
    });
    expect(result.changes).toEqual([
      expect.objectContaining({
        employee_name: "Pessoa teste 2",
        duty_date: day,
        previous_code: "M. 1",
        current_code: "Folga",
      }),
    ]);
  });

  it("mantém a proteção quando o nome, login ou uma coluna de Função é alterada", () => {
    const wrongName = sheetRows();
    wrongName[3]![1] = "Outra pessoa";
    expect(() => parseOfficialMonthTab(wrongName, planned, planned, month, scope)).toThrow(
      /Colaborador ausente/,
    );
    const wrongLogin = sheetRows();
    wrongLogin[3]![0] = "Z99999";
    expect(() => parseOfficialMonthTab(wrongLogin, planned, planned, month, scope)).toThrow(
      /Identificação alterada/,
    );
    const wrongRole = sheetRows();
    wrongRole[1]![2] = "Função";
    expect(() => parseOfficialMonthTab(wrongRole, planned, planned, month, scope)).toThrow(
      /Identificação alterada/,
    );
    expect(() =>
      parseOfficialMonthTab(sheetRows(), planned, planned, month, { city: "natal", sector: "mdu" }),
    ).toThrow(/Identificação alterada/);
  });
});
