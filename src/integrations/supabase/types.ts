export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type QualityImportRow = {
  id: string;
  kind: string;
  source_file: string;
  imported_by: string;
  created_at: string;
  published_at: string | null;
  row_count: number;
  chunk_count: number;
  metadata: Json;
  base_import_id: string | null;
};
type QualityBlockRow = { import_id: string; kind: string; chunk_index: number; records: Json };
type QualityTable<Row, Insert = Row, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

type VistoriaDatabaseRow = {
  city: string;
  work_day: string;
  contract: string;
  installer: string;
  service: string;
  close_code: number;
  close_reason: string;
  neighborhood: string;
  observation: string;
  supervisor: string;
  supervisor_manual: string | null;
  updated_at: string;
};

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15";
  };
  public: {
    Tables: {
      vistoria_supervisores: QualityTable<
        VistoriaDatabaseRow,
        Omit<VistoriaDatabaseRow, "updated_at" | "supervisor_manual"> & {
          supervisor_manual?: string | null;
        }
      >;
      sla_warranty_imports: QualityTable<
        Omit<QualityImportRow, "kind">,
        Omit<QualityImportRow, "kind" | "id" | "created_at" | "published_at"> & {
          id?: string;
          created_at?: string;
          published_at?: string | null;
        }
      >;
      sla_warranty_data: QualityTable<{
        import_id: string;
        source: string;
        chunk_index: number;
        records: Json;
      }>;
      quality_technician_directory: QualityTable<
        {
          login: string;
          full_name: string;
          city: string;
          sector: string;
          supervisor: string;
          created_by: string;
          updated_by: string;
          created_at: string;
          updated_at: string;
        },
        {
          login: string;
          full_name: string;
          city?: string;
          sector?: string;
          supervisor?: string;
          created_by: string;
          updated_by: string;
          created_at?: string;
          updated_at?: string;
        }
      >;
      quality_imports: QualityTable<
        QualityImportRow,
        Omit<QualityImportRow, "id" | "created_at" | "published_at"> & {
          id?: string;
          created_at?: string;
          published_at?: string | null;
        }
      >;
      quality_quebra_data: QualityTable<
        QualityBlockRow,
        Omit<QualityBlockRow, "kind"> & { kind?: string }
      >;
      quality_certification_data: QualityTable<
        QualityBlockRow,
        Omit<QualityBlockRow, "kind"> & { kind?: string }
      >;
      quality_technical_visit_data: QualityTable<
        QualityBlockRow,
        Omit<QualityBlockRow, "kind"> & { kind?: string }
      >;
      quality_supervisor_registry: QualityTable<{
        singleton: boolean;
        registry: Json;
        updated_by: string;
        updated_at: string;
      }>;
      assigned_tasks: {
        Row: {
          assigned_by: string | null;
          assigned_to: string;
          created_at: string;
          due_time: string;
          group_name: string;
          id: string;
          note: string | null;
          scheduled_date: string;
          sector_id: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          assigned_by?: string | null;
          assigned_to: string;
          created_at?: string;
          due_time: string;
          group_name?: string;
          id?: string;
          note?: string | null;
          scheduled_date: string;
          sector_id: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          assigned_by?: string | null;
          assigned_to?: string;
          created_at?: string;
          due_time?: string;
          group_name?: string;
          id?: string;
          note?: string | null;
          scheduled_date?: string;
          sector_id?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "assigned_tasks_sector_id_fkey";
            columns: ["sector_id"];
            isOneToOne: false;
            referencedRelation: "sectors";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          action: string;
          created_at: string;
          entity: string;
          entity_id: string | null;
          id: string;
          new_data: Json | null;
          old_data: Json | null;
          user_id: string | null;
        };
        Insert: {
          action: string;
          created_at?: string;
          entity: string;
          entity_id?: string | null;
          id?: string;
          new_data?: Json | null;
          old_data?: Json | null;
          user_id?: string | null;
        };
        Update: {
          action?: string;
          created_at?: string;
          entity?: string;
          entity_id?: string | null;
          id?: string;
          new_data?: Json | null;
          old_data?: Json | null;
          user_id?: string | null;
        };
        Relationships: [];
      };
      conversation_messages: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          manager_id: string | null;
          read_at: string | null;
          sender_id: string | null;
          sender_role: Database["public"]["Enums"]["app_role"];
          supervisor_id: string;
        };
        Insert: {
          body: string;
          created_at?: string;
          id?: string;
          manager_id?: string | null;
          read_at?: string | null;
          sender_id?: string | null;
          sender_role: Database["public"]["Enums"]["app_role"];
          supervisor_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          manager_id?: string | null;
          read_at?: string | null;
          sender_id?: string | null;
          sender_role?: Database["public"]["Enums"]["app_role"];
          supervisor_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "conversation_messages_manager_id_fkey";
            columns: ["manager_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversation_messages_sender_id_fkey";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversation_messages_supervisor_id_fkey";
            columns: ["supervisor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      daily_checklists: {
        Row: {
          checklist_date: string;
          completed_tasks: number;
          created_at: string;
          id: string;
          sector_id: string;
          status: string;
          supervisor_name: string;
          total_tasks: number;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          checklist_date: string;
          completed_tasks?: number;
          created_at?: string;
          id?: string;
          sector_id: string;
          status?: string;
          supervisor_name?: string;
          total_tasks?: number;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          checklist_date?: string;
          completed_tasks?: number;
          created_at?: string;
          id?: string;
          sector_id?: string;
          status?: string;
          supervisor_name?: string;
          total_tasks?: number;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "daily_checklists_sector_id_fkey";
            columns: ["sector_id"];
            isOneToOne: false;
            referencedRelation: "sectors";
            referencedColumns: ["id"];
          },
        ];
      };
      daily_task_records: {
        Row: {
          assigned_task_id: string | null;
          checklist_id: string;
          completed_at: string | null;
          created_at: string;
          display_order: number;
          group_name: string;
          id: string;
          mentioned_at: string | null;
          mentioned_by: string | null;
          mentioned_supervisor_id: string | null;
          note: string | null;
          scheduled_date: string;
          scheduled_time: string;
          sector_id: string;
          status: Database["public"]["Enums"]["task_status"];
          supervisor_name: string;
          task_template_id: string | null;
          title: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          assigned_task_id?: string | null;
          checklist_id: string;
          completed_at?: string | null;
          created_at?: string;
          display_order?: number;
          group_name?: string;
          id?: string;
          mentioned_at?: string | null;
          mentioned_by?: string | null;
          mentioned_supervisor_id?: string | null;
          note?: string | null;
          scheduled_date: string;
          scheduled_time: string;
          sector_id: string;
          status?: Database["public"]["Enums"]["task_status"];
          supervisor_name?: string;
          task_template_id?: string | null;
          title?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          assigned_task_id?: string | null;
          checklist_id?: string;
          completed_at?: string | null;
          created_at?: string;
          display_order?: number;
          group_name?: string;
          id?: string;
          mentioned_at?: string | null;
          mentioned_by?: string | null;
          mentioned_supervisor_id?: string | null;
          note?: string | null;
          scheduled_date?: string;
          scheduled_time?: string;
          sector_id?: string;
          status?: Database["public"]["Enums"]["task_status"];
          supervisor_name?: string;
          task_template_id?: string | null;
          title?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "daily_task_records_assigned_task_id_fkey";
            columns: ["assigned_task_id"];
            isOneToOne: false;
            referencedRelation: "assigned_tasks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "daily_task_records_checklist_id_fkey";
            columns: ["checklist_id"];
            isOneToOne: false;
            referencedRelation: "daily_checklists";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "daily_task_records_mentioned_by_fkey";
            columns: ["mentioned_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "daily_task_records_mentioned_supervisor_id_fkey";
            columns: ["mentioned_supervisor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "daily_task_records_sector_id_fkey";
            columns: ["sector_id"];
            isOneToOne: false;
            referencedRelation: "sectors";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "daily_task_records_task_template_id_fkey";
            columns: ["task_template_id"];
            isOneToOne: false;
            referencedRelation: "task_templates";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          created_at: string;
          entity_id: string | null;
          id: string;
          message: string;
          metadata: Json;
          read_at: string | null;
          recipient_id: string;
          title: string;
          type: string;
        };
        Insert: {
          created_at?: string;
          entity_id?: string | null;
          id?: string;
          message: string;
          metadata?: Json;
          read_at?: string | null;
          recipient_id: string;
          title: string;
          type: string;
        };
        Update: {
          created_at?: string;
          entity_id?: string | null;
          id?: string;
          message?: string;
          metadata?: Json;
          read_at?: string | null;
          recipient_id?: string;
          title?: string;
          type?: string;
        };
        Relationships: [];
      };
      quark_daily_records: {
        Row: {
          absence_minutes: number;
          bank_balance_minutes: number;
          bank_operation: string | null;
          bank_processed_until: string | null;
          bank_status: string | null;
          collaborator_id: string;
          excused_absence_minutes: number;
          extra_100_minutes: number;
          is_day_off: boolean;
          journey: string | null;
          late_minutes: number;
          night_extra_minutes: number;
          normal_extra_minutes: number;
          observation: string | null;
          scheduled_minutes: number;
          unexcused_absence_minutes: number;
          unit_id: number;
          updated_at: string;
          weekday: string | null;
          work_date: string;
          worked_minutes: number;
        };
        Insert: {
          absence_minutes?: number;
          bank_balance_minutes?: number;
          bank_operation?: string | null;
          bank_processed_until?: string | null;
          bank_status?: string | null;
          collaborator_id: string;
          excused_absence_minutes?: number;
          extra_100_minutes?: number;
          is_day_off?: boolean;
          journey?: string | null;
          late_minutes?: number;
          night_extra_minutes?: number;
          normal_extra_minutes?: number;
          observation?: string | null;
          scheduled_minutes?: number;
          unexcused_absence_minutes?: number;
          unit_id: number;
          updated_at?: string;
          weekday?: string | null;
          work_date: string;
          worked_minutes?: number;
        };
        Update: Partial<Database["public"]["Tables"]["quark_daily_records"]["Insert"]>;
        Relationships: [];
      };
      quark_home_locations: {
        Row: {
          address: string;
          city: string;
          collaborator_id: string;
          created_at: string;
          latitude: number;
          longitude: number;
          neighborhood: string;
          postal_code: string;
          state: string;
          unit_id: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          address: string;
          city: string;
          collaborator_id: string;
          created_at?: string;
          latitude: number;
          longitude: number;
          neighborhood?: string;
          postal_code?: string;
          state?: string;
          unit_id: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["quark_home_locations"]["Insert"]>;
        Relationships: [];
      };
      quark_people: {
        Row: {
          admission_date: string | null;
          api_sector: string | null;
          collaborator_id: string;
          first_seen_at: string;
          full_name: string;
          is_active: boolean;
          is_esocial: boolean;
          job_link_title: string | null;
          job_title: string | null;
          last_seen_at: string;
          registration: string | null;
          unit_city: string;
          unit_id: number;
          unit_name: string;
          updated_at: string;
        };
        Insert: {
          admission_date?: string | null;
          api_sector?: string | null;
          collaborator_id: string;
          first_seen_at?: string;
          full_name: string;
          is_active?: boolean;
          is_esocial?: boolean;
          job_link_title?: string | null;
          job_title?: string | null;
          last_seen_at?: string;
          registration?: string | null;
          unit_city: string;
          unit_id: number;
          unit_name: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["quark_people"]["Insert"]>;
        Relationships: [];
      };
      quark_people_directory: {
        Row: {
          city: string;
          collaborator_id: string;
          created_at: string;
          sector: string;
          supervisor: string;
          unit_id: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          city: string;
          collaborator_id: string;
          created_at?: string;
          sector: string;
          supervisor: string;
          unit_id: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["quark_people_directory"]["Insert"]>;
        Relationships: [];
      };
      quark_punches: {
        Row: {
          collaborator_id: string;
          is_active: boolean;
          is_offline: boolean;
          is_out_of_tolerance: boolean;
          latitude: number | null;
          location: string | null;
          longitude: number | null;
          observation: string | null;
          point_id: string;
          punch_time: string | null;
          punched_at: string | null;
          record_type: string | null;
          unit_id: number;
          updated_at: string;
          work_date: string;
        };
        Insert: {
          collaborator_id: string;
          is_active?: boolean;
          is_offline?: boolean;
          is_out_of_tolerance?: boolean;
          latitude?: number | null;
          location?: string | null;
          longitude?: number | null;
          observation?: string | null;
          point_id: string;
          punch_time?: string | null;
          punched_at?: string | null;
          record_type?: string | null;
          unit_id: number;
          updated_at?: string;
          work_date: string;
        };
        Update: Partial<Database["public"]["Tables"]["quark_punches"]["Insert"]>;
        Relationships: [];
      };
      quark_toa_windows: QualityTable<{
        work_date: string;
        bucket: string;
        resource_key: string;
        technician_name: string;
        login: string | null;
        first_minute: number | null;
        last_minute: number | null;
        updated_at: string;
      }>;
      quark_sync_runs: {
        Row: {
          completed_at: string | null;
          days_processed: number;
          error_message: string | null;
          id: string;
          people_processed: number;
          period_end: string;
          period_start: string;
          punches_processed: number;
          requested_by: string | null;
          started_at: string;
          status: string;
          units_processed: number;
        };
        Insert: {
          completed_at?: string | null;
          days_processed?: number;
          error_message?: string | null;
          id?: string;
          people_processed?: number;
          period_end: string;
          period_start: string;
          punches_processed?: number;
          requested_by?: string | null;
          started_at?: string;
          status?: string;
          units_processed?: number;
        };
        Update: Partial<Database["public"]["Tables"]["quark_sync_runs"]["Insert"]>;
        Relationships: [];
      };
      profiles: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          created_at: string;
          email: string | null;
          full_name: string;
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          sector_id: string | null;
          status: Database["public"]["Enums"]["user_status"];
          updated_at: string;
        };
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string;
          email?: string | null;
          full_name?: string;
          id: string;
          role?: Database["public"]["Enums"]["app_role"];
          sector_id?: string | null;
          status?: Database["public"]["Enums"]["user_status"];
          updated_at?: string;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string;
          email?: string | null;
          full_name?: string;
          id?: string;
          role?: Database["public"]["Enums"]["app_role"];
          sector_id?: string | null;
          status?: Database["public"]["Enums"]["user_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_sector_id_fkey";
            columns: ["sector_id"];
            isOneToOne: false;
            referencedRelation: "sectors";
            referencedColumns: ["id"];
          },
        ];
      };
      schedule_operational_sheets: QualityTable<{
        id: string;
        draft_id: string;
        city: string;
        sector: string;
        schedule_month: string;
        spreadsheet_id: string;
        sheet_tab: string;
        spreadsheet_url: string;
        planned_payload: Json;
        current_payload: Json;
        removed_roster_names?: string[];
        created_by: string;
        synced_by: string | null;
        last_synced_at: string | null;
        created_at: string;
        updated_at: string;
        deletion_requested_at?: string | null;
        deleted_at?: string | null;
        deleted_by?: string | null;
      }>;
      schedule_operational_changes: QualityTable<{
        id: string;
        sheet_id: string;
        actor_id: string;
        employee_key: string;
        employee_name: string;
        duty_date: string;
        planned_code: string;
        previous_code: string;
        current_code: string;
        created_at: string;
      }>;
      schedule_generation_policies: QualityTable<
        {
          id: string;
          city: string;
          sector: string;
          rules: Json;
          version: number;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          city: string;
          sector: string;
          rules: Json;
          version?: number;
          updated_by?: string | null;
          id?: string;
        }
      >;
      schedule_generation_drafts: QualityTable<
        {
          id: string;
          city: string;
          sector: string;
          schedule_month: string;
          revision: number;
          source_upload_id: string | null;
          source_month: string | null;
          payload: Json;
          policy_snapshot: Json;
          warnings: Json;
          status: "draft" | "approved" | "rejected";
          created_by: string;
          reviewed_by: string | null;
          reviewed_at: string | null;
          archived_at: string | null;
          archived_by: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          city: string;
          sector: string;
          schedule_month: string;
          revision: number;
          source_upload_id?: string | null;
          source_month?: string | null;
          payload: Json;
          policy_snapshot: Json;
          warnings: Json;
          status?: "draft" | "approved" | "rejected";
          created_by: string;
          archived_at?: string | null;
          archived_by?: string | null;
        }
      >;
      schedule_generation_events: QualityTable<
        {
          id: string;
          draft_id: string;
          actor_id: string;
          action: "generated" | "edited" | "validated" | "submitted" | "approved" | "rejected";
          changes: Json;
          created_at: string;
        },
        {
          draft_id: string;
          actor_id: string;
          action: "generated" | "edited" | "validated" | "submitted" | "approved" | "rejected";
          changes?: Json;
          id?: string;
        }
      >;
      schedule_date_notes: {
        Row: {
          author_id: string | null;
          body: string;
          created_at: string;
          id: string;
          note_date: string;
          schedule_upload_id: string;
          updated_at: string;
        };
        Insert: {
          author_id?: string | null;
          body: string;
          created_at?: string;
          id?: string;
          note_date: string;
          schedule_upload_id: string;
          updated_at?: string;
        };
        Update: {
          author_id?: string | null;
          body?: string;
          created_at?: string;
          id?: string;
          note_date?: string;
          schedule_upload_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "schedule_date_notes_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "schedule_date_notes_schedule_upload_id_fkey";
            columns: ["schedule_upload_id"];
            isOneToOne: false;
            referencedRelation: "schedule_uploads";
            referencedColumns: ["id"];
          },
        ];
      };
      schedule_suggestions: {
        Row: {
          author_id: string;
          category: string;
          city: string | null;
          created_at: string;
          id: string;
          manager_response: string | null;
          message: string;
          reviewed_at: string | null;
          reviewed_by: string | null;
          schedule_month: string | null;
          schedule_upload_id: string | null;
          sector: string | null;
          status: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          author_id: string;
          category: string;
          city?: string | null;
          created_at?: string;
          id?: string;
          manager_response?: string | null;
          message: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          schedule_month?: string | null;
          schedule_upload_id?: string | null;
          sector?: string | null;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          author_id?: string;
          category?: string;
          city?: string | null;
          created_at?: string;
          id?: string;
          manager_response?: string | null;
          message?: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          schedule_month?: string | null;
          schedule_upload_id?: string | null;
          sector?: string | null;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "schedule_suggestions_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "schedule_suggestions_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "schedule_suggestions_schedule_upload_id_fkey";
            columns: ["schedule_upload_id"];
            isOneToOne: false;
            referencedRelation: "schedule_uploads";
            referencedColumns: ["id"];
          },
        ];
      };
      schedule_uploads: {
        Row: {
          city: string;
          employee_count: number;
          entry_count: number;
          id: string;
          imported_at: string;
          imported_by: string | null;
          payload: Json;
          schedule_month: string;
          sector: string;
          source_file: string;
          source_sheet: string;
          updated_at: string;
        };
        Insert: {
          city: string;
          employee_count?: number;
          entry_count?: number;
          id?: string;
          imported_at?: string;
          imported_by?: string | null;
          payload: Json;
          schedule_month: string;
          sector: string;
          source_file: string;
          source_sheet: string;
          updated_at?: string;
        };
        Update: {
          city?: string;
          employee_count?: number;
          entry_count?: number;
          id?: string;
          imported_at?: string;
          imported_by?: string | null;
          payload?: Json;
          schedule_month?: string;
          sector?: string;
          source_file?: string;
          source_sheet?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "schedule_uploads_imported_by_fkey";
            columns: ["imported_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      sectors: {
        Row: {
          code: string;
          color: string;
          created_at: string;
          id: string;
          is_active: boolean;
          name: string;
          slug: string;
          sort_order: number;
          subtitle: string;
        };
        Insert: {
          code: string;
          color?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name: string;
          slug: string;
          sort_order?: number;
          subtitle?: string;
        };
        Update: {
          code?: string;
          color?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name?: string;
          slug?: string;
          sort_order?: number;
          subtitle?: string;
        };
        Relationships: [];
      };
      task_templates: {
        Row: {
          code: string | null;
          created_at: string;
          due_time: string;
          group_name: string;
          id: string;
          is_active: boolean;
          owner_id: string | null;
          sector_id: string;
          sort_order: number;
          title: string;
          updated_at: string;
          weekdays: number[];
        };
        Insert: {
          code?: string | null;
          created_at?: string;
          due_time: string;
          group_name?: string;
          id?: string;
          is_active?: boolean;
          owner_id?: string | null;
          sector_id: string;
          sort_order?: number;
          title: string;
          updated_at?: string;
          weekdays?: number[];
        };
        Update: {
          code?: string | null;
          created_at?: string;
          due_time?: string;
          group_name?: string;
          id?: string;
          is_active?: boolean;
          owner_id?: string | null;
          sector_id?: string;
          sort_order?: number;
          title?: string;
          updated_at?: string;
          weekdays?: number[];
        };
        Relationships: [
          {
            foreignKeyName: "task_templates_owner_id_fkey";
            columns: ["owner_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "task_templates_sector_id_fkey";
            columns: ["sector_id"];
            isOneToOne: false;
            referencedRelation: "sectors";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      import_quark_toa_windows: {
        Args: { p_bucket: string; p_rows: Json };
        Returns: number;
      };
      get_quark_deviation_punch_windows: {
        Args: { p_days: Json };
        Returns: {
          unit_id: number;
          collaborator_id: string;
          work_date: string;
          first_minute: number;
          last_minute: number;
          distinct_marks: number;
        }[];
      };
      import_vistoria_supervisores: {
        Args: { p_city: string; p_rows: Json };
        Returns: number;
      };
      set_vistoria_supervisor: {
        Args: { p_supervisor: string | null; p_rows: Json };
        Returns: number;
      };
      publish_sla_warranty_import: { Args: { p_import_id: string }; Returns: undefined };
      save_quality_directory: { Args: { p_entries: Json }; Returns: undefined };
      publish_quality_import: { Args: { p_import_id: string }; Returns: undefined };
      quality_tc_incremental_manifest: { Args: Record<never, never>; Returns: Json };
      quality_tc_incremental_page: {
        Args: { p_import_id: string; p_after: number };
        Returns: Json;
      };
      quality_tc_incremental_start: {
        Args: {
          p_base_import_id: string | null;
          p_source_file: string;
          p_row_count: number;
          p_change_count: number;
          p_metadata: Json;
        };
        Returns: string;
      };
      quality_tc_incremental_append: {
        Args: { p_upload_id: string; p_chunk_index: number; p_records: Json };
        Returns: undefined;
      };
      quality_tc_incremental_finish: {
        Args: { p_upload_id: string; p_cancel?: boolean };
        Returns: Json;
      };
      quality_vt_incremental_manifest: Database["public"]["Functions"]["quality_tc_incremental_manifest"];
      quality_vt_incremental_page: Database["public"]["Functions"]["quality_tc_incremental_page"];
      quality_vt_incremental_start: Database["public"]["Functions"]["quality_tc_incremental_start"];
      quality_vt_incremental_append: Database["public"]["Functions"]["quality_tc_incremental_append"];
      quality_vt_incremental_finish: Database["public"]["Functions"]["quality_tc_incremental_finish"];
      can_access_schedules: { Args: { _uid: string }; Returns: boolean };
      can_manage_schedules: { Args: { _uid: string }; Returns: boolean };
      is_active_user: { Args: { _uid: string }; Returns: boolean };
      is_admin: { Args: { _uid: string }; Returns: boolean };
      is_controller: { Args: { _uid: string }; Returns: boolean };
      list_my_conversation_managers: {
        Args: Record<PropertyKey, never>;
        Returns: {
          last_message_at: string;
          manager_id: string;
          manager_name: string;
          unread_count: number;
        }[];
      };
      move_daily_task: {
        Args: {
          p_record_id: string;
          p_record_ids: string[];
          p_target_status: Database["public"]["Enums"]["task_status"];
        };
        Returns: undefined;
      };
      reorder_daily_tasks: { Args: { p_record_ids: string[] }; Returns: undefined };
      user_sector: { Args: { _uid: string }; Returns: string };
    };
    Enums: {
      app_role: "supervisor" | "controller" | "admin";
      task_status: "pending" | "completed" | "reopened";
      user_status: "pending" | "active" | "rejected" | "inactive";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      app_role: ["supervisor", "controller", "admin"],
      task_status: ["pending", "completed", "reopened"],
      user_status: ["pending", "active", "rejected", "inactive"],
    },
  },
} as const;
