import { mock } from "./supabase-mock.ts";
import { officialMonthValues } from "../../supabase/functions/_shared/schedule-google-source.ts";
import type { Payload } from "../../supabase/functions/_shared/schedule-operational.ts";

type Handler = (request: Request) => Promise<Response>;
let handler: Handler;
const serve = Deno.serve;
try {
  Deno.serve = ((callback: Handler) => {
    handler = callback;
    return {};
  }) as unknown as typeof Deno.serve;
  await import("../../supabase/functions/schedule-sync/index.ts");
} finally {
  Deno.serve = serve;
}

function assert(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}

Deno.test(
  "Atualizar via API preserva logins compartilhados e pessoas sem TOA na Adesão RN",
  async () => {
    mock.role = "admin";
    mock.status = "active";
    mock.authenticated = true;
    mock.mutationCalls = [];
    mock.rpcCalls = [];
    mock.queryError = null;
    const month = "2026-12-01";
    const title = "Dezembro 26 Adesão-Serviço";
    const assignments = { [month]: "M. 1", "2026-12-02": "Folga" };
    const payload: Payload = {
      dates: Object.keys(assignments),
      codes: ["M. 1", "Folga"],
      people: [
        {
          name: "PESSOA SEM LOGIN A",
          jobTitle: "",
          login: "FORA TOA",
          fixedRest: "Terça",
          assignments,
        },
        {
          name: "PESSOA SEM LOGIN B",
          jobTitle: "",
          login: "FORA TOA",
          fixedRest: "Quinta",
          assignments,
        },
        { name: "TÉCNICO A", jobTitle: "", login: "ZFIXTURE", fixedRest: "Quarta", assignments },
        { name: "AUXILIAR B", jobTitle: "", login: "ZFIXTURE", fixedRest: "Quarta", assignments },
      ],
    };
    const envNames = [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "GOOGLE_REFRESH_TOKEN",
      "GOOGLE_SHEETS_RN_MAIN_ID",
    ];
    const envBefore = envNames.map((name) => Deno.env.get(name));
    envNames.forEach((name) => Deno.env.set(name, "fixture"));
    const fetch = globalThis.fetch;
    globalThis.fetch = (async (url, init) => {
      const address = String(url);
      if (address.includes("oauth2.googleapis.com/token"))
        return Response.json({ access_token: "fixture" });
      assert(address.includes("sheets.googleapis.com/v4/spreadsheets/fixture"), "wrong workbook");
      assert(!init?.method || init.method === "GET", "sync tried to write to Google");
      if (address.includes("/values/")) {
        assert(decodeURIComponent(address).includes(title), "wrong tab");
        return Response.json({ values: officialMonthValues(payload, month) });
      }
      return Response.json({
        properties: { title: "Escalas RN" },
        sheets: [{ properties: { title, sheetId: 9 } }],
      });
    }) as typeof globalThis.fetch;
    try {
      const response = await handler(
        new Request("https://fixture.invalid/", {
          method: "POST",
          headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" },
          body: JSON.stringify({ city: "natal", front: "adesao-servico", scheduleMonth: month }),
        }),
      );
      const body = await response.json();
      assert(
        response.status === 200 && body.employeeCount === 4 && body.entryCount === 8,
        "wrong sync totals",
      );
      assert(mock.mutationCalls.length === 1 && mock.rpcCalls.length === 0, "unexpected writes");
      const saved = mock.mutationCalls[0]!;
      assert(
        saved.table === "schedule_uploads" && saved.operation === "upsert",
        "wrong persistence",
      );
      const { people } = (saved.values as { payload: Payload }).payload;
      assert(people.filter((p) => p.login === "ZFIXTURE").length === 2, "shared pair was merged");
      assert(people.filter((p) => !p.login).length === 2, "FORA TOA turned into an identity");
      assert(
        people.find((p) => p.name === "PESSOA SEM LOGIN A")?.fixedRest === "Terça",
        "fixed day changed",
      );
    } finally {
      globalThis.fetch = fetch;
      envNames.forEach((name, i) => {
        const value = envBefore[i];
        if (value === undefined) Deno.env.delete(name);
        else Deno.env.set(name, value);
      });
    }
  },
);

