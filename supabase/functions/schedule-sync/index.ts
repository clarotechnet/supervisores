import { createClient } from "https://esm.sh/@supabase/supabase-js@2.111.0";
import {
  requireScheduleManagement,
  ScheduleScopeForbidden,
} from "../_shared/schedule-scope-access.ts";
import {
  RESERVED_SCHEDULE_FRONTS,
  scheduleCustomFrontIdentity,
  scheduleTabFromUrl,
  type ScheduleCustomFrontLink,
} from "../_shared/schedule-custom-front.ts";
import {
  CITY_SOURCES,
  CITY_FRONTS,
  FRONT_LABELS,
  text,
  googleAccessToken,
  loadLinkedScheduleSource,
  loadScheduleSources,
  mergeSheets,
  ScheduleLinkedTabError,
  validateLinkedScheduleWorkbook,
} from "../_shared/schedule-google-source.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function customFrontError(error: { code: string; message: string }) {
  if (error.code === "23505")
    return json(409, { error: "Esta aba já está vinculada a outra cidade, frente ou mês." });
  if (error.code === "40001") return json(409, { error: error.message });
  if (error.code === "42501") return json(403, { error: error.message });
  if (error.code === "22023" || error.code === "55000") return json(400, { error: error.message });
  if (["42P01", "PGRST202", "PGRST205"].includes(error.code)) {
    return json(503, { error: "O cadastro de frentes ainda não foi instalado neste ambiente." });
  }
  throw error;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json(405, { error: "Método não permitido." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = request.headers.get("Authorization");
  if (!supabaseUrl || !serviceRoleKey || !authorization) {
    return json(401, { error: "Requisição não autorizada." });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const jwt = authorization.replace(/^Bearer\s+/i, "");
  const { data: authData, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !authData.user) return json(401, { error: "Sessão inválida." });
  const { data: requester } = await admin
    .from("profiles")
    .select("role,status")
    .eq("id", authData.user.id)
    .maybeSingle();
  const canSync =
    requester?.status === "active" &&
    (requester.role === "admin" || requester.role === "supervisor");
  if (!canSync) {
    return json(403, { error: "Apenas gestores e supervisores ativos podem atualizar escalas." });
  }

  let body: {
    action?: unknown;
    city?: unknown;
    front?: unknown;
    scheduleMonth?: unknown;
    label?: unknown;
    sheetUrl?: unknown;
    expectedUpdatedAt?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json(400, { error: "Corpo da requisição inválido." });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json(400, { error: "Corpo inválido." });
  }
  const action = body.action ?? "sync";
  const city = text(body.city).toLowerCase();
  const requestedFrontSlug = text(body.front).toLowerCase();
  const frontSlug = requestedFrontSlug === "controle" ? "controle-operacional" : requestedFrontSlug;
  const monthRaw = text(body.scheduleMonth);
  const scheduleMonth = /^20\d{2}-(0[1-9]|1[0-2])(?:-01)?$/.test(monthRaw)
    ? `${monthRaw.slice(0, 7)}-01`
    : "";
  const expectedPeriod = scheduleMonth.slice(0, 7);
  if (!Object.hasOwn(CITY_SOURCES, city) || !scheduleMonth) {
    return json(400, { error: "Cidade ou mês inválido." });
  }

  try {
    if (action === "link-front") {
      if (requester!.role !== "admin") {
        return json(403, { error: "Somente administradores ativos podem cadastrar frentes." });
      }
      const front = scheduleCustomFrontIdentity(body.label);
      if (!front || RESERVED_SCHEDULE_FRONTS.has(front.sector)) {
        return json(400, { error: "Informe um nome válido, diferente das frentes padrão." });
      }
      const tab = scheduleTabFromUrl(body.sheetUrl);
      if (!tab)
        return json(400, { error: "Cole o link do Google Sheets com a aba selecionada (gid)." });
      const expected = body.expectedUpdatedAt ?? null;
      if (
        expected !== null &&
        (typeof expected !== "string" || !Number.isFinite(Date.parse(expected)))
      ) {
        return json(400, { error: "Atualize a página para recuperar o vínculo da frente." });
      }
      validateLinkedScheduleWorkbook(city, tab);
      await loadLinkedScheduleSource(city, tab, expectedPeriod, await googleAccessToken());
      const { error } = await admin.rpc("schedule_link_custom_front", {
        p_actor: authData.user.id,
        p_sector: front.sector,
        p_label: front.label,
        p_city: city,
        p_month: scheduleMonth,
        p_spreadsheet_id: tab.spreadsheet_id,
        p_sheet_id: tab.sheet_id,
        p_expected_updated_at: expected,
      });
      if (error) return customFrontError(error);
      return json(200, { ok: true, city, front: front.sector, scheduleMonth });
    }

    const legacy = CITY_FRONTS[city]?.includes(frontSlug) === true;
    if (
      action !== "sync" ||
      (!legacy &&
        (!/^[a-z0-9][a-z0-9-]{1,79}$/.test(frontSlug) || RESERVED_SCHEDULE_FRONTS.has(frontSlug)))
    ) {
      return json(400, { error: "Frente ou operação inválida." });
    }

    requireScheduleManagement(requester!.role, frontSlug);
    let link: ScheduleCustomFrontLink | null = null;
    if (!legacy) {
      const { data, error } = await admin
        .from("schedule_custom_front_links")
        .select("city,schedule_month,spreadsheet_id,sheet_id,updated_at")
        .eq("city", city)
        .eq("sector", frontSlug)
        .eq("schedule_month", scheduleMonth)
        .maybeSingle();
      if (error) return customFrontError(error);
      if (!data) return json(404, { error: "Nenhuma aba vinculada a esta frente, cidade e mês." });
      const configured = data as ScheduleCustomFrontLink;
      validateLinkedScheduleWorkbook(city, configured);
      link = configured;
    }
    const token = await googleAccessToken();
    const sources = link
      ? [await loadLinkedScheduleSource(city, link, expectedPeriod, token)]
      : await loadScheduleSources(city, frontSlug, expectedPeriod, token);
    const parsedSheets = sources.map((source) => source.parsed);
    const sourceLabels = new Set(sources.map((source) => source.sourceLabel));

    if (parsedSheets.length === 0) {
      return json(404, {
        error: `Nenhuma aba de ${FRONT_LABELS[frontSlug]} para ${expectedPeriod} foi encontrada nas planilhas configuradas.`,
      });
    }

    const merged = mergeSheets(parsedSheets, { city, sector: frontSlug, linkedTab: !!link });
    const sourceSheet = parsedSheets
      .map((item) => item.title)
      .join(" | ")
      .slice(0, 255);
    const sourceFile = `Google Sheets · ${[...sourceLabels].join(" + ")}`.slice(0, 255);
    const payload = { dates: merged.dates, people: merged.people, codes: merged.codes };
    if (link) {
      const { error } = await admin.rpc("schedule_apply_custom_front_sync", {
        p_actor: authData.user.id,
        p_sector: frontSlug,
        p_city: city,
        p_month: scheduleMonth,
        p_expected_updated_at: link.updated_at,
        p_sheet_title: sourceSheet,
        p_employee_count: merged.people.length,
        p_entry_count: merged.entryCount,
        p_payload: payload,
      });
      if (error) return customFrontError(error);
    } else {
      const { error: upsertError } = await admin.from("schedule_uploads").upsert(
        {
          city,
          sector: frontSlug,
          schedule_month: scheduleMonth,
          source_file: sourceFile,
          source_sheet: sourceSheet,
          employee_count: merged.people.length,
          entry_count: merged.entryCount,
          payload,
          imported_by: authData.user.id,
          imported_at: new Date().toISOString(),
        },
        { onConflict: "city,sector,schedule_month" },
      );
      if (upsertError) throw upsertError;
    }

    return json(200, {
      ok: true,
      city,
      front: frontSlug,
      scheduleMonth,
      employeeCount: merged.people.length,
      entryCount: merged.entryCount,
      sourceSheets: parsedSheets.map((item) => item.title),
    });
  } catch (error) {
    if (error instanceof ScheduleScopeForbidden) return json(403, { error: error.message });
    if (error instanceof ScheduleLinkedTabError) return json(400, { error: error.message });
    const message =
      error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : "Falha ao sincronizar as escalas.";
    return json(502, { error: message.slice(0, 1000) });
  }
});
