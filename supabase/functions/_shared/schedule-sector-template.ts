import type { Payload } from "./schedule-operational.ts";

type Summary =
  "Plantão" | "Folgas" | "Férias" | "Dias Trabalhados" | "Manhã" | "Tarde" | "Total" | "Folga fixa";
type Profile = {
  model: number;
  work?: "half-morning" | "morning-afternoon";
  summaries?: Summary[];
  dailyCoverage?: "shifts" | "morning" | "regular";
  expandIdentityGroups?: boolean;
};
const usual: Summary[] = ["Folgas", "Férias", "Dias Trabalhados", "Folga fixa"];
const duty: Summary[] = ["Plantão", ...usual];
const profiles: Record<string, Profile> = {
  "natal/mdu": { model: 1496288997 },
  "natal/vt": {
    model: 1528728468,
    summaries: ["Folgas", "Férias", "Manhã", "Tarde", "Total", "Folga fixa"],
    dailyCoverage: "shifts",
  },
  "natal/construcao": { model: 166139908 },
  "natal/desconexao": { model: 1820240124, dailyCoverage: "morning" },
  "mossoro/mossoro": { model: 139032102 },
  "fortaleza/instalacao": { model: 128807258, summaries: duty },
  "fortaleza/manutencao": {
    model: 1089923326,
    work: "morning-afternoon",
    summaries: ["Plantão", "Folgas", "Férias", "Dias Trabalhados", "Tarde", "Folga fixa"],
  },
  "fortaleza/desconexao": {
    model: 1994766634,
    work: "half-morning",
  },
  "fortaleza/supervisao": {
    model: 1776042900,
    summaries: ["Plantão", "Folgas", "Férias", "Dias Trabalhados"],
  },
  "recife/instalacao": {
    model: 181161827,
    work: "half-morning",
    summaries: duty,
    dailyCoverage: "regular",
    expandIdentityGroups: true,
  },
  "recife/desconexao": { model: 390522280, work: "half-morning" },
};

export const sectorProfile = (city: string, sector: string): Profile | undefined =>
  profiles[city + "/" + sector];
