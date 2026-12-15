import { mock } from "./supabase-mock.ts";
import type { Payload } from "../../supabase/functions/_shared/schedule-operational.ts";
import { officialMonthValues } from "../../supabase/functions/_shared/schedule-google-source.ts";

let handler: (request: Request) => Promise<Response>;
const serve = Deno.serve;
try {
  Deno.serve = ((callback: typeof handler) => {
    handler = callback;
    return {};
  }) as unknown as typeof Deno.serve;
  await import("../../supabase/functions/schedule-operational/index.ts");
} finally {
  Deno.serve = serve;
}

const rn = "ID_SINTETICO_ESCALAS_RN";
const scopes = {
  natal: { label: "Natal", env: "GOOGLE_SHEETS_RN_MAIN_ID", spreadsheet: rn, sheetId: 17 },
  mossoro: { label: "Mossoró", env: "GOOGLE_SHEETS_RN_MAIN_ID", spreadsheet: rn, sheetId: 71 },
  fortaleza: {
    label: "Fortaleza",
    env: "GOOGLE_SHEETS_CE_ID",
    spreadsheet: "ID_SINTETICO_ESCALAS_CE",
    sheetId: 52,
  },
  recife: {
    label: "Recife",
    env: "GOOGLE_SHEETS_PE_ID",
    spreadsheet: "ID_SINTETICO_ESCALAS_PE",
    sheetId: 72,
  },
} as const;
type City = keyof typeof scopes;
const newTitle = "Janeiro 27 Estoque Natal";
const draftId = "20000000-0000-0000-0000-000000000013";
const target = "2027-01-01";
const previous = "2026-12-01";
const days = (period: string, count: number) =>
  Array.from({ length: count }, (_, i) => period + "-" + String(i + 1).padStart(2, "0"));
