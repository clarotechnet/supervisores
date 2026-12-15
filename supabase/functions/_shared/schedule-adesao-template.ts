import type { Payload } from "./schedule-operational.ts";
import { namedScheduleMonthTitle } from "./schedule-month-title.ts";
export { matchesOperationalTitle } from "./schedule-month-title.ts";

const months = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];
const weekdays = ["dom.", "seg.", "ter.", "qua.", "qui.", "sex.", "sáb."];
const holidays = new Set([
  "01-01",
  "04-21",
  "05-01",
  "09-07",
  "10-12",
  "11-02",
  "11-15",
  "11-20",
  "12-25",
]);
const summaries = ["Plantão", "Folgas", "Férias", "Dias Trabalhados", "Folga fixa"];
const shifts = [
  "M. 1",
  "M. 2",
  "M. 3",
  "M. 4",
  "T. 1",
  "T. 2",
  "T. 3",
  "T. 4",
  "IMP",
  "Folga",
  "Férias",
  "LCC.",
  "BH",
  "FALTA",
  "AT",
];
const colors: Record<string, [number, number, number]> = {
  "M. 1": [255, 191, 12],
  Folga: [7, 160, 84],
  Férias: [181, 209, 252],
  AT: [209, 214, 221],
};

export const usesAdesaoTemplate = (city: string, sector: string) =>
  city === "natal" && sector === "adesao-servico";
