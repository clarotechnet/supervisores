import { describe, expect, it } from "vitest";
import {
  applyGenerationChoice,
  buildAssistedGeneration,
} from "../src/lib/schedule-assisted-generation";
import { isInheritedScheduleDate } from "../src/lib/schedule-continuity";
import { generateSchedulePreview } from "../src/lib/schedule-generator";
import { getScheduleGenerationRule } from "../src/lib/schedule-generator-rules";
import type { ScheduleGenerationSource } from "../src/services/schedule-generation-source";
import {
  mergeSheets,
  parseLinkedScheduleSheet,
} from "../supabase/functions/_shared/schedule-google-source";

const sourceMonth = "2026-12";
const date = (i: number) => new Date(Date.UTC(2026, 11, i + 1)).toISOString().slice(0, 10);
const dates = Array.from({ length: 33 }, (_, i) => date(i));
const serial = (d: string) => (Date.parse(d) - Date.UTC(1899, 11, 30)) / 86_400_000;
const dow = (d: string) => new Date(d + "T12:00:00Z").getUTCDay();
const fixedDaysByCity = {
  natal: [3, 4, 6, 6, 1, 1, 5, 5, 6, 2],
  fortaleza: [4, 5, 6, 6],
  recife: [6, 4, 1, 5],
  mossoro: [1, 6], // equipe fictícia; não há modelo local cadastrado por padrão
} as const;
type City = keyof typeof fixedDaysByCity;
const labels = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const sampleShift = (fixed: number, d: string) => {
  if (dow(d) === 0 || d === "2026-12-25" || d === "2027-01-01") return "Folga";
  if (d < "2026-12-16") return dow(d) === 6 ? "M. 2" : "M. 1";
  return dow(d) === fixed ? "Folga" : "M. 1";
};
function fixture(city: City = "natal", inherited?: string): ScheduleGenerationSource {
  // Mesmo layout da aba vinculada, com nomes de teste. Na extensão, DIA()
  // dá lugar a uma data inteira exibida como dd/mm (=AI1, =AJ1).
  const rows = [
    ["Mês-ano:", serial(dates[0]!), "", ...dates.map(serial)],
    [
      "Login",
      "Nome",
      "Função",
      ...dates.map((d, i) => (i < 31 ? i + 1 : serial(d))),
      "Folgas",
      "Férias",
      "Dias Trabalhados",
      "Folga fixa",
    ],
    ...fixedDaysByCity[city].map((fixed, i) => [
      "",
      "Pessoa " + String(i + 1).padStart(2, "0"),
      "",
      ...dates.map((d) =>
        i === 0 && d === "2027-01-01" && inherited ? inherited : sampleShift(fixed, d),
      ),
      6,
      0,
      24,
      labels[fixed],
    ]),
    ["", "Validação", "M. 1", ...dates.map(() => 1)],
  ];
  const source = parseLinkedScheduleSheet(rows, "Estoque " + city + " DEZ 26", sourceMonth);
  const { entryCount, ...payload } = mergeSheets([source], {
    city,
    sector: "estoque",
    linkedTab: true,
  });
  return {
    id: "estoque-teste-" + city,
    city,
    sector: "estoque",
    schedule_month: sourceMonth + "-01",
    source_file: "Google Sheets · Frente cadastrada",
    source_sheet: source.title,
    imported_by: "agente-teste",
    imported_at: "2026-12-14T12:00:00Z",
    updated_at: "2026-12-14T12:00:00Z",
    employee_count: payload.people.length,
    entry_count: entryCount,
    payload,
  };
}

describe("prévia 5x2 do Estoque por cidade", () => {
  it.each(Object.keys(fixedDaysByCity) as City[])(
    "%s: preserva equipe, folga fixa e as duas datas de janeiro já preenchidas",
    (city) => {
      const source = fixture(city);
      const fixedDays = fixedDaysByCity[city];
      expect(source.payload.dates).toEqual(dates);
      expect(source.payload.people).toHaveLength(fixedDays.length);
      expect(source.payload.people[0]?.assignments["2026-12-05"]).toBe("M. 2");
      const before = structuredClone(source.payload);
      const options = buildAssistedGeneration(source, "2027-01");
      // Sem plantões não há alternativas para sortear; o assistente pode revisar depois.
      expect(options.input.options).toHaveLength(1);
      const preview = applyGenerationChoice(options, source);
      expect(preview.blockingIssues).toEqual([]);
      expect(source.payload).toEqual(before);
      expect(preview.rule.city).toBe(city);
      expect(preview.payload.people).toHaveLength(fixedDays.length);
      for (const [i, p] of preview.payload.people.entries()) {
        const fixed = fixedDays[i]!;
        expect(p.fixedRest).toBe(labels[fixed]);
        for (const d of preview.payload.dates) expect(p.assignments[d]).toBe(sampleShift(fixed, d));
        for (const d of ["2027-01-01", "2027-01-02"])
          expect(isInheritedScheduleDate(preview, p, d)).toBe(true);
        expect(preview.outsideAssignments[i]?.["2026-12-27"]).toBe("Folga");
      }
      for (const saturday of [2, 9, 16, 23, 30]) {
        const d = "2027-01-" + String(saturday).padStart(2, "0");
        const resting = fixedDays.filter((day) => day === 6).length;
        expect(preview.payload.people.filter((p) => p.assignments[d] === "M. 1")).toHaveLength(
          fixedDays.length - resting,
        );
        expect(preview.payload.people.filter((p) => p.assignments[d] === "Folga")).toHaveLength(
          resting,
        );
      }
      expect(preview.eventCoverage).toHaveLength(6); // cinco domingos + dia 1º
      expect(
        preview.eventCoverage.every(({ planned, assigned }) => planned === 0 && assigned === 0),
      ).toBe(true);
    },
  );

  it("avisa se houver turno herdado em dia sem plantão, sem sobrescrever a origem", () => {
    const source = fixture("recife", "M. 1");
    const preview = generateSchedulePreview(source, "2027-01");
    expect(preview.payload.people[0]?.assignments["2027-01-01"]).toBe("M. 1");
    expect(preview.blockingIssues).toEqual(
      expect.arrayContaining([expect.stringMatching(/2027-01-01: há trabalho herdado/)]),
    );
    expect(preview.eventCoverage[0]).toEqual({ date: "2027-01-01", planned: 0, assigned: 1 });
  });

  it("não muda competências históricas, outras frentes ou cidades fora do painel", () => {
    for (const city of Object.keys(fixedDaysByCity) as City[])
      expect(() => generateSchedulePreview(fixture(city), "2026-12")).toThrow(/janeiro\/2027/);
    expect(getScheduleGenerationRule("outra-cidade", "estoque")).toBeNull();
    expect(getScheduleGenerationRule("natal", "desconexao")?.saturdayShift).toBe("M. 2");
    expect(getScheduleGenerationRule("mossoro", "mossoro")?.sundayDutyCount).toBe(1);
  });
});