const january = days("2027-01", 31);
const december = days("2026-12", 31);
const plan: Payload = {
  dates: january,
  codes: ["M. 1", "Folga"],
  people: [
    {
      name: "PESSOA TESTE",
      login: "00042",
      fixedRest: "Sábado",
      jobTitle: "",
      assignments: Object.fromEntries(
        january.map((d) => [
          d,
          [0, 6].includes(new Date(d).getUTCDay()) || d === target ? "Folga" : "M. 1",
        ]),
      ),
    },
  ],
};
const monthSource: Payload = {
  ...plan,
  dates: december,
  people: plan.people.map((p) => ({
    ...p,
    assignments: Object.fromEntries(december.map((d) => [d, "M. 1"])),
  })),
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

async function create({
  city = "natal" as City,
  admin = true,
  existingLink = false,
  duplicateTab = false,
  rejectBatch = false,
  linkRace = false,
  missingBase = false,
  wrongCityTab = false,
  wrongWorkbook = false,
  extraTitle = "",
} = {}) {
  const { env: workbookEnv, spreadsheet, sheetId, label } = scopes[city];
  const model = {
    title: "Estoque " + (wrongCityTab ? "Natal" : label) + " DEZ 26",
    sheetId,
    index: 1,
  };
  mock.role = admin ? "admin" : "supervisor";
  mock.status = "active";
  mock.authenticated = true;
  mock.queryError = null;
  mock.rpcError = linkRace ? { code: "40001", message: "Vínculo alterado" } : null;
  mock.rpcCalls = [];
  mock.mutationCalls = [];
  mock.queryCalls = [];
  mock.rowsByTable = {
    schedule_generation_drafts: {
      id: draftId,
      city,
      sector: "estoque",
      schedule_month: target,
      status: "draft",
      archived_at: null,
      payload: plan,
      policy_snapshot: {},
    },
    schedule_custom_fronts: { label: "Estoque" },
    schedule_operational_sheets: null,
  };
  mock.customLinksByMonth = {
    ...(!missingBase && {
      [previous]: {
        city,
        schedule_month: previous,
        spreadsheet_id: wrongWorkbook ? rn : spreadsheet,
        sheet_id: model.sheetId,
        updated_at: "2026-12-14T12:00:00Z",
      },
    }),
    ...(existingLink
      ? {
          [target]: {
            city,
            schedule_month: target,
            spreadsheet_id: spreadsheet,
            sheet_id: 18,
          },
        }
      : {}),
  };
  const env = [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
    workbookEnv,
  ];
  const oldEnv = env.map((key) => Deno.env.get(key));
  env.forEach((key) => Deno.env.set(key, key === workbookEnv ? spreadsheet : "fixture"));
  const requests: Array<Record<string, unknown>[]> = [];
  const reads: string[] = [];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = (async (url, init) => {
    const address = String(url);
    if (address.includes("oauth2.googleapis.com"))
      return Response.json({ access_token: "fixture" });
    assert(
      address.startsWith("https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheet),
      "usou outro workbook",
    );
    if (init?.method === "POST") {
      assert(address.endsWith(":batchUpdate"), "mais de uma etapa de escrita no Sheets");
      requests.push(JSON.parse(String(init.body)).requests);
      return rejectBatch
        ? Response.json({ error: "fixture: lote recusado" }, { status: 400 })
        : Response.json({ replies: [] });
    }
    reads.push(address);
    if (address.includes("/values/")) {
      assert(decodeURIComponent(address).includes(model.title), "leu aba que não é o modelo");
      if (decodeURIComponent(address).includes("!2:2"))
        return Response.json({
          values: [
            [
              "Login",
              "Nome",
              "Função",
              ...december.map((d) => Number(d.slice(8))),
              "01/01",
              "02/01",
              "Folgas",
              "Férias",
              "Dias Trabalhados",
              "Folga fixa",
            ],
          ],
        });
      return Response.json({ values: officialMonthValues(monthSource, previous) });
    }
    return Response.json({
      properties: { locale: "pt_BR", title: "Fixture" },
      sheets: [
        { properties: { ...model, gridProperties: { rowCount: 1000, columnCount: 40 } } },
        ...(duplicateTab || extraTitle
          ? [{ properties: { title: extraTitle || "Estoque " + label + " JAN 27", sheetId: 18 } }]
          : []),
      ],
    });
  }) as typeof globalThis.fetch;
  try {
    const response = await handler(
      new Request("https://fixture.invalid", {
        method: "POST",
        headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", draftId }),
      }),
    );
    return { response, body: await response.json(), requests, reads };
  } finally {
    globalThis.fetch = oldFetch;
    mock.customLinksByMonth = null;
    env.forEach((key, i) =>
      oldEnv[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, oldEnv[i]!),
    );
  }
}

Deno.test("Estoque: cria aba só do novo mês e a vincula sem sincronizar ou publicar", async () => {
  const { response, body, requests } = await create();
  assert(response.status === 200 && body.tab === newTitle, JSON.stringify(body));
  assert(requests.length === 1, "não formou um lote único");
  const batch = requests[0]!;
  const clone = batch[0]?.duplicateSheet as {
    sourceSheetId: number;
    newSheetName: string;
    newSheetId: number;
  };
  assert(
    clone.sourceSheetId === scopes.natal.sheetId && clone.newSheetName === newTitle,
    "modelo ou nome incorreto",
  );
  assert(
    batch.slice(1).every((req) => JSON.stringify(req).includes(`"sheetId":${clone.newSheetId}`)),
    "escrita atingiu outra aba",
  );
  const cells = JSON.stringify(batch.find((req) => (req.updateCells as { rows?: unknown })?.rows));
  assert(
    cells.includes('"formulaValue":"=DAY(D1)"') &&
      cells.includes("Validação") &&
      cells.includes("PESSOA TESTE") &&
      cells.includes('"stringValue":"00042"') &&
      cells.includes('"stringValue":"Sábado"'),
    "cabeçalho, equipe ou folga fixa não preservados",
  );
  const link = mock.rpcCalls[0];
  assert(
    mock.rpcCalls.length === 1 &&
      link?.name === "schedule_link_custom_front" &&
      link.args.p_expected_updated_at === null &&
      link.args.p_sheet_id === clone.newSheetId &&
      link.args.p_city === "natal" &&
      link.args.p_sector === "estoque" &&
      link.args.p_month === target,
    "vínculo novo não foi registrado ou permite sobrescrita",
  );
  assert(!mock.mutationCalls.length, "criação não deve gravar uma escala publicada");
});

for (const city of ["fortaleza", "recife", "mossoro"] as const) {
  Deno.test("Estoque: cria e vincula no arquivo certo para " + city, async () => {
    const scope = scopes[city];
    const extraTitle = city === "mossoro" ? newTitle : "";
    const r = await create({ city, extraTitle });
    assert(
      r.response.status === 200 && r.body.tab === "Janeiro 27 Estoque " + scope.label,
      JSON.stringify(r.body),
    );
    const calls = mock.queryCalls.filter((call) => call.table === "schedule_custom_front_links");
    assert(
      calls.length === 2 &&
        calls.every((call) => call.filters.city === city && call.filters.sector === "estoque") &&
        calls[0]?.filters.schedule_month === target &&
        calls[1]?.filters.schedule_month === previous,
      "buscou vínculos de outro escopo",
    );
    const clone = r.requests[0]?.[0]?.duplicateSheet as {
      sourceSheetId?: number;
      newSheetId?: number;
    };
    const link = mock.rpcCalls[0];
    assert(
      r.requests.length === 1 &&
        clone.sourceSheetId === scope.sheetId &&
        mock.rpcCalls.length === 1 &&
        link?.name === "schedule_link_custom_front" &&
        link.args.p_city === city &&
        link.args.p_spreadsheet_id === scope.spreadsheet &&
        link.args.p_sheet_id === clone.newSheetId,
      "duplicou outro modelo ou vinculou outra cidade",
    );
  });
}

Deno.test(
  "Estoque: exige modelo próprio, inclusive nas cidades que compartilham arquivo",
  async () => {
    const missing = await create({ city: "mossoro", missingBase: true });
    assert(
      missing.response.status === 409 &&
        /mês anterior desta cidade/.test(missing.body.error) &&
        !missing.reads.length &&
        !missing.requests.length &&
        !mock.rpcCalls.length,
      "tentou usar o modelo de outra cidade por falta de base",
    );
    const wrongSheet = await create({ city: "mossoro", wrongCityTab: true });
    assert(
      wrongSheet.response.status === 409 &&
        /outra cidade/.test(wrongSheet.body.error) &&
        !wrongSheet.requests.length &&
        !mock.rpcCalls.length,
      "aceitou Estoque Natal para Mossoró",
    );
    const wrongFile = await create({ city: "recife", wrongWorkbook: true });
    assert(
      wrongFile.response.status === 409 &&
        !wrongFile.reads.length &&
        !wrongFile.requests.length &&
        !mock.rpcCalls.length,
      "aceitou buscar dados em outro arquivo",
    );
  },
);

Deno.test("Estoque: reabre a aba vinculada e bloqueia uma aba mensal feita à mão", async () => {
  const linked = await create({ existingLink: true });
  assert(
    linked.response.status === 200 && linked.body.existing && linked.body.url.endsWith("#gid=18"),
    "não retornou aba vinculada",
  );
  assert(
    !linked.requests.length && !linked.reads.length && !mock.rpcCalls.length,
    "tentativa repetida consultou ou alterou a planilha",
  );
  const duplicate = await create({ duplicateTab: true });
  assert(
    duplicate.response.status === 409 && !duplicate.requests.length && !mock.rpcCalls.length,
    "tentou copiar a escala apesar de já existir uma aba do mês",
  );
});

Deno.test("Estoque: preserva permissões, atomicidade no Sheets e vínculo concorrente", async () => {
  const denied = await create({ admin: false });
  assert(
    denied.response.status === 403 &&
      !denied.requests.length &&
      !denied.reads.length &&
      !mock.rpcCalls.length,
    "supervisor conseguiu criar vínculo",
  );
  const aborted = await create({ rejectBatch: true });
  assert(
    aborted.response.status === 502 && !mock.rpcCalls.length,
    "vinculou uma aba que não foi criada",
  );
  const race = await create({ linkRace: true });
  assert(
    race.response.status === 409 &&
      race.requests.length === 1 &&
      mock.rpcCalls.length === 1 &&
      mock.rpcCalls[0]?.args.p_expected_updated_at === null &&
      race.body.url?.includes("#gid="),
    "mudança concorrente não foi preservada ou aba nova não é recuperável",
  );
});
