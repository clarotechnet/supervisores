import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScheduleCustomFront, ScheduleCustomFrontLink } from "@/lib/schedule-custom-front";
import type {
  ScheduleDateNote,
  SchedulePayload,
  ScheduleSuggestion,
  ScheduleSuggestionCategory,
  ScheduleSuggestionStatus,
  ScheduleUpload,
  ScheduleUploadSummary,
} from "@/lib/types";

const SUMMARY_COLUMNS =
  "id,city,sector,schedule_month,source_file,source_sheet,employee_count,entry_count,imported_by,imported_at,updated_at";

export async function fetchScheduleUploadSummaries(): Promise<ScheduleUploadSummary[]> {
  const { data, error } = await supabase
    .from("schedule_uploads")
    .select(SUMMARY_COLUMNS)
    .order("schedule_month", { ascending: false })
    .order("city", { ascending: true })
    .order("sector", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ScheduleUploadSummary[];
}

export async function fetchScheduleUpload(id: string): Promise<ScheduleUpload | null> {
  const { data, error } = await supabase
    .from("schedule_uploads")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data as ScheduleUpload | null;
}

export interface SaveScheduleUploadInput {
  city: string;
  sector: string;
  scheduleMonth: string;
  sourceFile: string;
  sourceSheet: string;
  employeeCount: number;
  entryCount: number;
  payload: SchedulePayload;
  importedBy: string;
}

export async function saveScheduleUpload(input: SaveScheduleUploadInput): Promise<string> {
  const { data, error } = await supabase
    .from("schedule_uploads")
    .upsert(
      {
        city: input.city,
        sector: input.sector,
        schedule_month: input.scheduleMonth,
        source_file: input.sourceFile,
        source_sheet: input.sourceSheet,
        employee_count: input.employeeCount,
        entry_count: input.entryCount,
        payload: input.payload as never,
        imported_by: input.importedBy,
        imported_at: new Date().toISOString(),
      },
      { onConflict: "city,sector,schedule_month" },
    )
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export interface ScheduleSyncResult {
  ok: boolean;
  city: string;
  front: string;
  scheduleMonth: string;
  employeeCount: number;
  entryCount: number;
  sourceSheets: string[];
}

// Extend the client locally until the generated Supabase schema is refreshed.
type CustomFrontDatabase = {
  public: {
    Tables: {
      schedule_custom_fronts: {
        Row: Pick<ScheduleCustomFront, "sector" | "label">;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      schedule_custom_front_links: {
        Row: ScheduleCustomFrontLink & { sector: string; updated_by: string | null };
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "schedule_custom_front_links_sector_fkey";
            columns: ["sector"];
            isOneToOne: false;
            referencedRelation: "schedule_custom_fronts";
            referencedColumns: ["sector"];
          },
        ];
      };
    };
    Views: Record<never, never>;
    Functions: Record<never, never>;
  };
};

export async function fetchScheduleCustomFronts(): Promise<ScheduleCustomFront[] | null> {
  const catalog = supabase as unknown as SupabaseClient<CustomFrontDatabase>;
  const { data, error } = await catalog
    .from("schedule_custom_fronts")
    .select(
      "sector,label,links:schedule_custom_front_links(city,schedule_month,spreadsheet_id,sheet_id,updated_at)",
    )
    .order("label");
  if (error && ["42P01", "PGRST205"].includes(error.code)) return null;
  if (error) throw error;
  return data ?? [];
}

async function throwScheduleFunctionError(error: unknown): Promise<never> {
  if (error && typeof error === "object" && "context" in error) {
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      try {
        const body = (await context.json()) as { error?: string };
        if (body.error) throw new Error(body.error);
      } catch (contextError) {
        if (
          contextError instanceof Error &&
          contextError.message !== "Unexpected end of JSON input"
        ) {
          throw contextError;
        }
      }
    }
  }
  throw error;
}

export async function syncScheduleFromSheets(
  city: string,
  front: string,
  scheduleMonth: string,
): Promise<ScheduleSyncResult> {
  const { data, error } = await supabase.functions.invoke("schedule-sync", {
    body: { city, front, scheduleMonth },
  });
  if (error) await throwScheduleFunctionError(error);
  return data as ScheduleSyncResult;
}

export type ScheduleCustomFrontSelection = Pick<
  ScheduleSyncResult,
  "city" | "front" | "scheduleMonth"
>;

export async function linkScheduleCustomFront(input: {
  city: string;
  scheduleMonth: string;
  label: string;
  sheetUrl: string;
  expectedUpdatedAt: string | null;
}): Promise<ScheduleCustomFrontSelection> {
  const { data, error } = await supabase.functions.invoke("schedule-sync", {
    body: { action: "link-front", ...input },
  });
  if (error) await throwScheduleFunctionError(error);
  return data as ScheduleCustomFrontSelection;
}

export async function deleteScheduleUpload(id: string): Promise<void> {
  const { error } = await supabase.from("schedule_uploads").delete().eq("id", id);
  if (error) throw error;
}

export async function fetchScheduleDateNotes(scheduleId: string): Promise<ScheduleDateNote[]> {
  const { data, error } = await supabase
    .from("schedule_date_notes")
    .select("*")
    .eq("schedule_upload_id", scheduleId)
    .order("note_date", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ScheduleDateNote[];
}

export async function saveScheduleDateNote(input: {
  scheduleId: string;
  noteDate: string;
  body: string;
  authorId: string;
}): Promise<void> {
  const { error } = await supabase.from("schedule_date_notes").upsert(
    {
      schedule_upload_id: input.scheduleId,
      note_date: input.noteDate,
      body: input.body.trim(),
      author_id: input.authorId,
    },
    { onConflict: "schedule_upload_id,note_date" },
  );
  if (error) throw error;
}

export async function deleteScheduleDateNote(id: string): Promise<void> {
  const { error } = await supabase.from("schedule_date_notes").delete().eq("id", id);
  if (error) throw error;
}

type SuggestionRow = Omit<ScheduleSuggestion, "author_name"> & {
  author: { full_name: string } | null;
};

export async function fetchScheduleSuggestions(): Promise<ScheduleSuggestion[]> {
  const { data, error } = await supabase
    .from("schedule_suggestions")
    .select("*, author:profiles!schedule_suggestions_author_id_fkey(full_name)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return ((data ?? []) as unknown as SuggestionRow[]).map(({ author, ...suggestion }) => ({
    ...suggestion,
    author_name: author?.full_name || "Controlador",
  }));
}

export async function createScheduleSuggestion(input: {
  authorId: string;
  category: ScheduleSuggestionCategory;
  title: string;
  message: string;
  schedule?: ScheduleUpload | null;
}): Promise<void> {
  const { error } = await supabase.from("schedule_suggestions").insert({
    author_id: input.authorId,
    category: input.category,
    title: input.title.trim(),
    message: input.message.trim(),
    schedule_upload_id: input.schedule?.id ?? null,
    city: input.schedule?.city ?? null,
    sector: input.schedule?.sector ?? null,
    schedule_month: input.schedule?.schedule_month ?? null,
  });
  if (error) throw error;
}

export async function reviewScheduleSuggestion(input: {
  id: string;
  status: ScheduleSuggestionStatus;
  managerResponse: string;
  managerId: string;
}): Promise<void> {
  const { error } = await supabase
    .from("schedule_suggestions")
    .update({
      status: input.status,
      manager_response: input.managerResponse.trim() || null,
      reviewed_by: input.managerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", input.id);
  if (error) throw error;
}
