import {
  sectorProfile,
  sectorTemplateRequests,
} from "../_shared/schedule-sector-template.ts";
import {
  adesaoTemplateRequests,
  previousAdesaoTitle,
  usesAdesaoTemplate,
} from "../_shared/schedule-adesao-template.ts";
import { matchesOperationalTitle, namedScheduleMonthTitle } from "../_shared/schedule-month-title.ts";
import { controlMonthCreationRequests } from "../_shared/schedule-control-formulas.ts";
import {
  reviewSchedulePublication,
  validatePublicationException,
  InvalidPublicationException,
  type PublicationExceptionInput,
} from "../_shared/schedule-publication-exception.ts";
import { type AnalysisRule } from "../_shared/schedule-ai-analysis.ts";
import {
  scheduleCoveragePolicy,
  usesFortalezaInstallationDutyCoverage,
  usesMossoroSaturdayCompensation,
} from "../_shared/schedule-coverage-policy.ts";
import {
  deleteOperationalMonth,
  inspectOperationalMonth,
  ScheduleDeletionError,
} from "../_shared/schedule-month-delete.ts";
import {
  sourceSpreadsheet,
  officialMonthTitle,
  parseOfficialMonthTab,
  loadScheduleSources,
  loadLinkedScheduleSource,
  validateLinkedScheduleWorkbook,
  extractPeriod,
  ScheduleLinkedTabError,
  googleAccessToken,
} from "../_shared/schedule-google-source.ts";
import {
  ESTOQUE_FIRST_GENERATION_MONTH,
  estoqueTabMatchesCity,
  isEstoqueSchedule,
  isEstoqueTabTitle,
  scheduleCustomTabUrl,
  type ScheduleCustomFrontLink,
} from "../_shared/schedule-custom-front.ts";
import { estoqueTabMatchesDraft } from "../_shared/schedule-estoque-publication.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.111.0";
import {
  requireScheduleManagement,
  ScheduleScopeForbidden,
} from "../_shared/schedule-scope-access.ts";
import {
  operationalFromDraft,
  operationalWithTrailingWeek,
  operationalValues,
  operationalFormattedValues,
  isOpenScheduleRosterMonth,
  parseUpdatedSheet,
  type Payload,
} from "../_shared/schedule-operational.ts";
import { operationalSheetFormatting } from "../_shared/schedule-operational-format.ts";
import {
  CONTROL_EXPECTED_MASTER_ID,
  controlTemplateTab,
  usesControlMaster,
  controlMonthTabName,
  parseControlMonthTab,
  readControlMonthSource,
  controlMonthFormatting,
} from "../_shared/schedule-operational-master.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};
const json = (status: number, value: Record<string, unknown>) =>
  new Response(JSON.stringify(value), { status, headers: CORS });
const validUuid = (x: unknown): x is string =>
  typeof x === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);