export function adesaoTitle(month: string) {
  const title = namedScheduleMonthTitle("natal", "adesao-servico", month);
  if (!title) throw Error("Competência inválida.");
  return title;
}
export function previousAdesaoTitle(month: string) {
  const [year, m] = month.split("-").map(Number);
  return adesaoTitle(new Date(Date.UTC(year!, m! - 2, 1)).toISOString().slice(0, 7));
}
type Template = { sheetId: number; index: number; columns: number; header: unknown[] };
const column = (i: number): string =>
  (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const str = (s: string) => (s ? { userEnteredValue: { stringValue: s } } : {});
const formula = (s: string) => ({ userEnteredValue: { formulaValue: s } });
const weekday = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDay();
const br = (iso: string) => iso.slice(8, 10) + "/" + iso.slice(5, 7);

export function adesaoTemplateRequests(
  template: Template,
  newId: number,
  month: string,
  payload: Payload,
  locale = "pt_BR",
) {
  const period = month.slice(0, 7);
  const oldEnd = template.header.indexOf("Plantão", 3);
  if (
    template.header.slice(0, 3).join("|") !== "Login|Nome|Área" ||
    oldEnd < 31 ||
    oldEnd > 45 ||
    template.header.slice(oldEnd, oldEnd + 5).join("|") !== summaries.join("|") ||
    oldEnd + 5 > template.columns
  )
    throw Error("A aba modelo de Adesão não tem o cabeçalho esperado. Nenhuma aba foi criada.");
  const dates = payload.dates;
  const nextMonth = new Date(period + "-01T12:00:00Z");
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 0);
  const lastDay = nextMonth.toISOString().slice(0, 10);
  const people = payload.people;
  if (
    !people.length ||
    people.length > 500 ||
    dates.length < 28 ||
    dates.length > 42 ||
    !dates.includes(period + "-01") ||
    !dates.includes(lastDay) ||
    dates.some(
      (d, i) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
        Number.isNaN(weekday(d)) ||
        (i > 0 && Date.parse(d) - Date.parse(dates[i - 1]!) !== 86400000),
    )
  )
    throw Error("Calendário ou equipe incompatível com o modelo de Adesão.");

  const sep = locale === "pt_BR" ? ";" : ",";
  const end = 3 + dates.length;
  const delta = end - oldEnd;
  const rg = (r1: number, r2: number, c1: number, c2: number) => ({
    sheetId: newId,
    startRowIndex: r1,
    endRowIndex: r2,
    startColumnIndex: c1,
    endColumnIndex: c2,
  });
  const requests: Record<string, unknown>[] = [
    {
      duplicateSheet: {
        sourceSheetId: template.sheetId,
        newSheetId: newId,
        newSheetName: adesaoTitle(month),
        insertSheetIndex: template.index + 1,
      },
    },
  ];
  if (delta > 0)
    requests.push({
      insertDimension: {
        range: {
          sheetId: newId,
          dimension: "COLUMNS",
          startIndex: oldEnd - 1,
          endIndex: oldEnd - 1 + delta,
        },
        inheritFromBefore: true,
      },
    });
  if (delta < 0)
    requests.push({
      deleteDimension: {
        range: {
          sheetId: newId,
          dimension: "COLUMNS",
          startIndex: end,
          endIndex: oldEnd,
        },
      },
    });
  // Clear copied historical values and notes, not widths, borders, fonts or the freeze.
  requests.push({ updateCells: { range: { sheetId: newId }, fields: "userEnteredValue,note" } });

  const lastRow = people.length + 2;
  const calendar = dates.map((date, i) => ({ date, col: column(i + 3) }));
  const duty = calendar.filter(
    ({ date }) =>
      date.startsWith(period + "-") && (weekday(date) === 0 || holidays.has(date.slice(5))),
  );
  const count = (range: string, code: string) => `COUNTIF(${range}${sep}"${code}")`;
  const rows = [
    {
      values: [
        str("Mês-ano:"),
        str("01/" + period.slice(5) + "/" + period.slice(0, 4)),
        {},
        ...dates.map((d) => str(weekdays[weekday(d)]!)),
      ],
    },
    {
      values: [
        "Login",
        "Nome",
        "Área",
        ...dates.map((d) => (d.startsWith(period + "-") ? String(Number(d.slice(8))) : br(d))),
        ...summaries,
      ].map(str),
    },
    ...people.map((p, i) => {
      const row = i + 3;
      const first = column(3 + dates.indexOf(period + "-01"));
      const last = column(3 + dates.indexOf(lastDay));
      const range = first + row + ":" + last + row;
      const dutyCells = duty.map(({ col }) => col + row + '="M. 1"');
      const condition = dutyCells.length ? `OR(${dutyCells.join(sep)})` : "FALSE";
      return {
        values: [
          str(p.login || ""),
          str(p.name),
          str(p.jobTitle),
          ...dates.map((d) => str(p.assignments[d] || "")),
          formula(`=IF(${condition}${sep}"Sim"${sep}"Não")`),
          formula("=" + count(range, "Folga")),
          formula("=" + count(range, "Férias")),
          formula("=" + count(range, "M. 1")),
          str(p.fixedRest || ""),
        ],
      };
    }),
    {
      values: [
        {},
        str("Validação"),
        str("M. 1"),
        ...calendar.map(({ col }) => formula("=" + count(col + "3:" + col + lastRow, "M. 1"))),
      ],
    },
    ...[
      ["M. 1", "Manhã (08:00 - 17:20)"],
      ["Folga", "Folga"],
      ["Férias", "Férias"],
      [],
      [
        "",
        "Plantões " + months[Number(period.slice(5)) - 1]!.toLowerCase() + " " + period.slice(0, 4),
      ],
      ["Dia", "Qtd."],
    ].map((cells) => ({ values: cells.map(str) })),
    ...duty.map(({ date, col }) => ({
      values: [str(br(date)), formula("=" + count(col + "3:" + col + lastRow, "M. 1"))],
    })),
  ];
  requests.push({
    updateCells: {
      start: { sheetId: newId, rowIndex: 0, columnIndex: 0 },
      rows,
      fields: "userEnteredValue",
    },
  });
  const shiftsRange = rg(2, lastRow, 3, end);
  requests.push({
    repeatCell: {
      range: shiftsRange,
      cell: {
        userEnteredFormat: { backgroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } },
      },
      fields: "userEnteredFormat.backgroundColor,userEnteredFormat.backgroundColorStyle",
    },
  });
  requests.push({
    setDataValidation: {
      range: shiftsRange,
      rule: {
        condition: {
          type: "ONE_OF_LIST",
          values: [...new Set([...shifts, ...payload.codes.filter(Boolean)])].map(
            (userEnteredValue) => ({ userEnteredValue }),
          ),
        },
        strict: false,
        showCustomUi: true,
      },
    },
  });
  for (const [code, [red, green, blue]] of Object.entries(colors)) {
    requests.push({
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [shiftsRange],
          booleanRule: {
            condition: { type: "TEXT_EQ", values: [{ userEnteredValue: code }] },
            format: { backgroundColor: { red: red / 255, green: green / 255, blue: blue / 255 } },
          },
        },
      },
    });
  }
  return requests;
}
