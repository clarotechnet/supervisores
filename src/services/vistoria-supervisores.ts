import { supabase } from "@/integrations/supabase/client";
import { vistoriaPeriodBounds, type VistoriaPeriod } from "@/lib/vistoria-period";
import {
  VISTORIA_CITIES,
  isVistoriaCode,
  type VistoriaCity,
  type VistoriaInput,
  type VistoriaRecord,
} from "@/lib/vistoria-supervisores";

const fields =
  "city,work_day,contract,installer,service,close_code,close_reason,neighborhood,observation,supervisor";

interface VistoriaDataset {
  records: VistoriaRecord[];
  manualSupervisorAvailable: boolean;
}

export async function fetchLatestVistoriaDay(signal: AbortSignal): Promise<string> {
  const { data, error } = await supabase
    .from("vistoria_supervisores")
    .select("work_day")
    .order("work_day", { ascending: false })
    .limit(1)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw error;
  return data?.work_day ?? "";
}

export async function fetchVistorias(
  period: VistoriaPeriod | null,
  signal: AbortSignal,
): Promise<VistoriaDataset> {
  const bounds = period ? vistoriaPeriodBounds(period) : null;
  const records: VistoriaRecord[] = [];
  const pageSize = 500;
  let manualSupervisorAvailable = true;
  const read = (offset: number) => {
    const table = supabase.from("vistoria_supervisores");
    const query = manualSupervisorAvailable
      ? table.select(`${fields},supervisor_manual`)
      : table.select(fields);
    if (bounds) query.gte("work_day", bounds.start).lt("work_day", bounds.end);
    return query
      .order("work_day", { ascending: false })
      .order("city")
      .order("contract")
      .range(offset, offset + pageSize - 1)
      .abortSignal(signal);
  };
  for (let offset = 0; ; offset += pageSize) {
    let page = await read(offset);
    // Older installations can still list, import and export vistorias before the new SQL is applied.
    if (
      offset === 0 &&
      page.error &&
      ["42703", "PGRST204"].includes(page.error.code) &&
      page.error.message.includes("supervisor_manual")
    ) {
      manualSupervisorAvailable = false;
      page = await read(offset);
    }
    const { data, error } = page;
    if (error) throw error;
    for (const row of data ?? []) {
      if (
        !isVistoriaCode(row.close_code) ||
        !(VISTORIA_CITIES as readonly string[]).includes(row.city)
      )
        throw Error("A base de vistorias retornou uma cidade ou código inválido.");
      records.push({ ...row, city: row.city as VistoriaCity, close_code: row.close_code });
    }
    if ((data?.length ?? 0) < pageSize) return { records, manualSupervisorAvailable };
  }
}

export async function importVistorias(city: VistoriaCity, records: VistoriaInput[]) {
  const { data, error } = await supabase.rpc("import_vistoria_supervisores", {
    p_city: city,
    p_rows: records.map((row) => ({ ...row })),
  });
  if (error) throw error;
  if (typeof data !== "number") throw Error("O banco não confirmou o resultado da importação.");
  return data;
}

export async function setVistoriaSupervisor(
  rows: readonly VistoriaRecord[],
  supervisor: string | null,
) {
  const { data, error } = await supabase.rpc("set_vistoria_supervisor", {
    p_supervisor: supervisor,
    p_rows: rows.map(
      ({ city, work_day, contract, installer, supervisor: imported, supervisor_manual }) => ({
        city,
        work_day,
        contract,
        installer,
        supervisor: imported,
        supervisor_manual: supervisor_manual ?? null,
      }),
    ),
  });
  if (error?.code === "PGRST202" || error?.code === "42883")
    throw Error("Aplique a migração de vínculo manual de Vistoria Supervisores no Supabase.");
  if (error) throw error;
  if (data !== rows.length) throw Error("O banco não confirmou todos os vínculos.");
  return data;
}

export function vistoriaError(error: unknown) {
  if (error && typeof error === "object") {
    const details = error as { code?: string; message?: string };
    if (["42P01", "PGRST205", "PGRST202"].includes(details.code ?? ""))
      return "A base de Vistoria Supervisores ainda não foi instalada no Supabase.";
    if (details.message) return details.message;
  }
  return "Não foi possível concluir a operação.";
}