const column = (i: number): string =>
  (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const str = (s: string) => (s ? { userEnteredValue: { stringValue: s } } : {});
const formula = (s: string) => ({ userEnteredValue: { formulaValue: s } });
const serial = (d: string) => (Date.parse(d) - Date.UTC(1899, 11, 30)) / 86400000;
const number = (n: number) => ({ userEnteredValue: { numberValue: n } });
const rgb = (r: number, g: number, b: number) => ({ red: r / 255, green: g / 255, blue: b / 255 });
const ink = rgb(29, 39, 51);
const white = rgb(255, 255, 255);
const background = (rgbColor: ReturnType<typeof rgb>) => ({
  backgroundColorStyle: { rgbColor },
});
const shifts = ["M. 1", "M. 2", "M. 3", "M. 4", "T. 1", "T. 2", "T. 3", "T. 4"];
const shades: Record<string, number[]> = {
  "M. 1": [255, 191, 12],
  "M. 2": [255, 226, 153],
  "M. 3": [255, 226, 153],
  "M. 4": [255, 226, 153],
  "T. 1": [176, 211, 252],
  "T. 2": [176, 211, 252],
  "T. 3": [176, 211, 252],
  "T. 4": [176, 211, 252],
  Folga: [7, 160, 84],
  Férias: [181, 209, 252],
  AT: [209, 214, 221],
  FALTA: [244, 173, 173],
  PLANTÃO: [255, 191, 12],
};
type Model = {
  sheetId: number;
  index: number;
  rows: number;
  columns: number;
  header: unknown[];
  conditionalRules: number;
  columnGroups?: {
    depth: number;
    collapsed?: boolean;
    range: { dimension: string; startIndex?: number; endIndex?: number };
  }[];
};

export function sectorTemplateRequests(
  model: Model,
  profile: Profile,
  id: number,
  month: string,
  title: string,
  p: Payload,
  locale = "pt_BR",
  additionalHolidays: unknown = [],
) {
  const period = month.slice(0, 7);
  const first = period + "-01";
  const lastDate = new Date(first + "T12:00:00Z");
  lastDate.setUTCMonth(lastDate.getUTCMonth() + 1, 0);
  const last = lastDate.toISOString().slice(0, 10);
  const dates = p.dates;
  const n = p.people.length;
  if (
    !n ||
    n > 500 ||
    dates.length < 28 ||
    dates.length > 42 ||
    !dates.includes(first) ||
    !dates.includes(last) ||
    dates.some(
      (d, i) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
        !Number.isFinite(Date.parse(d)) ||
        (i > 0 && Date.parse(d) - Date.parse(dates[i - 1]!) !== 86400000),
    )
  )
    throw Error("Calendário ou equipe incompatível com o modelo do setor.");

  const h = model.header.map((v) => String(v ?? "").trim());
  const hasAux = ["Função", "Área", "Plantões"].includes(h[2] || "");
  const oldStart = hasAux ? 3 : 2;
  let oldEnd = oldStart;
  while (/^\d{1,2}(?:[/.-]\d{1,2})?$/.test(h[oldEnd] || "")) oldEnd++;
  const expected = profile.summaries || usual;
  const summary =
    expected.includes("Folga fixa") || !p.people.some((person) => person.fixedRest !== undefined)
      ? expected
      : [...expected, "Folga fixa" as const];
  const oldSummary = h.slice(oldEnd).filter(Boolean);
  const supervisor = profile.model === 1776042900 && h[0] === "Nome" && !h[1];
  if (
    (!supervisor && (h[0] !== "Login" || h[1] !== "Nome")) ||
    oldEnd - oldStart < 28 ||
    summary.some((label) => label !== "Folga fixa" && !oldSummary.includes(label)) ||
    model.columns < h.length
  )
    throw Error("O cabeçalho da aba modelo não corresponde ao setor. Nenhuma aba foi criada.");

  const requests: Record<string, unknown>[] = [];
  const rg = (r1: number, r2: number, c1: number, c2: number) => ({
    sheetId: id,
    startRowIndex: r1,
    endRowIndex: r2,
    startColumnIndex: c1,
    endColumnIndex: c2,
  });
  const dim = (dimension: "ROWS" | "COLUMNS", startIndex: number, endIndex: number) => ({
    sheetId: id,
    dimension,
    startIndex,
    endIndex,
  });
  requests.push({
    duplicateSheet: {
      sourceSheetId: model.sheetId,
      newSheetId: id,
      newSheetName: title,
      insertSheetIndex: model.index + 1,
    },
  });
  // Reabra os grupos herdados que escondem Login, Nome ou Função apenas na cópia,
  // antes que a inserção/remoção de dias altere os índices.
  for (const { range, depth, collapsed } of profile.expandIdentityGroups ? model.columnGroups ?? [] : []) {
    const start = range.startIndex ?? 0;
    const end = range.endIndex ?? model.columns;
    if (!collapsed || range.dimension !== "COLUMNS" || start >= oldStart ||
        start < 0 || end <= start || end > model.columns || depth < 1) continue;
    requests.push({
      updateDimensionGroup: {
        dimensionGroup: { range: dim("COLUMNS", start, end), depth, collapsed: false },
        fields: "collapsed",
      },
    });
  }
  // Mesclas do rodapé antigo podem atravessar as linhas da equipe nova.
  requests.push({ unmergeCells: { range: rg(0, model.rows, 0, model.columns) } });
  // Retire fórmulas condicionais ad hoc do mês antigo antes de mover colunas.
  for (let i = model.conditionalRules - 1; i >= 0; i--)
    requests.push({ deleteConditionalFormatRule: { sheetId: id, index: i } });

  const delta = dates.length - (oldEnd - oldStart);
  if (delta > 0)
    requests.push({
      insertDimension: {
        range: dim("COLUMNS", oldEnd - 1, oldEnd - 1 + delta),
        inheritFromBefore: true,
      },
    });
  if (delta < 0)
    requests.push({ deleteDimension: { range: dim("COLUMNS", oldEnd + delta, oldEnd) } });
  // Preserve a função usada na sincronização até nos modelos de duas colunas.
  if (!hasAux)
    requests.push({
      insertDimension: {
        range: dim("COLUMNS", 2, 3),
        inheritFromBefore: true,
      },
    });
  const shiftEnd = 3 + dates.length;
  const lastCol = shiftEnd + summary.length;
  const width = model.columns + delta + Number(!hasAux);
  if (width < lastCol)
    requests.push({
      appendDimension: { sheetId: id, dimension: "COLUMNS", length: lastCol - width },
    });
  const lastRow = n + 2;
  // Mesmo as frentes sem rodapé próprio precisam mostrar a contagem diária de M. 1.
  const dailyCoverage = profile.dailyCoverage ?? "regular";
  const coverageRows = dailyCoverage === "shifts" ? shifts.length + 1 : 1;
  const totalRows = Math.max(model.rows, lastRow + coverageRows + 2);
  if (totalRows > model.rows)
    requests.push({
      appendDimension: {
        sheetId: id,
        dimension: "ROWS",
        length: totalRows - model.rows,
      },
    });
  // Duplicação, limpeza e dados novos são um único batch. Nada é escrito na origem.
  requests.push(
    {
      updateCells: {
        range: { sheetId: id },
        fields: "userEnteredValue,note,dataValidation,textFormatRuns,chipRuns",
      },
    },
    {
      updateSheetProperties: {
        properties: {
          sheetId: id,
          gridProperties: {
            frozenRowCount: 2,
            frozenColumnCount: 3,
            hideGridlines: true,
          },
        },
        fields:
          "gridProperties.frozenRowCount,gridProperties.frozenColumnCount,gridProperties.hideGridlines",
      },
    },
    {
      updateDimensionProperties: {
        range: dim("COLUMNS", 0, lastCol),
        properties: { hiddenByUser: false },
        fields: "hiddenByUser",
      },
    },
  );
  const sep = locale === "pt_BR" ? ";" : ",";
  const startMonth = dates.indexOf(first) + 3;
  const endMonth = dates.indexOf(last) + 3;
  const holiday = new Set([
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
  const isSpecial = (d: string) => new Date(d).getUTCDay() === 0 || holiday.has(d.slice(5));
  const localHolidays = new Set(
    Array.isArray(additionalHolidays)
      ? additionalHolidays.filter(
          (day): day is string => typeof day === "string" && /^\d{2}-\d{2}$/.test(day),
        )
      : [],
  );
  const special = dates.flatMap((d, i) =>
    d.startsWith(period + "-") && isSpecial(d) ? [column(i + 3)] : [],
  );
  const startOffset = serial(dates[0]!) - serial(first);
  const anchor = startOffset === 0 ? "=B1" : `=B1${startOffset < 0 ? "" : "+"}${startOffset}`;
  const rows = [
    {
      values: [
        str("Mês-ano:"),
        number(serial(first)),
        {},
        ...dates.map((_, i) => formula(i === 0 ? anchor : `=${column(i + 2)}1+1`)),
      ],
    },
    {
      values: [
        str("Login"),
        str("Nome"),
        str(hasAux ? h[2]! : "Função"),
        ...dates.map((_, i) => formula(`=DAY(${column(i + 3)}1)`)),
        ...summary.map(str),
      ],
    },
    ...p.people.map((person, i) => {
      const row = i + 3;
      const range = column(startMonth) + row + ":" + column(endMonth) + row;
      const count = (code: string) => `COUNTIF(${range}${sep}"${code}")`;
      const morning = shifts.slice(0, 4).map(count).join("+");
      const afternoon = shifts.slice(4).map(count).join("+");
      const work =
        count("M. 1") +
        (profile.work === "half-morning"
          ? "+" + count("M. 2") + "/2"
          : profile.work === "morning-afternoon"
            ? "+" + count("T. 1")
            : "");
      const dutyTerms = [count("PLANTÃO") + ">0", ...special.map((c) => c + row + '="M. 1"')];
      const calculations: Record<Summary, string> = {
        Plantão: `IF(OR(${dutyTerms.join(sep)})${sep}"Sim"${sep}"Não")`,
        Folgas: count("Folga"),
        Férias: count("Férias"),
        "Dias Trabalhados": work,
        Manhã: morning,
        Tarde: profile.work === "morning-afternoon" ? count("T. 1") : afternoon,
        Total: morning + "+" + afternoon,
        "Folga fixa": "",
      };
      return {
        values: [
          str(person.login || ""),
          str(person.name),
          h[2] === "Plantões" && /^(0|[1-9]\d{0,3})$/.test(person.jobTitle)
            ? number(Number(person.jobTitle))
            : str(person.jobTitle),
          ...dates.map((d) => str(person.assignments[d] || "")),
          ...summary.map((label) =>
            label === "Folga fixa"
              ? str(person.fixedRest || "")
              : formula("=" + calculations[label]),
          ),
        ],
      };
    }),
  ];
  const endCoverage = lastRow + coverageRows;
  const daily = (i: number, code: string) => {
    const col = column(i + 3);
    return `COUNTIF(${col}$3:${col}$${lastRow}${sep}${code})`;
  };
  if (dailyCoverage === "shifts") {
    shifts.forEach((code, index) => {
      const row = lastRow + index + 1;
      rows.push({
        values: [
          str(index === 0 ? "Turno" : ""),
          {},
          str(code),
          ...dates.map((_, i) => formula("=" + daily(i, `$C${row}`))),
        ],
      });
    });
    rows.push({
      values: [
        str("Total"),
        {},
        {},
        ...dates.map((_, i) => {
          const col = column(i + 3);
          return formula(`=SUM(${col}${lastRow + 1}:${col}${endCoverage - 1})`);
        }),
      ],
    });
  } else {
    const includesM2 = dailyCoverage === "morning";
    rows.push({
      values: [
        {},
        str("Validação"),
        str(includesM2 ? "M. 1 + M. 2" : "M. 1"),
        ...dates.map((_, i) => formula(
          "=" + daily(i, '"M. 1"') + (includesM2 ? "+" + daily(i, '"M. 2"') : ""),
        )),
      ],
    });
  }

  requests.push({
    updateCells: {
      start: { sheetId: id, rowIndex: 0, columnIndex: 0 },
      rows,
      fields: "userEnteredValue",
    },
  });
  const style = (
    range: ReturnType<typeof rg>,
    userEnteredFormat: Record<string, unknown>,
    fields: string,
  ) =>
    requests.push({
      repeatCell: {
        range,
        cell: { userEnteredFormat },
        fields,
      },
    });
  const colorsAndText =
    "userEnteredFormat(backgroundColor,backgroundColorStyle,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)";
  const textStyle = (rgbColor: ReturnType<typeof rgb>, bold: boolean) => ({
    fontFamily: "Arial",
    fontSize: 10,
    bold,
    foregroundColorStyle: { rgbColor },
  });
  const layout = (
    fill: ReturnType<typeof rgb>,
    color: ReturnType<typeof rgb>,
    bold: boolean,
    alignment = "CENTER",
  ) => ({
    ...background(fill),
    textFormat: textStyle(color, bold),
    horizontalAlignment: alignment,
    verticalAlignment: "MIDDLE",
    wrapStrategy: "CLIP",
  });

  // Remove o rodapé vazio herdado e atinge apenas a cópia. Bordas da tabela são preservadas.
  requests.push({
    repeatCell: {
      range: rg(lastRow, totalRows, 0, Math.max(width, lastCol)),
      cell: {},
      fields: "userEnteredFormat",
    },
  });
  style(rg(0, 2, 0, lastCol), layout(rgb(0, 0, 0), white, true), colorsAndText);
  style(rg(2, lastRow, 0, 2), layout(rgb(97, 97, 97), white, true, "LEFT"), colorsAndText);
  style(rg(2, lastRow, 2, lastCol), layout(white, ink, false), colorsAndText);
  if (coverageRows) {
    // O modelo pode ter linhas de rodapé ocultas; mostre somente o novo total na cópia.
    requests.push({
      updateDimensionProperties: {
        range: dim("ROWS", lastRow, endCoverage),
        properties: { hiddenByUser: false },
        fields: "hiddenByUser",
      },
    });
    style(
      rg(lastRow, endCoverage, 0, shiftEnd),
      layout(rgb(235, 240, 245), ink, true),
      colorsAndText,
    );
    if (dailyCoverage === "shifts")
      style(
        rg(endCoverage - 1, endCoverage, 0, shiftEnd),
        layout(rgb(55, 65, 81), white, true),
        colorsAndText,
      );
    requests.push({
      updateBorders: {
        range: rg(lastRow, endCoverage, 0, shiftEnd),
        bottom: { style: "SOLID", colorStyle: { rgbColor: rgb(191, 200, 209) } },
        innerHorizontal: { style: "SOLID", colorStyle: { rgbColor: rgb(191, 200, 209) } },
      },
    });
  }
  for (const [range, pattern] of [
    [rg(0, 1, 1, 2), "dd/mm/yyyy"],
    [rg(0, 1, 3, shiftEnd), "ddd"],
  ] as const)
    style(range, { numberFormat: { type: "DATE", pattern } }, "userEnteredFormat.numberFormat");
  style(
    rg(1, 2, 3, shiftEnd),
    { numberFormat: { type: "NUMBER", pattern: "0" } },
    "userEnteredFormat.numberFormat",
  );
  const body = rg(2, lastRow, 3, shiftEnd);
  const nameWidth = Math.min(
    440,
    Math.max(285, ...p.people.map(({ name }) => name.length * 8 + 20)),
  );
  for (const [start, end, pixelSize] of [
    [0, 1, 90],
    [1, 2, nameWidth],
    [2, 3, h[2] === "Plantões" ? 90 : 134],
    [3, shiftEnd, 49],
    [shiftEnd, lastCol, 126],
  ] as const) {
    requests.push({
      updateDimensionProperties: {
        range: dim("COLUMNS", start, end),
        properties: { pixelSize },
        fields: "pixelSize",
      },
    });
  }
  requests.push(
    {
      updateDimensionProperties: {
        range: dim("ROWS", 0, endCoverage),
        properties: { hiddenByUser: false, pixelSize: 20 },
        fields: "hiddenByUser,pixelSize",
      },
    },
    { setBasicFilter: { filter: { range: rg(1, lastRow, 0, lastCol) } } },
  );
  const codes = [
    ...new Set([
      ...Object.keys(shades),
      ...(profile.dailyCoverage ? ["IMP", "LCC.", "BH"] : []),
      ...p.codes,
      ...p.people.flatMap((a) => Object.values(a.assignments)),
    ]),
  ]
    .filter(Boolean)
    .slice(0, 100);
  requests.push({
    setDataValidation: {
      range: body,
      rule: {
        condition: {
          type: "ONE_OF_LIST",
          values: codes.map((userEnteredValue) => ({ userEnteredValue })),
        },
        strict: false,
        showCustomUi: true,
      },
    },
  });
  dates.forEach((d, i) => {
    if (isSpecial(d) || localHolidays.has(d.slice(5)))
      style(
        rg(0, 2, 3 + i, 4 + i),
        { textFormat: textStyle(rgb(255, 72, 72), true) },
        "userEnteredFormat.textFormat",
      );
  });
  for (const [code, color] of Object.entries(shades))
    requests.push({
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [body],
          booleanRule: {
            condition: { type: "TEXT_EQ", values: [{ userEnteredValue: code }] },
            format: { backgroundColor: rgb(color[0]!, color[1]!, color[2]!) },
          },
        },
      },
    });
  return requests;
}
