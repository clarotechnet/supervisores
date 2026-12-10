import { supabase } from "@/integrations/supabase/client";
import type { QuarkPunchDay, QuarkPunchWindow, QuarkToaWindow } from "@/lib/quark-deviations";
import type { QuarkToaWindowInput } from "@/lib/quark-toa-import";

export async function fetchQuarkToaWindows(start: string, end: string, signal: AbortSignal) {
  const pageSize = 500;
  const rows: QuarkToaWindow[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("quark_toa_windows")
      .select(
        "work_date,bucket,resource_key,technician_name,login,first_minute,last_minute,updated_at",
      )
      .gte("work_date", start)
      .lte("work_date", end)
      .order("work_date")
      .order("bucket")
      .order("resource_key")
      .range(from, from + pageSize - 1)
      .abortSignal(signal);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

export async function fetchQuarkDeviationPunchWindows(days: QuarkPunchDay[], signal: AbortSignal) {
  const rows: QuarkPunchWindow[] = [];
  const chunk = 400;
  for (let start = 0; start < days.length; start += chunk) {
    const { data, error } = await supabase
      .rpc("get_quark_deviation_punch_windows", {
        p_days: days.slice(start, start + chunk),
      })
      .abortSignal(signal);
    if (error) throw error;
    rows.push(...(data ?? []));
  }
  return rows;
}

export async function importQuarkToaWindows(bucket: string, windows: QuarkToaWindowInput[]) {
  const { data, error } = await supabase.rpc("import_quark_toa_windows", {
    p_bucket: bucket,
    p_rows: windows,
  });
  if (error) throw error;
  return data ?? 0;
}

export function quarkDeviationError(error: unknown, fallback: string) {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "42P01" || code === "PGRST205" || code === "PGRST202") {
    return "A aba Desvios ainda precisa da migração no Supabase para consultar e salvar o TOA.";
  }
  if (code === "42501") return "Seu perfil não tem permissão para acessar os dados de Desvios.";
  return error instanceof Error && error.message ? error.message : fallback;
}