async function googleToken() {
  const client_id = Deno.env.get("GOOGLE_CLIENT_ID");
  const client_secret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  const refresh_token = Deno.env.get("GOOGLE_REFRESH_TOKEN");
  if (!client_id || !client_secret || !refresh_token)
    throw Error("Credenciais do Google indisponíveis na Edge Function.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id,
      client_secret,
      refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const body = (await response.json()) as { access_token?: string; error_description?: string };
  if (!response.ok || !body.access_token)
    throw Error(body.error_description || "Não foi possível renovar a autenticação Google.");
  return body.access_token;
}
async function googleJson(url: string, token: string, method = "GET", body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const details = (await response.text()).slice(0, 500);
    throw Error("Google Sheets (" + response.status + "): " + details);
  }
  return await response.json();
}
const tabUrl = (spreadsheetId: string, tab: string) =>
  "https://sheets.googleapis.com/v4/spreadsheets/" +
  encodeURIComponent(spreadsheetId) +
  "/values/" +
  encodeURIComponent("'" + tab.replace(/'/g, "''") + "'");
const arrays = (value: unknown): unknown[][] =>
  Array.isArray(value) ? (value as unknown[][]) : [];
const title = (s: string) => s.replace(/[^\p{L}\p{N} _.-]/gu, " ").slice(0, 60);
function snapshot(draft: { payload: unknown; policy_snapshot: unknown }, trailingOnly = false): Payload {
  const p = draft.payload as Payload;
  const raw = (draft.policy_snapshot || {}) as Record<string, unknown>;
  const outside = raw["outsideAssignments"];
  const build = trailingOnly ? operationalWithTrailingWeek : operationalFromDraft;
  return build(
    p,
    arrays(raw["calendarWeeks"]) as string[][],
    Array.isArray(outside) ? (outside as Record<string, string>[]) : [],
  );
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Método não permitido." });
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!supabaseUrl || !serviceKey || !bearer) return json(401, { error: "Sessão não informada." });
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const {
    data: { user },
    error: authError,
  } = await admin.auth.getUser(bearer);
  if (authError || !user) return json(401, { error: "Sessão inválida." });
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("role,status")
    .eq("id", user.id)
    .maybeSingle();
  if (
    profileError ||
    profile?.status !== "active" ||
    !["admin", "supervisor"].includes(profile.role)
  )
    return json(403, {
      error: "Somente administradores ou supervisores ativos podem gerenciar planilhas.",
    });

  let params: {
    action?: string;
    draftId?: string;
    sheetId?: string;
    scheduleId?: string;
    confirmation?: string;
    confirmedGridId?: number;
    expectedUpdatedAt?: string;
    exception?: unknown;
  };
  try {
    params = await req.json();
  } catch {
    return json(400, { error: "Requisição inválida." });
  }
  if (!params || typeof params !== "object") return json(400, { error: "Requisição inválida." });
  const action = params.action;
  if (
    !["create", "sync", "publish", "review_publish", "publish_estoque", "delete", "inspect_delete", "read"].includes(
      action || "",
    )
  )
    return json(400, { error: "Ação desconhecida." });
  if (
    (action === "publish" ||
      action === "publish_estoque" ||
      action === "review_publish" ||
      action === "delete" ||
      action === "inspect_delete") &&
    profile.role !== "admin"
  )
    return json(403, {
      error: "Apenas administrador pode aprovar/publicar ou excluir uma escala oficial.",
    });
  if ((action === "create" || action === "publish_estoque") && !validUuid(params.draftId))
    return json(400, { error: "Rascunho inválido." });
  if (
    (action === "sync" ||
      action === "publish" ||
      action === "review_publish" ||
      action === "delete" ||
      action === "inspect_delete" ||
      action === "read") &&
    !validUuid(params.sheetId)
  )
    return json(400, { error: "Planilha operacional inválida." });
  if (action === "publish" && params.draftId !== undefined && !validUuid(params.draftId))
    return json(400, { error: "Versão selecionada inválida." });

  if (action === "review_publish" && !validUuid(params.draftId))
    return json(400, { error: "Versão selecionada inválida." });
  let publicationException: PublicationExceptionInput | undefined;
  if (params.exception !== undefined) {
    if (action !== "publish" || !validUuid(params.draftId))
      return json(400, { error: "A ressalva exige uma versão selecionada para publicação." });
    try {
      publicationException = validatePublicationException(params.exception);
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : "Ressalva inválida." });
    }
  }

  if (
    action === "delete" &&
    (!validUuid(params.scheduleId) ||
      typeof params.confirmation !== "string" ||
      params.confirmation.length > 60)
  )
    return json(400, { error: "Escala ou confirmação de exclusão inválida." });

  try {
    if (action === "publish_estoque") {
      const { data: draft, error } = await admin
        .from("schedule_generation_drafts")
        .select("id,city,sector,schedule_month,status,archived_at,updated_at,warnings,payload")
        .eq("id", params.draftId)
        .maybeSingle();
      if (error) throw error;
      if (!draft || !isEstoqueSchedule(draft.city, draft.sector))
        return json(404, { error: "Versão do Estoque não encontrada." });
      if (draft.status !== "draft" || draft.archived_at ||
          draft.schedule_month.slice(0, 7) < ESTOQUE_FIRST_GENERATION_MONTH)
        return json(409, { error: "Esta versão do Estoque não pode ser publicada. Confira o histórico." });
      if (
        Array.isArray(draft.warnings) &&
        draft.warnings.some((notice: { level?: unknown } | null) => notice?.level === "blocking")
      )
        return json(409, { error: "Revise as pendências e salve uma nova versão antes de publicar." });

      const { data: link, error: linkError } = await admin
        .from("schedule_custom_front_links")
        .select("city,schedule_month,spreadsheet_id,sheet_id,updated_at")
        .eq("city", draft.city)
        .eq("sector", draft.sector)
        .eq("schedule_month", draft.schedule_month)
        .maybeSingle();
      if (linkError) throw linkError;
      if (!link) return json(409, { error: "Crie ou vincule a aba do mês no Sheets antes de publicar." });
      const { parsed } = await loadLinkedScheduleSource(
        draft.city,
        link as ScheduleCustomFrontLink,
        draft.schedule_month.slice(0, 7),
        await googleToken(),
      );
      if (!estoqueTabMatchesDraft(draft.payload as Payload, parsed))
        return json(409, {
          error: "A aba do Sheets não corresponde à versão selecionada. Confira as diferenças. Para trazer edições feitas diretamente na aba ao painel, use Atualizar via API.",
        });
      const { data: officialId, error: publishError } = await admin.rpc("schedule_estoque_publish", {
        p_draft_id: draft.id,
        p_actor_id: user.id,
        p_expected_draft_at: draft.updated_at,
        p_expected_link_at: link.updated_at,
        p_sheet_title: parsed.title,
      });
      if (publishError?.code === "PGRST202")
        return json(409, {
          error: "Aplique 20261215130321_schedule_estoque_publish.sql no Supabase antes de aprovar. Nenhuma escala foi alterada.",
        });
      if (publishError)
        return json(publishError.code === "42501" ? 403 : 409, { error: publishError.message });
      if (!officialId) throw Error("O servidor não confirmou a publicação do Estoque.");
      return json(200, { ok: true, published: true, officialId });
    }
    if (action === "create") {
      const { data: draft, error: draftError } = await admin
        .from("schedule_generation_drafts")
        .select(
          "id,city,sector,schedule_month,payload,policy_snapshot,created_by,status,archived_at",
        )
        .eq("id", params.draftId)
        .maybeSingle();
      if (draftError || !draft) return json(404, { error: "Rascunho não encontrado." });
      requireScheduleManagement(profile.role, draft.sector);
      if (draft.archived_at || !["draft", "approved"].includes(draft.status))
        return json(409, { error: "Rascunho rejeitado não pode virar escala operacional." });
      let estoque: { model: ScheduleCustomFrontLink; label: string } | null = null;
      if (isEstoqueSchedule(draft.city, draft.sector)) {
        if (profile.role !== "admin")
          return json(403, { error: "Apenas administradores ativos podem criar e vincular a aba do Estoque." });
        const period = draft.schedule_month.slice(0, 7);
        if (!/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(draft.schedule_month) ||
            period < ESTOQUE_FIRST_GENERATION_MONTH)
          return json(409, { error: "Crie abas do Estoque a partir de janeiro de 2027." });
        const getLink = (month: string) => admin.from("schedule_custom_front_links")
          .select("city,schedule_month,spreadsheet_id,sheet_id,updated_at")
          .eq("city", draft.city).eq("sector", draft.sector).eq("schedule_month", month)
          .maybeSingle();
        const target = await getLink(draft.schedule_month);
        if (target.error)
          return json(503, { error: "Não foi possível conferir o vínculo do mês. Nenhuma aba foi criada." });
        if (target.data) {
          const linked = target.data as ScheduleCustomFrontLink;
          validateLinkedScheduleWorkbook(draft.city, linked);
          return json(200, { ok: true, existing: true, url: scheduleCustomTabUrl(linked) });
        }
        const [year, m] = period.split("-").map(Number);
        const previous = new Date(Date.UTC(year!, m! - 2, 1)).toISOString().slice(0, 10);
        const [source, front] = await Promise.all([
          getLink(previous),
          admin.from("schedule_custom_fronts").select("label").eq("sector", draft.sector).maybeSingle(),
        ]);
        if (source.error || front.error)
          return json(503, { error: "Não foi possível consultar o modelo do Estoque. Nenhuma aba foi criada." });
        if (!source.data || !front.data?.label)
          return json(409, {
            error: "Vincule a aba do Estoque do mês anterior desta cidade para usá-la como modelo.",
          });
        const model = source.data as ScheduleCustomFrontLink;
        validateLinkedScheduleWorkbook(draft.city, model);
        estoque = { model, label: front.data.label };
      } else {
        const { data: existing, error: existingError } = await admin
          .from("schedule_operational_sheets")
          .select("id,spreadsheet_url,sheet_tab,deleted_at,deletion_requested_at")
          .eq("draft_id", draft.id)
          .maybeSingle();
        if (existingError)
          return json(503, {
            error: "Estrutura de escalas indisponível. Confira as migrations antes de criar uma aba.",
          });
        if (existing?.deleted_at || existing?.deletion_requested_at)
          return json(409, {
            error: "Esta versão está excluída ou em exclusão. Gere e salve outra versão.",
          });
        if (existing) {
          if (existing.sheet_tab === "ATUALIZADA")
            return json(409, {
              error:
                "Esta versão usa um arquivo separado antigo. Use a aba do Sheets oficial; o registro antigo será mantido apenas como histórico.",
            });
          return json(200, {
            ok: true,
            existing: true,
            sheetId: existing.id,
            url: existing.spreadsheet_url,
          });
        }
      }
      const control = usesControlMaster(draft.city, draft.sector);
      const useTemplate = usesAdesaoTemplate(draft.city, draft.sector);
      const baseline = control
        ? snapshot(draft)
        : useTemplate ||
            usesMossoroSaturdayCompensation(draft.city, draft.sector) ||
            usesFortalezaInstallationDutyCoverage(draft.city, draft.sector, draft.schedule_month)
          ? snapshot(draft, true)
          : (draft.payload as Payload);
      const namedTab = namedScheduleMonthTitle(draft.city, draft.sector, draft.schedule_month);
      if (namedTab && !estoque && !useTemplate) {
        const { data, error } = await admin.rpc("schedule_month_display_title", {
          p_city: draft.city, p_sector: draft.sector, p_month: draft.schedule_month,
        });
        if (error && error.code !== "PGRST202")
          return json(503, { error: "Não foi possível conferir o padrão de nomes agora. Nenhuma aba foi criada." });
        if (error || data !== namedTab)
          return json(409, {
            error: "Aplique 20261214180059_schedule_named_month_tabs.sql para criar a aba " + namedTab +
              ". Nenhuma aba foi criada com o nome antigo.",
          });
      }
      const token = await googleToken();
      if (control) {
        const spreadsheetId = Deno.env.get("GOOGLE_SHEETS_RN_CONTROL_ID");
        if (!spreadsheetId || spreadsheetId !== CONTROL_EXPECTED_MASTER_ID)
          return json(409, {
            error:
              "GOOGLE_SHEETS_RN_CONTROL_ID deve apontar para a planilha original Escalas TechNET - RN Controle. Confira o Secret antes de prosseguir.",
          });
        // Verifica a migration ANTES de duplicar uma aba; nunca deixe
        // um artefato Google órfão porque o esquema SQL está desatualizado.
        const { error: schemaError } = await admin
          .from("schedule_operational_sheets")
          .select("sheet_tab")
          .limit(1);
        if (schemaError)
          return json(409, {
            error:
              "Execute a migration 20261028160000_schedule_operational_shared_workbook_tabs.sql antes de criar a aba mensal.",
          });
        const legacyTitle = controlMonthTabName(draft.schedule_month);
        const tab = namedTab ?? legacyTitle;
        const meta = (await googleJson(
          "https://sheets.googleapis.com/v4/spreadsheets/" +
            spreadsheetId +
            "?fields=spreadsheetId,properties(locale),sheets(properties(sheetId,title,index,gridProperties(rowCount,columnCount)))",
          token,
        )) as {
          properties?: { locale?: string };
          sheets?: Array<{
            properties: {
              sheetId: number;
              title: string;
              index: number;
              gridProperties?: { rowCount?: number; columnCount?: number };
            };
          }>;
        };
        const previousTitle = controlTemplateTab(draft.schedule_month);
        const namedPrevious = draft.schedule_month.startsWith("2026-12") ? null
          : namedScheduleMonthTitle(draft.city, draft.sector, extractPeriod(previousTitle));
        const source = meta.sheets?.find((row) => row.properties.title === namedPrevious) ??
          meta.sheets?.find((row) => row.properties.title === previousTitle);
        if (!source)
          return json(409, {
            error:
              "Não foi encontrada a aba anterior da competência. Crie primeiro a aba do mês anterior no arquivo Controle.",
          });
        if (meta.sheets?.some(({ properties }) =>
          properties.title === legacyTitle || properties.title === namedTab
        ))
          return json(409, {
            error:
              "A aba " +
              tab +
              " já existe no arquivo Controle. Edite e sincronize a aba atual, sem substituí-la.",
          });
        const created = (await googleJson(
          "https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId + ":batchUpdate",
          token,
          "POST",
          {
            requests: [
              {
                duplicateSheet: {
                  sourceSheetId: source.properties.sheetId,
                  insertSheetIndex: source.properties.index + 1,
                  newSheetName: tab,
                },
              },
            ],
          },
        )) as { replies?: Array<{ duplicateSheet?: { properties?: { sheetId?: number } } }> };
        const sheetGridId = created.replies?.[0]?.duplicateSheet?.properties?.sheetId;
        if (typeof sheetGridId !== "number")
          throw Error(
            "A aba pode ter sido duplicada no Google, mas não foi possível confirmar o ID. Verifique-a antes de tentar novamente.",
          );
        // Conteúdo e fórmulas são gravados juntos na cópia, com tipos explícitos.
        // Mantém nomes, turnos e datas como texto e fórmulas como formulaValue.
        await googleJson(
          "https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId + ":batchUpdate",
          token,
          "POST",
          {
            requests: controlMonthCreationRequests(
              sheetGridId,
              baseline,
              draft.schedule_month,
              source.properties.gridProperties,
              meta.properties?.locale || "pt_BR",
            ),
          },
        );
        let formatWarning: string | null = null;
        try {
          await googleJson(
            "https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId + ":batchUpdate",
            token,
            "POST",
            {
              requests: controlMonthFormatting(
                sheetGridId,
                baseline.people.length,
                baseline.dates.length,
                (() => {
                  const policy = (draft.policy_snapshot || {}) as {
                    rule?: { excludedFromDuty?: string[] };
                  };
                  const excluded = new Set(
                    (policy.rule?.excludedFromDuty || []).map((name) =>
                      name
                        .normalize("NFD")
                        .replace(/[\u0300-\u036f]/g, "")
                        .toUpperCase()
                        .trim(),
                    ),
                  );
                  return baseline.people.flatMap((person, i) =>
                    excluded.has(
                      person.name
                        .normalize("NFD")
                        .replace(/[\u0300-\u036f]/g, "")
                        .toUpperCase()
                        .trim(),
                    )
                      ? [i]
                      : [],
                  );
                })(),
              ),
            },
          );
        } catch (error) {
          formatWarning =
            "A aba foi criada; algumas cores/validações não foram aplicadas: " +
            (error instanceof Error ? error.message : "erro de formatação");
        }
        const url =
          "https://docs.google.com/spreadsheets/d/" + spreadsheetId + "/edit#gid=" + sheetGridId;
        const { data: saved, error: saveError } = await admin
          .from("schedule_operational_sheets")
          .insert({
            draft_id: draft.id,
            city: draft.city,
            sector: draft.sector,
            schedule_month: draft.schedule_month,
            spreadsheet_id: spreadsheetId,
            sheet_tab: tab,
            spreadsheet_url: url,
            planned_payload: baseline,
            current_payload: baseline,
            created_by: user.id,
            synced_by: user.id,
            last_synced_at: new Date().toISOString(),
          })
          .select("id")
          .single();
        if (saveError || !saved)
          return json(502, {
            error:
              "A aba foi criada no arquivo existente, mas o vínculo no Supabase falhou. Não clique novamente; informe este erro para recuperar a aba: " +
              (saveError?.message || "sem ID"),
            url,
          });
        return json(200, {
          ok: true,
          existing: false,
          sheetId: saved.id,
          url,
          tab,
          ...(formatWarning ? { warning: formatWarning } : {}),
        });
      }

      const spreadsheetId = estoque?.model.spreadsheet_id ?? sourceSpreadsheet(draft.city, draft.sector);
      if (!spreadsheetId)
        return json(409, { error: "Sheets oficial não configurado para esta cidade/frente." });
      if (estoque) {
        // Confirma que o modelo vinculado continua no arquivo oficial e no período anterior.
        await loadLinkedScheduleSource(
          draft.city,
          estoque.model,
          estoque.model.schedule_month.slice(0, 7),
          token,
        );
      } else if ((await loadScheduleSources(draft.city, draft.sector, draft.schedule_month, token)).length) {
        return json(409, {
          error:
            "Já existe aba oficial para este mês. Edite a escala existente; não será criada outra cópia.",
        });
      }
      const period = draft.schedule_month.slice(0, 7);
      const legacyTab = officialMonthTitle(draft.sector, draft.schedule_month);
      const templateProfile = estoque
        ? { model: estoque.model.sheet_id, dailyCoverage: "regular" as const }
        : sectorProfile(draft.city, draft.sector);
      if (!useTemplate && !templateProfile)
        return json(409, { error: "Modelo do setor ainda não configurado. Nenhuma aba foi criada." });
      const tab = namedTab ?? legacyTab;
      const meta = (await googleJson(
        "https://sheets.googleapis.com/v4/spreadsheets/" +
          spreadsheetId +
          "?fields=properties(locale),sheets(properties(title,sheetId,index,hidden,gridProperties(rowCount,columnCount)),conditionalFormats(ranges),columnGroups)",
        token,
      )) as {
        properties?: { locale?: string };
        sheets?: Array<{
          conditionalFormats?: unknown[];
          columnGroups?: Parameters<typeof sectorTemplateRequests>[0]["columnGroups"];
          properties: {
            title: string;
            sheetId: number;
            index: number;
            hidden?: boolean;
            gridProperties?: { columnCount?: number; rowCount?: number };
          };
        }>;
      };
      if (meta.sheets?.some(({ properties: { title } }) =>
        title === namedTab || title === legacyTab ||
        (estoque &&
          isEstoqueTabTitle(title) &&
          estoqueTabMatchesCity(title, draft.city) &&
          extractPeriod(title) === period)
      ))
        return json(409, {
          error: estoque
            ? "Já existe uma aba do Estoque para este mês. Vincule a aba existente em Ações, sem criar outra."
            : "A aba mensal já existe. Verifique seu vínculo antes de tentar novamente.",
        });
      const used = new Set((meta.sheets || []).map(item => item.properties.sheetId));
      let gridId: number;
      do {
        gridId = crypto.getRandomValues(new Uint32Array(1))[0]! & 0x7fffffff;
      } while (!gridId || used.has(gridId));
      if (useTemplate) {
        const tabs = (meta.sheets || []).map(({ properties }) => properties);
        const previous = previousAdesaoTitle(draft.schedule_month);
        const model =
          tabs.find((item) => item.title === previous && !item.hidden) ??
          tabs.find(
            (item) =>
              item.title === "Dezembro 26 Adesão-Serviço" &&
              item.sheetId === 988180022 &&
              !item.hidden,
          );
        if (!model?.gridProperties?.columnCount)
          return json(409, {
            error: "Aba modelo de Adesão-Serviço não localizada. Nenhuma aba foi criada.",
          });
        const template = (await googleJson(
          tabUrl(spreadsheetId, model.title) + encodeURIComponent("!2:2"),
          token,
        )) as {
          values?: unknown[][];
        };
        // Google applies this entire batch atomically, including duplication and new cells.
        await googleJson(
          "https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId + ":batchUpdate",
          token,
          "POST",
          {
            requests: adesaoTemplateRequests(
              {
                sheetId: model.sheetId,
                index: model.index,
                columns: model.gridProperties.columnCount,
                header: template.values?.[0] || [],
              },
              gridId,
              draft.schedule_month,
              baseline,
              meta.properties?.locale,
            ),
          },
        );
      } else if (templateProfile) {
        const source = meta.sheets?.find((item) =>
          item.properties.sheetId === templateProfile.model && !item.properties.hidden,
        );
        const grid = source?.properties.gridProperties;
        if (!source || !grid?.columnCount || !grid.rowCount)
          return json(409, { error: "Aba modelo do setor não localizada. Nenhuma aba foi criada." });
        const template = (await googleJson(
          tabUrl(spreadsheetId, source.properties.title) + encodeURIComponent("!2:2"),
          token,
        )) as { values?: unknown[][] };
        const policy = draft.policy_snapshot as { rule?: { additionalHolidays?: unknown } } | null;
        const requests = sectorTemplateRequests(
          {
            sheetId: source.properties.sheetId,
            index: source.properties.index,
            rows: grid.rowCount,
            columns: grid.columnCount,
            header: template.values?.[0] || [],
            conditionalRules: source.conditionalFormats?.length ?? 0,
            columnGroups: source.columnGroups,
          },
          templateProfile,
          gridId,
          draft.schedule_month,
          tab,
          baseline,
          meta.properties?.locale,
          policy?.rule?.additionalHolidays,
        );
        await googleJson(
          "https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId + ":batchUpdate",
          token,
          "POST",
          { requests },
        );
      }
      const url = "https://docs.google.com/spreadsheets/d/" + spreadsheetId + "/edit#gid=" + gridId;
      if (estoque) {
        // NULL permite inserir, nunca substituir um vínculo criado durante o batch do Sheets.
        const { error } = await admin.rpc("schedule_link_custom_front", {
          p_actor: user.id,
          p_sector: draft.sector,
          p_label: estoque.label,
          p_city: draft.city,
          p_month: draft.schedule_month,
          p_spreadsheet_id: spreadsheetId,
          p_sheet_id: gridId,
          p_expected_updated_at: null,
        });
        if (error)
          return json(error.code === "40001" || error.code === "23505" ? 409 : 502, {
            error: "A aba " + tab + " foi criada, mas o vínculo não foi concluído. Confira a aba em Ações sem criar outra.",
            url,
          });
        return json(200, { ok: true, existing: false, url, tab, gridId });
      }
      const { data: saved, error: saveError } = await admin
        .from("schedule_operational_sheets")
        .insert({
          draft_id: draft.id,
          city: draft.city,
          sector: draft.sector,
          schedule_month: draft.schedule_month,
          spreadsheet_id: spreadsheetId,
          sheet_tab: tab,
          spreadsheet_url: url,
          planned_payload: baseline,
          current_payload: baseline,
          created_by: user.id,
          synced_by: user.id,
          last_synced_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (saveError || !saved)
        return json(502, {
          error:
            "A aba foi criada no Sheets oficial, mas o vínculo falhou. Recupere esta aba sem criar outra: " +
            (saveError?.message || "sem ID"),
          url,
        });
      return json(200, {
        ok: true, existing: false, sheetId: saved.id, url, tab,
      });
    }
    const { data: sheet, error: lookupError } = await admin
      .from("schedule_operational_sheets")
      .select("*")
      .eq("id", params.sheetId)
      .maybeSingle();
    if (lookupError || !sheet) return json(404, { error: "Planilha operacional não encontrada." });
    requireScheduleManagement(profile.role, sheet.sector);

    const controlMaster = usesControlMaster(sheet.city, sheet.sector);
    const legacyTitle = controlMaster
      ? controlMonthTabName(sheet.schedule_month)
      : officialMonthTitle(sheet.sector, sheet.schedule_month);
    const managedTitle = matchesOperationalTitle(
      sheet.city, sheet.sector, sheet.schedule_month, sheet.sheet_tab, legacyTitle,
    );
    const expectedWorkbook = controlMaster ? CONTROL_EXPECTED_MASTER_ID : sourceSpreadsheet(sheet.city, sheet.sector);
    const linkedOfficial = managedTitle && !!expectedWorkbook && sheet.spreadsheet_id === expectedWorkbook;
    const openRosterMonth = isOpenScheduleRosterMonth(sheet.schedule_month);
    const rosterOptions = {
      removedRosterNames: sheet.removed_roster_names as string[] | undefined,
      allowRosterChanges: action === "sync" && linkedOfficial && openRosterMonth,
      rosterBlockedReason: action !== "sync" ? undefined
        : !linkedOfficial ? "A alteração da equipe exige a aba mensal oficial vinculada."
        : !openRosterMonth ? "A equipe de uma competência encerrada não é alterada. Escolha o mês atual ou um futuro."
        : undefined,
    };
    if (action === "delete" || action === "inspect_delete") {
      const token = await googleToken();
      const deletionInput = {
        sheet,
        actorId: user.id,
        scheduleId: params.scheduleId,
        confirmation: params.confirmation,
        expectedSpreadsheet: controlMaster
          ? CONTROL_EXPECTED_MASTER_ID
          : sourceSpreadsheet(sheet.city, sheet.sector),
        expectedTab: managedTitle ? sheet.sheet_tab : legacyTitle,
        rpc: async (name: string, args: Record<string, unknown>) => await admin.rpc(name, args),
        google: (url: string, method?: string, body?: unknown) =>
          googleJson(url, token, method, body),
        confirmedGridId: params.confirmedGridId,
        expectedUpdatedAt: params.expectedUpdatedAt,
        validateSnapshot: (values: unknown[][]) => {
          const baseline = [
            values,
            sheet.planned_payload as Payload,
            sheet.current_payload as Payload,
            sheet.schedule_month,
          ] as const;
          if (controlMaster) readControlMonthSource(...baseline, rosterOptions);
          else parseOfficialMonthTab(...baseline, sheet, rosterOptions);
        },
      };
      if (action === "inspect_delete")
        return json(200, { ok: true, ...(await inspectOperationalMonth(deletionInput)) });
      const deleted = await deleteOperationalMonth(deletionInput);
      return json(200, { ok: true, ...deleted, sheetId: sheet.id });
    }
    if (sheet.deleted_at || sheet.deletion_requested_at)
      return json(409, {
        error:
          "Esta aba foi excluída ou sua exclusão está em andamento. Gere outra versão após concluir a exclusão.",
      });

    if (
      (action === "publish" || action === "review_publish") && !linkedOfficial
    )
      return json(409, {
        error: "Vincule a versão à aba mensal do Sheets oficial antes de aprovar.",
      });
    let publicationDraft: {
      id: string;
      payload: unknown;
      policy_snapshot: unknown;
      warnings: unknown;
    } | null = null;
    let publicationBaseline = sheet.planned_payload as Payload;
    if ((action === "publish" || action === "review_publish") && params.draftId) {
      const { data: selected, error: selectedError } = await admin
        .from("schedule_generation_drafts")
        .select("id,city,sector,schedule_month,status,archived_at,warnings,payload,policy_snapshot")
        .eq("id", params.draftId)
        .maybeSingle();
      if (selectedError || !selected)
        return json(404, { error: "Versão selecionada não encontrada." });
      if (
        selected.city !== sheet.city ||
        selected.sector !== sheet.sector ||
        selected.schedule_month !== sheet.schedule_month
      )
        return json(409, {
          error: "A versão e a aba não pertencem à mesma cidade, frente e competência.",
        });
      if (selected.archived_at || !["draft", "approved"].includes(selected.status))
        return json(409, { error: "A versão selecionada está arquivada ou rejeitada." });
      if (
        action === "publish" &&
        !publicationException &&
        Array.isArray(selected.warnings) &&
        selected.warnings.some((notice: { level?: string }) => notice?.level === "blocking")
      )
        return json(409, {
          error: "A versão salva possui pendências. Revise e salve uma nova versão.",
        });
      publicationDraft = selected;
      const hasTrailingWeek =
        (usesAdesaoTemplate(sheet.city, sheet.sector) ||
          usesMossoroSaturdayCompensation(sheet.city, sheet.sector) ||
          usesFortalezaInstallationDutyCoverage(sheet.city, sheet.sector, sheet.schedule_month)) &&
        publicationBaseline.dates.some((day) => day.slice(0, 7) > sheet.schedule_month.slice(0, 7));
      publicationBaseline = controlMaster ? snapshot(selected)
        : hasTrailingWeek ? snapshot(selected, true)
        : (selected.payload as Payload);
    }
    const token = await googleToken();
    const sharedTab = sheet.sheet_tab && sheet.sheet_tab !== "ATUALIZADA";
    const response = (await googleJson(
      tabUrl(sheet.spreadsheet_id, sharedTab ? sheet.sheet_tab : "ATUALIZADA") +
        "?valueRenderOption=UNFORMATTED_VALUE",
      token,
    )) as { values?: unknown[][] };
    let result;
    try {
      result = sharedTab && !controlMaster
          ? parseOfficialMonthTab(
              arrays(response.values),
              publicationBaseline,
              sheet.current_payload as Payload,
              sheet.schedule_month,
              sheet,
              rosterOptions,
            )
          : sharedTab
            ? (action === "read" ? readControlMonthSource : parseControlMonthTab)(
                arrays(response.values),
                publicationBaseline,
                sheet.current_payload as Payload,
                sheet.schedule_month,
                rosterOptions,
              )
            : parseUpdatedSheet(
                arrays(response.values),
                sheet.planned_payload as Payload,
                sheet.current_payload as Payload,
              );
    } catch (error) {
      return json(409, {
        code: "SHEET_STRUCTURE_CHANGED",
        error: error instanceof Error ? error.message : "Confira o cabeçalho e a estrutura da aba.",
      });
    }
    if (action === "read")
      return json(200, {
        ok: true,
        sheetId: sheet.id,
        payload: result.payload,
        sourceUpdatedAt: sheet.updated_at,
        readAt: new Date().toISOString(),
        writeActions: 0,
      });
    let acceptedException: Record<string, unknown> | undefined;
    if (publicationDraft) {
      const policy = (publicationDraft.policy_snapshot || {}) as { rule?: AnalysisRule };
      const month = sheet.schedule_month.slice(0, 7);
      const review = await reviewSchedulePublication({
        sheetId: sheet.id,
        sheetUpdatedAt: sheet.updated_at,
        draftId: publicationDraft.id,
        month,
        planned: publicationBaseline,
        current: result.payload,
        policy: publicationDraft.policy_snapshot,
        warnings: publicationDraft.warnings,
        rule: scheduleCoveragePolicy(policy.rule || {}, sheet.city, sheet.sector, month),
      });
      if (action === "review_publish") return json(200, { ok: true, review, writeActions: 0 });
      if (publicationException) {
        if (publicationException.reviewToken !== review.reviewToken)
          return json(409, {
            code: "SHEET_PUBLICATION_REVIEW_CHANGED",
            error:
              "A escala ou a versão mudou após sua revisão. Confira novamente as pendências antes de publicar.",
          });
        if (!review.issues.length)
          return json(409, { error: "Não há pendências nesta revisão. Use a publicação normal." });
        acceptedException = {
          ...publicationException,
          issues: review.issues,
          draftPayload: publicationDraft.payload,
          draftWarnings: publicationDraft.warnings,
          draftPolicy: publicationDraft.policy_snapshot,
        };
      } else if (review.issues.length) {
        return json(409, {
          code: "SHEET_PUBLICATION_BLOCKED",
          error:
            "O Sheets atual ainda tem pendências; nenhuma publicação ou troca de vínculo foi feita. " +
            review.issues
              .slice(0, 5)
              .map((issue) => (issue.date || "Versão salva") + ": " + issue.detail)
              .join(" "),
        });
      }
    }
    const functionChangeCount =
      "functionChanges" in result && Array.isArray(result.functionChanges)
        ? result.functionChanges.length
        : 0;
    const addedPeopleCount =
      "addedPeople" in result && Array.isArray(result.addedPeople) ? result.addedPeople.length : 0;
    const removedNames =
      "removedPeople" in result && Array.isArray(result.removedPeople)
        ? result.removedPeople.map((person) => person.name)
        : [];
    const changeCount =
      result.changes.length + functionChangeCount + addedPeopleCount + removedNames.length;
    if (functionChangeCount) {
      const ready = await admin.rpc("schedule_operational_metadata_audit_ready");
      if (ready.error || ready.data !== true)
        return json(409, {
          error:
            "Há correções de função no Sheets. Aplique a migration de exclusão/histórico antes de sincronizar para preservar a auditoria.",
        });
    }
    if (action === "publish") {
      // Explicit admin action: one RPC applies the Google snapshot, audits
      // its changes and approves/publishes atomically with optimistic locking.
      const { data: officialId, error: publishError } = await admin.rpc(
        acceptedException
          ? "schedule_operational_publish_revision_with_exception"
          : publicationDraft
            ? "schedule_operational_publish_revision"
            : "schedule_operational_publish",
        {
          ...(publicationDraft
            ? {
                p_draft_id: publicationDraft.id,
                p_planned_payload: publicationBaseline,
              }
            : {}),
          p_sheet_id: sheet.id,
          p_actor_id: user.id,
          p_expected_updated_at: sheet.updated_at,
          p_payload: result.payload,
          p_changes: result.changes,
          ...(acceptedException ? { p_exception: acceptedException } : {}),
        },
      );
      if (publishError)
        return json(publishError.code === "42501" ? 403 : 409, {
          error:
            publishError.code === "PGRST202"
              ? acceptedException
                ? "Aplique a migration 20261116192215_schedule_publication_exception.sql antes de publicar com ressalva."
                : "Aplique a migration 20261030153159_schedule_publish_saved_revision.sql antes de publicar esta versão."
              : publishError.message,
        });
      if (!officialId) throw Error("O banco não confirmou a publicação da escala.");
      return json(200, {
        ok: true,
        sheetId: sheet.id,
        officialId,
        changes: changeCount,
        cellChanges: result.changes.length,
        functionChanges: functionChangeCount,
        addedPeople: addedPeopleCount,
        syncedAt: new Date().toISOString(),
        published: true,
        publishedWithException: !!acceptedException,
      });
    }
    // Even without changed cells, validate the official link and record the check.
    const teamChanged = addedPeopleCount > 0 || removedNames.length > 0;
    const { error: applyError } = await admin.rpc(
      teamChanged
        ? "schedule_operational_sync_month_roster"
        : "schedule_operational_apply_sync",
      {
        p_sheet_id: sheet.id,
        p_expected_updated_at: sheet.updated_at,
        p_actor_id: user.id,
        p_payload: result.payload,
        p_changes: result.changes,
        ...(teamChanged ? { p_removed_names: removedNames, p_allow_roster_changes: true } : {}),
      },
    );
    if (teamChanged && applyError?.code === "PGRST202")
      return json(409, {
        code: "ROSTER_SYNC_MIGRATION_REQUIRED",
        error:
          "Há entradas ou saídas na aba. Aplique 20261215195557_schedule_roster_all_monthly_fronts.sql antes de atualizar. Nenhum dado foi alterado.",
      });
    if (applyError)
      return json(applyError.code === "42501" ? 403 : 409, { error: applyError.message });
    return json(200, {
      ok: true,
      changes: changeCount,
      cellChanges: result.changes.length,
      functionChanges: functionChangeCount,
      addedPeople: addedPeopleCount,
      removedPeople: removedNames.length,
      sheetId: sheet.id,
      syncedAt: new Date().toISOString(),
      auditLogged: changeCount > 0,
    });
  } catch (error) {
    if (error instanceof ScheduleLinkedTabError) return json(409, { error: error.message });
    if (error instanceof InvalidPublicationException) return json(400, { error: error.message });
    if (error instanceof ScheduleScopeForbidden) return json(403, { error: error.message });
    if (error instanceof ScheduleDeletionError)
      return json(error.status, { error: error.message, code: error.code });
    const message = error instanceof Error ? error.message : "Falha ao processar planilha.";
    return json(502, { error: message.slice(0, 1200) });
  }
});
