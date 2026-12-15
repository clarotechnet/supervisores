import { mock } from "./supabase-mock.ts";
import {
  officialMonthValues,
  officialMonthTitle,
} from "../../supabase/functions/_shared/schedule-google-source.ts";
import sectorModels from "../fixtures/schedule-sector-headers.json" with { type: "json" };
import { namedScheduleMonthTitle } from "../../supabase/functions/_shared/schedule-month-title.ts";
const dates = Array.from({ length: 31 }, (_, i) => "2026-12-" + String(i + 1).padStart(2, "0"));
const payload = {
  dates,
  codes: ["M. 1"],
  people: [
    {
      name: "FIXTURE",
      login: "ZFIXTURE",
      jobTitle: "TEST",
      assignments: Object.fromEntries(
        dates.map((d) => {
          const weekday = new Date(d + "T12:00:00Z").getUTCDay();
          return [d, weekday === 2 || weekday === 3 ? "Folga" : "M. 1"];
        }),
      ),
    },
  ],
};
type Handler = (request: Request) => Promise<Response>;
let handler: Handler;
const serve = Deno.serve;
try {
  Deno.serve = ((callback: Handler) => {
    handler = callback;
    return {};
  }) as unknown as typeof Deno.serve;
  await import("../../supabase/functions/schedule-operational/index.ts");
} finally {
  Deno.serve = serve;
}
function assert(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
async function run(
  action: "create" | "publish" | "sync",
  existing = false,
  includeRevision = true,
  sector: "vt" | "desconexao" | "instalacao" = "vt",
  namesReady = true,
  modifyRows?: (rows: unknown[][]) => void,
) {
  mock.role = "admin";
  mock.status = "active";
  mock.authenticated = true;
  mock.queryError = null;
  mock.rpcError = null;
  mock.auditError = null;
  mock.mutationCalls = [];
  mock.rpcCalls = [];
  const month = action === "publish" ? "2026-12" : "2027-01";
  const tab = officialMonthTitle(sector, month);
  const city = sector === "instalacao" ? "recife" : "natal";
  const workbookEnv = city === "recife" ? "GOOGLE_SHEETS_PE_ID" : "GOOGLE_SHEETS_RN_MAIN_ID";
  mock.namedMonthTitle = namesReady ? namedScheduleMonthTitle(city, sector, month) : null;
  const expectedTab = mock.namedMonthTitle || tab;
  const plan =
    action !== "publish"
      ? {
          ...payload,
          dates: dates.map((d) => month + d.slice(7)),
          people: payload.people.map((person) => ({
            ...person,
            jobTitle: sector === "vt" ? (action === "sync" ? "1" : "2") : "",
            assignments: Object.fromEntries(
              Object.entries(person.assignments).map(([d, code]) => [month + d.slice(7), code]),
            ),
          })),
        }
      : payload;
  const modelId = sector === "vt" ? 1528728468 : sector === "instalacao" ? 181161827 : 1820240124;
  const model = sectorModels.find((m) => m.sheetId === modelId)!;
  const modelTitle = sector === "vt" ? "VT DEZ 26" : sector === "instalacao"
    ? "Recife - Instalação DEZ 26"
    : "Desconexão DEZ 26";
  mock.sheet = {
    id: "20000000-0000-0000-0000-000000000001",
    draft_id: "20000000-0000-0000-0000-000000000001",
    city,
    sector,
    schedule_month: month + "-01",
    payload: plan,
    planned_payload: plan,
    current_payload: plan,
    policy_snapshot: action === "create" ? { rule: { additionalHolidays: ["01-06"] } } : {},
    status: "draft",
    archived_at: null,
    spreadsheet_id: "official-fixture",
    sheet_tab: tab,
    updated_at: "2026-10-28T12:00:00Z",
  };
  mock.rowsByTable = action === "create" ? { schedule_operational_sheets: null } : {};
  const fetch = globalThis.fetch,
    names = [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "GOOGLE_REFRESH_TOKEN",
      workbookEnv,
    ],
    previous = names.map((n) => Deno.env.get(n));
  names.forEach((n) =>
    Deno.env.set(n, n === workbookEnv ? "official-fixture" : "fixture"),
  );
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  globalThis.fetch = (async (url, init) => {
    const address = String(url),
      method = init?.method || "GET",
      body = init?.body && String(init.body).startsWith("{") ? JSON.parse(String(init.body)) : null;
    calls.push({ url: address, method, body });
    if (address.includes("oauth2")) return Response.json({ access_token: "fixture" });
    assert(address.includes("/spreadsheets/official-fixture"), "not official workbook");
    if (address.includes("/values/")) {
      const range = decodeURIComponent(address);
      const values: unknown[][] = range.includes("!2:2")
        ? [model.header]
        : range.includes(modelTitle)
          ? officialMonthValues(payload, "2026-12")
          : officialMonthValues(plan, month);
      if (action === "sync") modifyRows?.(values);
      return Response.json({ values });
    }
    if (address.endsWith(":batchUpdate") && body?.requests) return Response.json({ replies: [] });
    return Response.json({
      properties: { title: "Official fixture", locale: "pt_BR" },
      sheets: [
        {
          properties: {
            title: modelTitle,
            sheetId: modelId,
            index: model.index,
            gridProperties: { rowCount: model.rows, columnCount: model.columns },
          },
          conditionalFormats: Array.from({ length: model.conditionalRules }, () => ({})),
        },
        ...(existing ? [{ properties: { title: tab, sheetId: 92 } }] : []),
      ],
    });
  }) as typeof globalThis.fetch;
  try {
    const response = await handler(
      new Request("https://fixture.invalid", {
        method: "POST",
        headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          ...(action === "create" || includeRevision ? { draftId: mock.sheet.id } : {}),
          sheetId: mock.sheet.id,
        }),
      }),
    );
    return { response, body: await response.json(), calls, tab: expectedTab, modelId };
  } finally {
    globalThis.fetch = fetch;
    mock.rowsByTable = {};
    mock.namedMonthTitle = null;
    names.forEach((n, i) =>
      previous[i] === undefined ? Deno.env.delete(n) : Deno.env.set(n, previous[i]!),
    );
  }
}
for (const sector of ["vt", "desconexao"] as const) {
  Deno.test(`nova escala de ${sector} cria só a aba mensal formatada, sem publicar`, async () => {
    const r = await run("create", false, true, sector);
    assert(r.response.status === 200 && r.body.tab === r.tab, JSON.stringify(r.body));
    const writes = r.calls.filter((c) => c.method !== "GET" && !c.url.includes("oauth2"));
    assert(
      writes.length === 1 && writes[0]?.url.endsWith(":batchUpdate"),
      "duplicação e formatação precisam estar no mesmo lote",
    );
    const batch = writes[0]?.body?.requests as Array<Record<string, unknown>>;
    const copy = batch[0]?.duplicateSheet as { sourceSheetId: number; newSheetId: number };
    assert(
      copy?.sourceSheetId === r.modelId && copy.newSheetId !== r.modelId,
      "usou a aba modelo errada",
    );
    assert(
      batch.slice(1).every((req) => JSON.stringify(req).includes(`"sheetId":${copy.newSheetId}`)),
      "escrita fora da nova aba",
    );
    const values = JSON.stringify(
      batch.find((req) => (req.updateCells as { rows?: unknown })?.rows),
    );
    assert(
      values.includes('"formulaValue":"=B1"') && values.includes('"formulaValue":"=DAY(D1)"'),
      "cabeçalho desconectado da competência",
    );
    assert(
      values.includes(sector === "vt" ? "COUNTIF(D$3:D$3;$C4)" : "M. 1 + M. 2"),
      "quadro de cobertura ausente",
    );
    assert(!JSON.stringify(r.calls).includes("PLANEJADA"), "parallel planning tab created");
    assert(
      mock.mutationCalls.some(
        (c) =>
          c.table === "schedule_operational_sheets" &&
          (c.values as Record<string, unknown>).spreadsheet_id === "official-fixture",
      ),
      "wrong stored workbook",
    );
    assert(mock.rpcCalls.every((call) => call.name === "schedule_month_display_title"),
      "creation approved automatically");
  });
}
Deno.test("nomes mensais entram em vigor após o SQL e respeitam abas no padrão antigo", async () => {
  const created = await run("create", false, true, "vt", true);
  assert(created.response.status === 200 && created.body.tab === "Janeiro 27 VT",
    JSON.stringify(created.body));
  const existing = await run("create", true, true, "vt", true);
  assert(existing.response.status === 409 && existing.calls.every((c) =>
    c.method === "GET" || c.url.includes("oauth2")), "aba no padrão antigo foi duplicada");
});
Deno.test("Recife Instalação cria Janeiro 27 Instalação com a Validação abaixo da equipe", async () => {
  const r = await run("create", false, true, "instalacao");
  assert(r.response.status === 200 && r.body.tab === "Janeiro 27 Instalação", JSON.stringify(r.body));
  const batch = r.calls.find((call) => call.url.endsWith(":batchUpdate"))?.body?.requests;
  assert(JSON.stringify(batch).includes("Validação"), "faltou a validação diária no lote");
  assert(JSON.stringify(batch).includes("Plantão"), "perdeu a coluna de plantões da Instalação");
});
Deno.test("sem o SQL de nomes, explica o requisito antes de criar uma aba no nome errado", async () => {
  const r = await run("create", false, true, "instalacao", false);
  assert(
    r.response.status === 409 &&
      r.body.error.includes("20261214180059_schedule_named_month_tabs.sql") &&
      r.body.error.includes("Janeiro 27 Instalação") && !r.calls.length && !mock.mutationCalls.length,
    JSON.stringify(r.body),
  );
});
Deno.test("aba oficial existente impede outra cópia ou sobrescrita", async () => {
  const r = await run("create", true);
  assert(r.response.status === 409, "duplicate accepted");
  assert(
    r.calls.every((c) => c.method === "GET" || c.url.includes("oauth2")),
    "existing tab modified",
  );
});
Deno.test("admin publica VT explicitamente e Google permanece somente leitura", async () => {
  const r = await run("publish");
  assert(r.response.status === 200 && r.body.published === true, "publication failed");
  assert(
    mock.rpcCalls[0]?.name === "schedule_operational_publish_revision",
    "no atomic revision publication",
  );
  assert(
    r.calls.every((c) => c.method === "GET" || c.url.includes("oauth2")),
    "publication wrote Google",
  );
});

