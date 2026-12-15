import { describe, expect, it } from "vitest";
import {
  officialMonthValues,
  parseOfficialMonthTab,
} from "../supabase/functions/_shared/schedule-google-source";
import type { Payload, Person } from "../supabase/functions/_shared/schedule-operational";

const month = "2027-01";
const scope = { city: "fortaleza", sector: "instalacao" };
const person = (name: string, login?: string, assignments: Person["assignments"] = {}): Person => ({
  name,
  login,
  jobTitle: "",
  assignments,
});
const date = "2027-01-01";
const outgoing = person("Antigo", "Z123", { [date]: "M. 1" });
const stays = person("Permanece", "Z456", { [date]: "Folga" });
const previous: Payload = {
  dates: [date, "2027-01-02"],
  people: [outgoing, stays],
  codes: ["M. 1", "Folga"],
};
const rows = (...people: Person[]): unknown[][] => [
  ...officialMonthValues({ ...previous, people }, month),
  ["", "Validação", "M. 1", 2, 1],
];
const allow = { allowRosterChanges: true };

describe("Equipe das abas mensais", () => {
  it("mantém a pessoa mesmo se os turnos estiverem em branco ou se houver uma linha vazia", () => {
    const edited = rows(outgoing, { ...stays, assignments: {} }, person("Pessoa nova"));
    edited.splice(3, 0, []);
    const result = parseOfficialMonthTab(edited, previous, previous, month, scope, allow);
    expect(result.removedPeople).toEqual([]);
    expect(result.addedPeople).toEqual(["Pessoa nova"]);
    expect(result.payload.people.map((p) => p.name)).toEqual([
      "Antigo",
      "Permanece",
      "Pessoa nova",
    ]);
    expect(result.payload.people[1]?.assignments[date]).toBe("");
  });

  it("não registra uma saída por engano se a linha ficou só sem nome ou se o login migrou para outro nome", () => {
    expect(() =>
      parseOfficialMonthTab(
        rows({ ...outgoing, name: "" }, stays),
        previous,
        previous,
        month,
        scope,
        allow,
      ),
    ).toThrow(/sem o nome do colaborador/);
    expect(() =>
      parseOfficialMonthTab(
        rows({ ...outgoing, name: "Outro nome" }, stays),
        previous,
        previous,
        month,
        scope,
        allow,
      ),
    ).toThrow(/login .* pertence a outra pessoa/);
  });

  it("não perde uma nova linha colocada abaixo do total nem trata um rodapé como integrante", () => {
    const edited = rows(stays);
    edited.push(["Z789", "Abaixo do total", "Técnico", "M. 1"]);
    expect(() => parseOfficialMonthTab(edited, previous, previous, month, scope, allow)).toThrow(
      /acima do rodapé/,
    );
    const result = parseOfficialMonthTab(rows(stays), previous, previous, month, scope, allow);
    expect(result.removedPeople).toEqual([outgoing]);
    expect(result.payload.people.map((p) => p.name)).toEqual([stays.name]);
  });

  it("permite reentrada da mesma pessoa após uma saída registrada sem carregar o turno antigo", () => {
    const active = { ...previous, people: [stays] };
    const returned = { ...outgoing, assignments: { [date]: "Folga" } };
    const result = parseOfficialMonthTab(rows(stays, returned), previous, active, month, scope, {
      ...allow,
      removedRosterNames: [outgoing.name],
    });
    expect(result.addedPeople).toEqual([outgoing.name]);
    expect(result.payload.people.find((p) => p.name === outgoing.name)?.assignments[date]).toBe(
      "Folga",
    );
    expect(result.changes.find((e) => e.employee_name === outgoing.name)?.previous_code).toBe("");
  });
});
