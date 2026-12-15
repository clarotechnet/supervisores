import { describe, expect, it } from "vitest";
import { generateSchedulePreview } from "../src/lib/schedule-generator";
import {
  getScheduleGenerationRule,
  scheduleRuleForMonth,
} from "../src/lib/schedule-generator-rules";
import { analyzePreview, previewAnalysisInput } from "../src/lib/schedule-preview-analysis";
import { revalidateSchedulePreview } from "../src/lib/schedule-preview-editor";
import { scheduleMonthDates } from "../src/lib/schedule-view";
import type { ScheduleUpload } from "../src/lib/types";
import { validatePreviewAnalysisInput } from "../supabase/functions/_shared/schedule-ai-preview";
import { scheduleCoveragePolicy } from "../supabase/functions/_shared/schedule-coverage-policy";
import { operationalWithTrailingWeek } from "../supabase/functions/_shared/schedule-operational";

const month = "2027-01";
const lastSunday = "2027-01-31";
const januarySundays = ["03", "10", "17", "24", "31"].map((day) => `${month}-${day}`);
const fixedRests = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const weekday = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();

function december(logged = 10): ScheduleUpload {
  const dates = [...scheduleMonthDates("2026-12"), "2027-01-01", "2027-01-02"];
  const people = [undefined, " ", "FORA TOA", "SEM LOGIN", "SUP.", "Sup.VT", "-"].map(
    (login, i) => ({
      name: "Apoio " + (i + 1),
      login,
    }),
  );
  people.push(
    ...Array.from({ length: logged }, (_, i) => ({
      name: "Técnico " + (i + 1),
      login: "Z" + (1000 + i),
    })),
  );
  return {
    id: "dezembro-instalacao-ce",
    city: "fortaleza",
    sector: "instalacao",
    schedule_month: "2026-12-01",
    source_file: "Escalas TechNET CE",
    source_sheet: "Fortaleza - Instalação DEZ 26",
    imported_by: null,
    imported_at: "",
    updated_at: "",
    employee_count: people.length,
    entry_count: people.length * dates.length,
    payload: {
      dates,
      codes: ["M. 1", "Folga"],
      people: people.map(({ name, login }, i) => ({
        name,
        ...(login !== undefined ? { login } : {}),
        jobTitle: "Instalação",
        fixedRest: fixedRests[i % 6]!,
        assignments: Object.fromEntries(
          dates.map((date) => [
            date,
            date === "2026-12-25" || date === "2027-01-01"
              ? ["Z1000", "Z1001"].includes(login || "")
                ? "M. 1"
                : "Folga"
              : [0, (i % 6) + 1].includes(weekday(date))
                ? "Folga"
                : "M. 1",
          ]),
        ),
      })),
    },
  };
}

