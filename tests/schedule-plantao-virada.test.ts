import { describe, expect, it } from "vitest";
import type { ScheduleUpload } from "../src/lib/types";
import { generateSchedulePreview } from "../src/lib/schedule-generator";
import { editControlPreviewCode } from "../src/lib/schedule-preview-editor";
import { analyzePreview, previewAnalysisInput } from "../src/lib/schedule-preview-analysis";
import { isInheritedScheduleDate } from "../src/lib/schedule-continuity";
import { adesaoTemplateRequests } from "../supabase/functions/_shared/schedule-adesao-template";
import { parseOfficialMonthTab } from "../supabase/functions/_shared/schedule-google-source";
import { operationalWithTrailingWeek } from "../supabase/functions/_shared/schedule-operational";
import {
  matchesOperationalTitle,
  namedScheduleMonthTitle,
} from "../supabase/functions/_shared/schedule-month-title";

const dec = Array.from({ length: 31 }, (_, i) => "2026-12-" + String(i + 1).padStart(2, "0"));
const weekday = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();

function source(city: string, sector: string, fixedDays: readonly (1 | 2 | 3)[]): ScheduleUpload {
  const people = fixedDays.map((fixed, i) => ({
    name: "Pessoa teste " + i,
    login: "Z0000" + i,
    jobTitle: "Técnico",
    fixedRest: ["Domingo", "Segunda", "Terça", "Quarta"][fixed],
    assignments: Object.fromEntries(dec.map((day) => [
      day, weekday(day) === fixed || weekday(day) === 0 || day.endsWith("-25") ? "Folga" : "M. 1",
    ])),
  }));
  return {
    id: "base-dezembro", city, sector, schedule_month: "2026-12-01",
    source_file: "teste", source_sheet: "dezembro", imported_by: "teste",
    imported_at: "2026-12-14", updated_at: "2026-12-14",
    employee_count: people.length, entry_count: people.length * dec.length,
    payload: { dates: dec, people, codes: ["Folga", "M. 1"] },
  };
}

describe("plantão e folga compensatória entre competências", () => {
  it.each([1, 2] as const)("em Mossoró, preserva a folga fixa %s e compensa no sábado", (fixed) => {
    const preview = generateSchedulePreview(source("mossoro", "mossoro", [fixed]), "2027-01");
    const p = preview.payload.people[0]!;
    expect(p.assignments["2027-01-10"]).toBe("M. 1");
    expect(p.assignments["2027-01-11"]).toBe(fixed === 1 ? "Folga" : "M. 1");
    expect(p.assignments["2027-01-12"]).toBe(fixed === 2 ? "Folga" : "M. 1");
    expect(p.assignments["2027-01-16"]).toBe("Folga");
    expect(preview.outsideAssignments[0]?.["2027-02-06"]).toBe("Folga");

    const changed = editControlPreviewCode(preview, 0, "2027-01-16", "M. 1");
    const wrong = editControlPreviewCode(changed, 0, fixed === 1 ? "2027-01-12" : "2027-01-11", "Folga");
    expect(wrong.blockingIssues).toContain(p.name + ": compensação de domingo no sábado 2027-01-16 pendente.");
    expect(analyzePreview(previewAnalysisInput(wrong)).issues.some(
      (issue) => issue.date === "2027-01-10" && issue.title === "Compensação de domingo deve ser no sábado",
    )).toBe(true);
  });

  it("não remaneja para o sábado quem tem outra folga fixa em Mossoró", () => {
    const p = generateSchedulePreview(source("mossoro", "mossoro", [3]), "2027-01").payload.people[0]!;
    expect(p.assignments["2027-01-11"]).toBe("Folga");
    expect(p.assignments["2027-01-13"]).toBe("Folga");
    expect(p.assignments["2027-01-16"]).toBe("M. 1");
  });

  it("exporta as folgas dos 10 do plantão de 31/01 e as preserva na prévia de fevereiro", () => {
    const base = source("natal", "adesao-servico", Array.from({ length: 12 }, (_, i) => i % 2 ? 1 : 2));
    const january = generateSchedulePreview(base, "2027-01");
    const exported = operationalWithTrailingWeek(
      january.payload, january.calendarWeeks, january.outsideAssignments,
    );
    expect(exported.dates[0]).toBe("2027-01-01");
    expect(exported.dates.slice(-6)).toEqual([
      "2027-02-01", "2027-02-02", "2027-02-03", "2027-02-04", "2027-02-05", "2027-02-06",
    ]);
    const duties = exported.people.filter((p) => p.assignments["2027-01-31"] === "M. 1");
    expect(duties).toHaveLength(10);
    expect(duties.every((p) =>
      p.assignments["2027-02-01"] === "Folga" && p.assignments["2027-02-02"] === "Folga",
    )).toBe(true);

    const requests = adesaoTemplateRequests({
      sheetId: 123, index: 3, columns: 41,
      header: [
        "Login", "Nome", "Área", ...dec.map((d) => Number(d.slice(8))), "01/01", "02/01",
        "Plantão", "Folgas", "Férias", "Dias Trabalhados", "Folga fixa",
      ],
    }, 456, "2027-01", exported);
    const grid = requests.map((r) => r.updateCells).find((r) => (r as { rows?: unknown })?.rows) as {
      rows: { values: { userEnteredValue?: { stringValue?: string; formulaValue?: string } }[] }[];
    };
    const rows = grid.rows.map(({ values }) => values.map(({ userEnteredValue: value }) =>
      value?.stringValue ?? value?.formulaValue ?? "",
    ));
    expect(rows[1]?.slice(34, 40)).toEqual(["01/02", "02/02", "03/02", "04/02", "05/02", "06/02"]);
    expect(rows[2]?.[41]).toBe('=COUNTIF(D3:AH3;"Folga")');
    expect(parseOfficialMonthTab(rows, exported, exported, "2027-01").payload).toEqual(exported);

    const february = generateSchedulePreview({
      ...base, schedule_month: "2027-01-01", payload: exported,
    }, "2027-02");
    for (const old of duties) {
      const next = february.payload.people.find((person) => person.name === old.name)!;
      expect(isInheritedScheduleDate(february, next, "2027-02-01")).toBe(true);
      expect(next.assignments["2027-02-01"]).toBe("Folga");
      expect(next.assignments["2027-02-02"]).toBe("Folga");
    }
  });
});

describe("nomes mensais sem renomear vínculos antigos", () => {
  it.each([
    ["natal", "vt", "Fevereiro 27 VT"],
    ["natal", "adesao-servico", "Fevereiro 27 Adesão-Serviço"],
    ["natal", "controle-operacional", "Fevereiro 27 Controle"],
    ["natal", "estoque", "Fevereiro 27 Estoque Natal"],
    ["mossoro", "mossoro", "Fevereiro 27 Mossoró"],
  ])("formata %s/%s só quando a competência corresponde", (city, sector, title) => {
    const legacy = "Nome anterior do vínculo - 5X2";
    expect(namedScheduleMonthTitle(city, sector, "2027-02-01")).toBe(title);
    expect(matchesOperationalTitle(city, sector, "2027-02", title, legacy)).toBe(true);
    expect(matchesOperationalTitle(city, sector, "2027-02", legacy, legacy)).toBe(true);
    expect(matchesOperationalTitle(city, sector, "2027-03", title, legacy)).toBe(false);
  });
});
