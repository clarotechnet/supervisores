import { mock } from "./supabase-mock.ts";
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

const month = "2027-01-01";
const draftId = "20000000-0000-0000-0000-000000000017";
const title = "Janeiro 27 Estoque Recife";
const workbook = "ID_SINTETICO_ESCALAS_PE";
const draftAt = "2026-12-15T12:01:00Z";
const linkAt = "2026-12-15T12:02:00Z";
const dates = Array.from({ length: 31 }, (_, i) => "2027-01-" + String(i + 1).padStart(2, "0"));
const payload = {
  dates,
  codes: ["M. 1", "Folga"],
  people: [{
    name: "PESSOA TESTE",
    login: "00009",
    jobTitle: "Estoque",
    fixedRest: "Sábado",
    assignments: Object.fromEntries(dates.map((date) => [
      date,
      [0, 6].includes(new Date(date).getUTCDay()) || date === month ? "Folga" : "M. 1",
    ])),
  }],
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

async function publish({
  role = "admin", blockers = false, altered = false, missingRpc = false, missingLink = false,
} = {}) {
  mock.role = role;
  mock.status = "active";
  mock.authenticated = true;
  mock.rpcCalls = [];
  mock.queryError = null;
  mock.rpcError = missingRpc ? { code: "PGRST202", message: "missing RPC" } : null;
  mock.mutationCalls = [];
  mock.rowsByTable = {
    schedule_generation_drafts: {
      id: draftId, city: "recife", sector: "estoque", status: "draft", archived_at: null,
      schedule_month: month, updated_at: draftAt, payload,
      warnings: blockers ? [{ level: "blocking", message: "Fixture" }] : [],
    },
    schedule_custom_front_links: missingLink ? null : {
      city: "recife", schedule_month: month, updated_at: linkAt, spreadsheet_id: workbook, sheet_id: 123,
    },
  };
  const env = [
    "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN", "GOOGLE_SHEETS_PE_ID",
  ];
  const before = env.map((key) => Deno.env.get(key));
  env.forEach((key) => Deno.env.set(key, key.endsWith("_PE_ID") ? workbook : "fixture"));
  const savedFetch = globalThis.fetch;
  const google: string[] = [];
  globalThis.fetch = ((url, init) => {
    const address = String(url);
    if (address.includes("oauth2.googleapis.com")) return Promise.resolve(Response.json({ access_token: "fixture" }));
    assert(address.includes("/spreadsheets/" + workbook), "publicação consultou outro arquivo");
    assert(!init?.method || init.method === "GET", "publicação escreveu no Google");
    google.push(address);
    if (address.includes("/values/")) {
      assert(decodeURIComponent(address).includes(title), "leu a aba errada");
      const other = structuredClone(payload);
      if (altered) other.people[0]!.assignments[month] = "M. 1";
      return Promise.resolve(Response.json({ values: officialMonthValues(other, month) }));
    }
    return Promise.resolve(Response.json({ sheets: [{ properties: { title, sheetId: 123 } }] }));
  }) as typeof fetch;
  try {
    const response = await handler(new Request("https://fixture.invalid", {
      method: "POST",
      headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" },
      body: JSON.stringify({ action: "publish_estoque", draftId }),
    }));
    return { response, body: await response.json(), google };
  } finally {
    mock.rowsByTable = {};
    globalThis.fetch = savedFetch;
    env.forEach((key, i) => before[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, before[i]!));
  }
}

Deno.test("Estoque aprova exatamente a versão salva e usa uma única RPC com a aba em leitura", async () => {
  const result = await publish();
  assert(result.response.status === 200 && result.body.published && result.body.officialId, JSON.stringify(result.body));
  const call = mock.rpcCalls[0];
  assert(result.google.length === 2 && !mock.mutationCalls.length && mock.rpcCalls.length === 1 &&
    call?.name === "schedule_estoque_publish" && call.args.p_draft_id === draftId &&
    call.args.p_expected_draft_at === draftAt && call.args.p_expected_link_at === linkAt &&
    call.args.p_sheet_title === title, "faltou transação única ou checagem de concorrência");
});

Deno.test("Estoque não publica sem permissão, vínculo, versão limpa ou Sheets correspondente", async () => {
  for (const [scenario, status] of [
    [{ role: "supervisor" }, 403], [{ missingLink: true }, 409], [{ blockers: true }, 409],
  ] as const) {
    const r = await publish(scenario);
    assert(r.response.status === status && !r.google.length && !mock.rpcCalls.length, JSON.stringify(r.body));
  }
  const altered = await publish({ altered: true });
  assert(altered.response.status === 409 && !mock.rpcCalls.length &&
    /não corresponde/.test(altered.body.error), JSON.stringify(altered.body));
});

Deno.test("Estoque informa o SQL necessário sem publicar por um caminho alternativo", async () => {
  const result = await publish({ missingRpc: true });
  assert(result.response.status === 409 && /20261215130321/.test(result.body.error) &&
    mock.rpcCalls.length === 1 && !mock.mutationCalls.length, JSON.stringify(result.body));
});