describe("Plantões da Instalação de Fortaleza a partir de janeiro/2027", () => {
  it("gera dois por domingo e seis no último com login, preservando o feriado e a fonte", () => {
    const source = december();
    const unchanged = structuredClone(source);
    const result = generateSchedulePreview(source, month);
    expect(result.eventCoverage).toEqual([
      { date: "2027-01-01", planned: 2, assigned: 2 },
      ...januarySundays.map((date) => ({
        date,
        planned: date === lastSunday ? 6 : 2,
        assigned: date === lastSunday ? 6 : 2,
      })),
    ]);
    expect(result.blockingIssues).toEqual([]);
    expect(result.warnings).toContain("Cobertura de feriado identificada na escala anterior: 2.");
    expect(
      result.warnings.some((warning) => warning.includes("Cobertura de domingo identificada")),
    ).toBe(false);
    for (const date of januarySundays) {
      const onDuty = result.payload.people.filter((person) => person.assignments[date] === "M. 1");
      expect(onDuty.every((person) => /^Z\d+$/.test(person.login || ""))).toBe(true);
    }
    expect(result.payload.people.map((p) => p.assignments["2027-01-01"])).toEqual(
      source.payload.people.map((p) => p.assignments["2027-01-01"]),
    );
    expect(source).toEqual(unchanged);

    const editable = operationalWithTrailingWeek(
      result.payload,
      result.calendarWeeks,
      result.outsideAssignments,
    );
    expect(editable.dates.slice(-7)).toEqual([
      lastSunday,
      ...[1, 2, 3, 4, 5, 6].map((d) => `2027-02-0${d}`),
    ]);
    const february = generateSchedulePreview(
      { ...source, schedule_month: `${month}-01`, payload: editable },
      "2027-02",
    );
    for (const person of editable.people.filter((p) => p.assignments[lastSunday] === "M. 1")) {
      const restDates = editable.dates
        .slice(-6)
        .filter((day) => person.assignments[day] === "Folga");
      expect(restDates).toHaveLength(2);
      const next = february.payload.people.find((p) => p.name === person.name);
      expect(restDates.map((day) => next?.assignments[day])).toEqual(["Folga", "Folga"]);
    }
  });

  it("mostra falta de cobertura se só houver cinco com login, sem escalar os demais", () => {
    const result = generateSchedulePreview(december(5), month);
    expect(result.eventCoverage.at(-1)).toEqual({ date: lastSunday, planned: 6, assigned: 5 });
    expect(result.blockingIssues).toContain(
      `${lastSunday}: cobertura de plantão 5/6 após revisão; conferir substituições.`,
    );
    expect(
      result.payload.people
        .filter((p) => p.name.startsWith("Apoio"))
        .every((p) => p.assignments[lastSunday] === "Folga"),
    ).toBe(true);
  });

  it("reaplica o quantitativo no mês seguinte sem mudar outras cidades, frentes ou meses antigos", () => {
    const old = {
      sundayDutyCount: 4,
      holidayDutyCount: 3,
      dateDutyOverrides: { "2027-01-03": 4, "2027-01-01": 3 },
    };
    expect(scheduleCoveragePolicy(old, "fortaleza", "instalacao", month)).toMatchObject({
      sundayDutyCount: 2,
      holidayDutyCount: 3,
      dateDutyOverrides: { "2027-01-01": 3, "2027-01-03": 2, "2027-01-31": 6 },
    });
    const catalog = getScheduleGenerationRule("fortaleza", "instalacao")!;
    expect(scheduleRuleForMonth(catalog, "2027-02").dateDutyOverrides).toEqual({
      "2027-02-07": 2,
      "2027-02-14": 2,
      "2027-02-21": 2,
      "2027-02-28": 6,
    });
    expect(scheduleCoveragePolicy(old, "fortaleza", "instalacao", "2026-12")).toBe(old);
    expect(scheduleCoveragePolicy(old, "recife", "instalacao", month)).toBe(old);
    expect(scheduleCoveragePolicy(old, "fortaleza", "manutencao", month)).toBe(old);
  });

  it("aponta edição indevida na revisão e não sugere técnico sem login", () => {
    const valid = generateSchedulePreview(december(5), month);
    const edited = structuredClone(valid);
    const notEligible = edited.payload.people.find((p) => p.login === "Sup.VT")!;
    notEligible.assignments[lastSunday] = "M. 1";
    const reviewed = revalidateSchedulePreview(edited);
    expect(reviewed.blockingIssues).toContain(
      `${lastSunday}: pessoa excluída do plantão de domingo por falta de login: ${notEligible.name}`,
    );

    const input = previewAnalysisInput(edited, valid);
    const sanitized = validatePreviewAnalysisInput(input);
    expect(sanitized.current.people.every((p) => !Object.hasOwn(p, "login"))).toBe(true);
    sanitized.rule = scheduleCoveragePolicy(sanitized.rule, "fortaleza", "instalacao", month);
    for (const analysis of [analyzePreview(input), analyzePreview(sanitized)]) {
      expect(
        analysis.issues.find((issue) => issue.id === `role:${lastSunday}:login`)?.affected,
      ).toEqual([notEligible.name]);
    }
    const shortage = analyzePreview(previewAnalysisInput(valid)).issues.find(
      (issue) => issue.id === `coverage:${lastSunday}`,
    );
    expect(shortage?.candidates).toEqual([]);
    expect(
      shortage?.candidateNotes?.some((note) => note.includes("Sem login para plantão de domingo")),
    ).toBe(true);
  });
});
