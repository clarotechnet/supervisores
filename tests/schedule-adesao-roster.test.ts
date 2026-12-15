import { describe, expect, it } from "vitest";
import {
  officialMonthValues,
  parseOfficialMonthTab,
} from "../supabase/functions/_shared/schedule-google-source.ts";
import type { Payload, Person } from "../supabase/functions/_shared/schedule-operational.ts";

const month = "2027-01";
const dates = Array.from({ length: 31 }, (_, i) => month + "-" + String(i + 1).padStart(2, "0"));
function person(name: string, login?: string): Person {
  return { name, login, jobTitle: "", assignments: Object.fromEntries(dates.map(d => [d, "M. 1"])) };
}
const existing = person("Pessoa anterior", "000A");
const addition = person("Pessoa nova");
const baseline: Payload = { people: [existing], dates, codes: ["M. 1", "Folga"] };
const rowsFor = (...people: Person[]) => officialMonthValues({ ...baseline, people }, month);
const scope = { city: "natal", sector: "adesao-servico" };
const parseAdesaoOfficialMonthTab = (
  rows: unknown[][], planned: Payload, previous: Payload, period: string, allowRosterChanges = false,
) => parseOfficialMonthTab(rows, planned, previous, period, scope, { allowRosterChanges });

describe("entrada de colaboradores na aba oficial da Adesão de Natal", () => {
  it("admite novo colaborador sem inventar login e capta também os turnos já editados", () => {
    const changed = { ...existing, assignments: { ...existing.assignments, [dates[2]!]: "Folga" } };
    const rows = rowsFor(changed, addition);
    const result = parseAdesaoOfficialMonthTab(rows, baseline, baseline, month, true);
    expect(result.addedPeople).toEqual([addition.name]);
    expect(result.payload.people).toEqual([changed, addition]);
    expect(result.changes).toHaveLength(32);
    expect(result.changes.find(c => c.employee_name === addition.name)?.previous_code).toBe("");
    const again = parseAdesaoOfficialMonthTab(rows, baseline, result.payload, month, true);
    expect(again.changes).toEqual([]);
    expect(again.addedPeople).toEqual([]);
    expect(again.payload.people).toEqual([changed, addition]);
    expect(parseAdesaoOfficialMonthTab(rows, baseline, result.payload, month).payload.people)
      .toHaveLength(2);
  });

  it("aceita login compartilhado, não confunde duas pessoas e não altera as demais frentes", () => {
    const sameLogin = { ...addition, login: existing.login };
    expect(parseAdesaoOfficialMonthTab(rowsFor(existing, sameLogin), baseline, baseline, month, true)
      .payload.people).toHaveLength(2);
    expect(() => parseOfficialMonthTab(rowsFor(existing, sameLogin), baseline, baseline, month)).toThrow();
  });

  it("libera saídas só na sincronização e preserva as travas de identidade e calendário", () => {
    expect(() => parseAdesaoOfficialMonthTab(rowsFor(addition), baseline, baseline, month))
      .toThrow("Colaborador ausente");
    expect(parseAdesaoOfficialMonthTab(rowsFor(addition), baseline, baseline, month, true))
      .toMatchObject({ addedPeople: [addition.name], removedPeople: [existing] });
    expect(() => parseAdesaoOfficialMonthTab(
      rowsFor({ ...existing, login: "999" }, addition), baseline, baseline, month, true,
    )).toThrow("Identificação alterada");
    expect(() => parseAdesaoOfficialMonthTab(
      rowsFor(existing, { ...addition, name: "Pessôa anterior" }), baseline, baseline, month, true,
    )).toThrow("nomes repetidos");
    const wrong = rowsFor(existing, addition);
    wrong[0]![5] = wrong[0]![4]!;
    expect(() => parseAdesaoOfficialMonthTab(wrong, baseline, baseline, month, true)).toThrow(/duplicadas/);
  });

  it("não admite uma pessoa inédita pela leitura ou publicação sem passar pela sincronização", () => {
    expect(() => parseAdesaoOfficialMonthTab(rowsFor(existing, addition), baseline, baseline, month))
      .toThrow("Atualizar via API");
  });
});
