import { describe, expect, it } from "vitest";
import {
  RESERVED_SCHEDULE_FRONTS,
  scheduleCustomFrontIdentity,
  scheduleCustomLink,
  scheduleCustomOptions,
  scheduleCustomTabUrl,
  scheduleTabFromUrl,
} from "../src/lib/schedule-custom-front";
import { SCHEDULE_CITY_OPTIONS, SCHEDULE_SECTOR_OPTIONS } from "../src/lib/types";
import {
  identifyFront,
  mergeSheets,
  parseLinkedScheduleSheet,
  validateLinkedScheduleWorkbook,
} from "../supabase/functions/_shared/schedule-google-source";

const tab = { spreadsheet_id: "ID_SINTETICO_ESCALA_NATAL", sheet_id: 0 };
const month = "2026-12-01";
const roster = [
  ["Mês-ano:", "01/12/2026", "", "ter.", "qua."],
  ["Login", "Nome", "Função", "1", "2"],
  ["", "Pessoa sem login", "", "M. 1", "Folga"],
  ["FORA TOA", "Outra pessoa sem login", "", "M. 2", "M. 1"],
  ["ZTESTE", "Pessoa com login", "Coordenador", "M. 1", "M. 2"],
  ["ZTESTE", "Pessoa com login compartilhado", "", "Folga", "M. 1"],
  ["", "Validação", "", 3, 3],
  ["", "Manhã (06:00 - 15:24)"],
  ["", "Folga"],
];

describe("Frentes cadastradas nas Escalas", () => {
  it("normaliza acentos e nomes e não reutiliza as frentes já existentes", () => {
    expect(scheduleCustomFrontIdentity("  Apoio   Técnico  ")).toEqual({
      label: "Apoio Técnico",
      sector: "apoio-tecnico",
    });
    expect(scheduleCustomFrontIdentity(" ")).toBeNull();
    expect(scheduleCustomFrontIdentity("a".repeat(81))).toBeNull();
    expect(SCHEDULE_SECTOR_OPTIONS.every(({ value }) => RESERVED_SCHEDULE_FRONTS.has(value))).toBe(
      true,
    );
    expect(
      RESERVED_SCHEDULE_FRONTS.has(scheduleCustomFrontIdentity("Controle Operacional")!.sector),
    ).toBe(true);
  });

  it("aceita somente endereço nativo do Sheets com gid inequívoco", () => {
    const url = scheduleCustomTabUrl(tab);
    expect(scheduleTabFromUrl(url)).toEqual(tab);
    expect(scheduleTabFromUrl(url.replace("#gid=0", "?pli=1&gid=0#gid=0"))).toEqual(tab);
    expect(scheduleTabFromUrl(url.replace("#gid=0", "?gid=1#gid=0"))).toBeNull();
    expect(scheduleTabFromUrl(url.replace("#gid=0", "?usp=sharing"))).toBeNull();
    expect(
      scheduleTabFromUrl(url.replace("docs.google.com", "docs.google.com.fixture.invalid")),
    ).toBeNull();
    expect(scheduleTabFromUrl(url.replace("#gid=0", "#gid=2147483648"))).toBeNull();
  });

  it("oferece a frente pelas cidades vinculadas e resolve somente a competência selecionada", () => {
    const link = {
      ...tab,
      city: "natal",
      schedule_month: month,
      updated_at: "2026-12-01T13:00:00Z",
    };
    const item = { sector: "estoque", label: "Estoque", links: [link] };
    expect(scheduleCustomOptions([item], "natal")).toEqual([
      { value: "estoque", label: "Estoque" },
    ]);
    for (const { value: city } of SCHEDULE_CITY_OPTIONS) {
      expect(scheduleCustomOptions([item], city)).toEqual([{ value: "estoque", label: "Estoque" }]);
    }
    expect(
      scheduleCustomOptions([{ ...item, sector: "apoio", label: "Apoio" }], "fortaleza"),
    ).toEqual([]);
    expect(scheduleCustomLink(item, "natal", month)).toEqual(link);
    expect(scheduleCustomLink(item, "natal", "2027-01-01")).toBeUndefined();
    expect(scheduleCustomLink(item, "recife", month)).toBeUndefined();
  });

  it("não mistura o Estoque com a frente operacional de Mossoró", () => {
    expect(identifyFront("Janeiro 27 Estoque Mossoró")).toBe("");
    expect(identifyFront("Janeiro 27 Mossoró")).toBe("Mossoró");
    expect(identifyFront("Janeiro 27 Estoque Mossoró VT")).toBe("VT");
  });

  it("valida a planilha regional e não redireciona o token do Google para outra fonte", () => {
    const env: Record<string, string> = {
      GOOGLE_SHEETS_RN_MAIN_ID: tab.spreadsheet_id,
      GOOGLE_SHEETS_RN_CONTROL_ID: "ID_SINTETICO_CONTROLE_RN",
      GOOGLE_SHEETS_CE_ID: "ID_SINTETICO_ESCALAS_CE",
    };
    const getEnv = (key: string) => env[key];
    expect(validateLinkedScheduleWorkbook("natal", tab, getEnv).label).toBe("Escalas RN");
    expect(() => validateLinkedScheduleWorkbook("fortaleza", tab, getEnv)).toThrow(
      /cidade selecionada/,
    );
    expect(() =>
      validateLinkedScheduleWorkbook(
        "natal",
        { ...tab, spreadsheet_id: env.GOOGLE_SHEETS_RN_CONTROL_ID! },
        getEnv,
      ),
    ).toThrow(/cidade selecionada/);
  });

  it.each([
    "Estoque Natal DEZ 26",
    "FORTALEZA de Estoque DEZ 26 5x2",
    "RECIFE de Estoque DEZ 26 5x2",
  ])("lê %s sem mesclar pessoas ou transformar validação/legenda em colaboradores", (title) => {
    const rows = parseLinkedScheduleSheet(roster, title, "2026-12");
    const merged = mergeSheets([rows], { city: "natal", sector: "estoque", linkedTab: true });
    expect(merged.dates).toEqual([month, "2026-12-02"]);
    expect(merged.people.map((row) => row.name)).toHaveLength(4);
    expect(merged.people.filter((row) => !row.login)).toHaveLength(2);
    expect(merged.people.find((row) => row.jobTitle === "Coordenador")?.assignments[month]).toBe(
      "M. 1",
    );
    expect(merged.entryCount).toBe(8);
    expect(() => parseLinkedScheduleSheet(roster, title, "2027-01")).toThrow(/outro mês/);
  });
});