Deno.test("VT Natal sincroniza os dias mesmo com a contagem de Plantões editada na aba vinculada", async () => {
  const updateDutyCount = (rows: unknown[][]) => {
    rows[1]![2] = "Plantões";
    rows[2]![2] = 2;
    rows[2]![3] = "FALTA";
  };
  const r = await run("sync", false, false, "vt", true, updateDutyCount);
  assert(r.response.status === 200 && r.body.changes === 1, JSON.stringify(r.body));
  const call = mock.rpcCalls[0];
  assert(mock.rpcCalls.length === 1 && call?.name === "schedule_operational_apply_sync",
    "a alteração do quadro de Plantões foi tratada como alteração de cadastro");
  const data = call.args.p_payload as typeof payload;
  assert(data.people[0]?.login === "ZFIXTURE" && data.people[0]?.jobTitle === "1" &&
    data.people[0]?.assignments["2027-01-01"] === "FALTA", "identificação ou turno incorretos");
  assert(r.calls.every((c) => c.method === "GET" || c.url.includes("oauth2")),
    "a sincronização tentou editar a planilha");

  const wrongLogin = await run("sync", false, false, "vt", true, (rows) => {
    updateDutyCount(rows);
    rows[2]![0] = "ZOUTRO";
  });
  assert(wrongLogin.response.status === 409 && !mock.rpcCalls.length,
    "uma alteração real de identificação passou pela sincronização");
});

Deno.test("cliente anterior ainda publica VT sem draftId e sem gravar no Google", async () => {
  const r = await run("publish", false, false);
  assert(r.response.status === 200 && r.body.published === true, "legacy publication failed");
  assert(mock.rpcCalls[0]?.name === "schedule_operational_publish", "legacy RPC changed");
  assert(
    r.calls.every((c) => c.method === "GET" || c.url.includes("oauth2")),
    "legacy publication wrote Google",
  );
});