Deno.test(
  "frentes cadastradas vinculam e atualizam somente a aba e a competência exatas",
  async () => {
    const spreadsheetId = "ID_SINTETICO_ESCALAS_NATAL";
    const month = "2026-12-01";
    const revision = "2026-12-01T12:00:00.000Z";
    const title = "Estoque Natal DEZ 26";
    const linked = {
      city: "natal",
      schedule_month: month,
      spreadsheet_id: spreadsheetId,
      sheet_id: 17,
      updated_at: revision,
    };
    const envValues: Record<string, string> = {
      SUPABASE_URL: "https://fixture.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "fixture",
      GOOGLE_CLIENT_ID: "fixture",
      GOOGLE_CLIENT_SECRET: "fixture",
      GOOGLE_REFRESH_TOKEN: "fixture",
      GOOGLE_SHEETS_RN_MAIN_ID: spreadsheetId,
      GOOGLE_SHEETS_CE_ID: "ID_SINTETICO_ESCALAS_FORTALEZA",
    };
    const previous = Object.keys(envValues).map((key) => [key, Deno.env.get(key)] as const);
    for (const [key, value] of Object.entries(envValues)) Deno.env.set(key, value);
    mock.role = "admin";
    mock.status = "active";
    mock.authenticated = true;
    mock.rpcError = null;
    mock.queryError = null;
    mock.rpcCalls = [];
    mock.mutationCalls = [];
    mock.queryCalls = [];
    const fetch = globalThis.fetch;
    let googleCalls = 0;
    let openedTabs: string[] = [];
    let sourceMonth = month;
    globalThis.fetch = (async (url, init) => {
      const address = String(url);
      googleCalls++;
      if (address.includes("oauth2.googleapis.com/token")) {
        return Response.json({ access_token: "fixture" });
      }
      assert(!init?.method || init.method === "GET", "vínculo tentou alterar o Google");
      assert(
        address.includes("sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId),
        "planilha errada",
      );
      if (address.includes("/values/")) {
        openedTabs.push(decodeURIComponent(address));
        return Response.json({
          values: [
            ["Mês-ano:", sourceMonth, "", "", "", 46388, 46389],
            ["Login", "Nome", "Função", 30, 31, 46388, 46389, "Folga fixa"],
            ["FORA TOA", "Pessoa teste A", "", "M. 1", "Folga", "Folga", "M. 1", "Quinta"],
            [
              "FORA TOA",
              "Pessoa teste B",
              "Coordenador",
              "M. 1",
              "M. 1",
              "Folga",
              "Folga",
              "Sábado",
            ],
            ["", "Validação", "", 2, 1, 0, 1],
          ],
        });
      }
      return Response.json({
        properties: { title: "Escalas RN" },
        sheets: [
          { properties: { title: "Estoque rascunho DEZ 26", sheetId: 5 } },
          { properties: { title, sheetId: 17 } },
          { properties: { title: "Dezembro 26 Adesão-Serviço", sheetId: 19 } },
        ],
      });
    }) as typeof globalThis.fetch;

    const call = (body: Record<string, unknown>) =>
      handler(
        new Request("https://fixture.invalid", {
          method: "POST",
          headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" },
          body: JSON.stringify({ city: "natal", scheduleMonth: month, ...body }),
        }),
      );
    const linkRequest = {
      action: "link-front",
      label: "Estoque",
      sheetUrl: "https://docs.google.com/spreadsheets/d/" + spreadsheetId + "/edit#gid=17",
    };
    try {
      mock.role = "supervisor";
      assert((await call(linkRequest)).status === 403, "supervisor cadastrou frente");
      assert(googleCalls === 0 && mock.rpcCalls.length === 0, "fez requisição sem permissão");
      mock.role = "admin";
      assert(
        (await call({ ...linkRequest, city: "fortaleza" })).status === 400,
        "aceitou outra planilha",
      );
      assert(googleCalls === 0, "consultou a planilha errada");
      assert(
        (await call({ ...linkRequest, sheetUrl: linkRequest.sheetUrl.replace("gid=17", "gid=19") }))
          .status === 400,
        "aceitou aba da Adesão",
      );
      assert(openedTabs.length === 0, "leu dados de uma aba de frente padrão");
      const linkedResult = await call(linkRequest);
      assert(
        linkedResult.status === 200 && (await linkedResult.json()).front === "estoque",
        "não vinculou a frente",
      );
      assert(mock.rpcCalls[0]?.name === "schedule_link_custom_front", "RPC de vínculo ausente");
      assert(mock.rpcCalls[0]?.args.p_sheet_id === 17, "gid errado");
      assert(!mock.mutationCalls.length, "cadastrar já importou a escala");
      assert(
        openedTabs.every((item) => item.includes(title)),
        "leu aba que não foi pedida",
      );

      openedTabs = [];
      mock.rowsByTable.schedule_custom_front_links = null;
      const callsBefore = googleCalls;
      assert(
        (await call({ front: "estoque", scheduleMonth: "2027-01" })).status === 404,
        "importou mês não vinculado",
      );
      assert(googleCalls === callsBefore, "consultou o Google sem vínculo");
      mock.rowsByTable.schedule_custom_front_links = linked;
      const response = await call({ front: "estoque" });
      assert(
        response.status === 200 && (await response.json()).employeeCount === 2,
        "não importou o Estoque",
      );
      const saved = mock.rpcCalls.find(
        (entry) => entry.name === "schedule_apply_custom_front_sync",
      );
      assert(
        saved?.args.p_expected_updated_at === revision && saved.args.p_month === month,
        "escopo ou revisão não validada",
      );
      const payload = saved.args.p_payload as Payload;
      assert(
        payload.people.length === 2 && payload.people.every((person) => !person.login),
        "sem login uniu cadastros",
      );
      assert(
        payload.dates.join(",") === "2026-12-30,2026-12-31,2027-01-01,2027-01-02" &&
          payload.people[1]?.fixedRest === "Sábado" &&
          payload.people[1]?.assignments["2027-01-02"] === "Folga",
        "perdeu a extensão de janeiro ou a folga fixa da aba vinculada",
      );
      assert(openedTabs.length === 1 && openedTabs[0]?.includes(title), "leu mais de uma aba");
      sourceMonth = "01/01/2027";
      assert((await call({ front: "estoque" })).status === 400, "aceitou aba de outro mês");
      assert(
        mock.rpcCalls.filter((entry) => entry.name === "schedule_apply_custom_front_sync")
          .length === 1,
        "gravou após mudança do mês",
      );
    } finally {
      globalThis.fetch = fetch;
      for (const [key, value] of previous) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
      delete mock.rowsByTable.schedule_custom_front_links;
    }
  },
);
