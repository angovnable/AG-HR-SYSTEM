export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      applications: {
        Row: {
          candidate_name: string
          created_at: string
          created_by: string
          email: string
          hired_profile_id: string | null
          id: string
          job_posting_id: string
          organization_id: string
          phone: string | null
          resume_file_path: string | null
          status: string
          updated_at: string
        }
        Insert: {
          candidate_name: string
          created_at?: string
          created_by: string
          email: string
          hired_profile_id?: string | null
          id?: string
          job_posting_id: string
          organization_id: string
          phone?: string | null
          resume_file_path?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          candidate_name?: string
          created_at?: string
          created_by?: string
          email?: string
          hired_profile_id?: string | null
          id?: string
          job_posting_id?: string
          organization_id?: string
          phone?: string | null
          resume_file_path?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "applications_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_hired_profile_id_fkey"
            columns: ["hired_profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_job_posting_id_fkey"
            columns: ["job_posting_id"]
            isOneToOne: false
            referencedRelation: "job_postings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_days: {
        Row: {
          created_at: string
          employee_id: string
          first_clock_in_at: string | null
          id: string
          is_manual_override: boolean
          late_minutes_since_start: number | null
          non_deductible_reason: string | null
          minutes_late: number
          organization_id: string
          override_by: string | null
          override_reason: string | null
          status: string
          updated_at: string
          work_date: string
          work_location_id: string | null
        }
        Insert: {
          created_at?: string
          employee_id: string
          first_clock_in_at?: string | null
          id?: string
          is_manual_override?: boolean
          late_minutes_since_start?: number | null
          non_deductible_reason?: string | null
          minutes_late?: number
          organization_id: string
          override_by?: string | null
          override_reason?: string | null
          status: string
          updated_at?: string
          work_date: string
          work_location_id?: string | null
        }
        Update: {
          created_at?: string
          employee_id?: string
          first_clock_in_at?: string | null
          id?: string
          is_manual_override?: boolean
          late_minutes_since_start?: number | null
          non_deductible_reason?: string | null
          minutes_late?: number
          organization_id?: string
          override_by?: string | null
          override_reason?: string | null
          status?: string
          updated_at?: string
          work_date?: string
          work_location_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_days_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_days_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_days_override_by_fkey"
            columns: ["override_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_days_work_location_id_fkey"
            columns: ["work_location_id"]
            isOneToOne: false
            referencedRelation: "work_locations"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_events: {
        Row: {
          accuracy_meters: number | null
          attempt_id: string | null
          client_captured_at: string
          clock_skew_seconds: number | null
          created_at: string
          device_reported_at: string | null
          distance_meters: number
          employee_id: string
          event_type: string
          id: string
          latitude: number
          longitude: number
          organization_id: string
          time_flag_reason: string | null
          time_flagged: boolean
          time_source: string
          work_location_id: string
        }
        Insert: {
          accuracy_meters?: number | null
          attempt_id?: string | null
          client_captured_at: string
          clock_skew_seconds?: number | null
          created_at?: string
          device_reported_at?: string | null
          distance_meters: number
          employee_id: string
          event_type: string
          id?: string
          latitude: number
          longitude: number
          organization_id: string
          time_flag_reason?: string | null
          time_flagged?: boolean
          time_source?: string
          work_location_id: string
        }
        Update: {
          accuracy_meters?: number | null
          attempt_id?: string | null
          client_captured_at?: string
          clock_skew_seconds?: number | null
          created_at?: string
          device_reported_at?: string | null
          distance_meters?: number
          employee_id?: string
          event_type?: string
          id?: string
          latitude?: number
          longitude?: number
          organization_id?: string
          time_flag_reason?: string | null
          time_flagged?: boolean
          time_source?: string
          work_location_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_events_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_events_work_location_id_fkey"
            columns: ["work_location_id"]
            isOneToOne: false
            referencedRelation: "work_locations"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          id: string
          metadata: Json | null
          organization_id: string
          reason: string | null
          target_id: string
          target_table: string
        }
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          id?: string
          metadata?: Json | null
          organization_id: string
          reason?: string | null
          target_id: string
          target_table: string
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          id?: string
          metadata?: Json | null
          organization_id?: string
          reason?: string | null
          target_id?: string
          target_table?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_participants: {
        Row: {
          conversation_id: string
          created_at: string
          id: string
          profile_id: string
        }
        Insert: {
          conversation_id: string
          created_at?: string
          id?: string
          profile_id: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          id?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_participants_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_participants_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          created_at: string
          created_by: string
          department: string | null
          department_id: string | null
          direct_pair_key: string | null
          id: string
          last_message_at: string | null
          last_message_preview: string | null
          organization_id: string
          title: string | null
          type: string
        }
        Insert: {
          created_at?: string
          created_by: string
          department?: string | null
          department_id?: string | null
          direct_pair_key?: string | null
          id?: string
          last_message_at?: string | null
          last_message_preview?: string | null
          organization_id: string
          title?: string | null
          type: string
        }
        Update: {
          created_at?: string
          created_by?: string
          department?: string | null
          department_id?: string | null
          direct_pair_key?: string | null
          id?: string
          last_message_at?: string | null
          last_message_preview?: string | null
          organization_id?: string
          title?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      deductions: {
        Row: {
          adjusted_by: string | null
          adjustment_reason: string | null
          amount: number
          attendance_day_id: string | null
          created_at: string
          deduction_type: string
          employee_id: string
          hours_late: number | null
          late_minutes: number | null
          rule_block_minutes: number | null
          rule_block_amount_kes: number | null
          converted_from_lateness: boolean
          id: string
          is_manual_adjustment: boolean
          is_reversed: boolean
          organization_id: string
          reversed_at: string | null
          reversed_by: string | null
          reversed_reason: string | null
          updated_at: string
          work_date: string
        }
        Insert: {
          adjusted_by?: string | null
          adjustment_reason?: string | null
          amount: number
          attendance_day_id?: string | null
          created_at?: string
          deduction_type: string
          employee_id: string
          hours_late?: number | null
          late_minutes?: number | null
          rule_block_minutes?: number | null
          rule_block_amount_kes?: number | null
          converted_from_lateness?: boolean
          id?: string
          is_manual_adjustment?: boolean
          is_reversed?: boolean
          organization_id: string
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          updated_at?: string
          work_date: string
        }
        Update: {
          adjusted_by?: string | null
          adjustment_reason?: string | null
          amount?: number
          attendance_day_id?: string | null
          created_at?: string
          deduction_type?: string
          employee_id?: string
          hours_late?: number | null
          late_minutes?: number | null
          rule_block_minutes?: number | null
          rule_block_amount_kes?: number | null
          converted_from_lateness?: boolean
          id?: string
          is_manual_adjustment?: boolean
          is_reversed?: boolean
          organization_id?: string
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          updated_at?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "deductions_adjusted_by_fkey"
            columns: ["adjusted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deductions_attendance_day_id_fkey"
            columns: ["attendance_day_id"]
            isOneToOne: false
            referencedRelation: "attendance_days"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deductions_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deductions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deductions_reversed_by_fkey"
            columns: ["reversed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      department_backfill_report: {
        Row: {
          conversation_id: string | null
          created_at: string
          detail: string | null
          id: string
          issue: string
          legacy_value: string | null
          organization_id: string
          profile_id: string | null
        }
        Insert: {
          conversation_id?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          issue: string
          legacy_value?: string | null
          organization_id: string
          profile_id?: string | null
        }
        Update: {
          conversation_id?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          issue?: string
          legacy_value?: string | null
          organization_id?: string
          profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "department_backfill_report_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "department_backfill_report_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "department_backfill_report_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      departments: {
        Row: {
          created_at: string
          id: string
          name: string
          organization_id: string
          parent_department_id: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          organization_id: string
          parent_department_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          organization_id?: string
          parent_department_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "departments_parent_department_id_fkey"
            columns: ["parent_department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_department_history: {
        Row: {
          changed_by: string | null
          created_at: string
          effective_date: string
          employee_id: string
          from_department_id: string | null
          id: string
          note: string | null
          organization_id: string
          to_department_id: string | null
        }
        Insert: {
          changed_by?: string | null
          created_at?: string
          effective_date?: string
          employee_id: string
          from_department_id?: string | null
          id?: string
          note?: string | null
          organization_id: string
          to_department_id?: string | null
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          effective_date?: string
          employee_id?: string
          from_department_id?: string | null
          id?: string
          note?: string | null
          organization_id?: string
          to_department_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_department_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_department_history_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_department_history_from_department_id_fkey"
            columns: ["from_department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_department_history_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_department_history_to_department_id_fkey"
            columns: ["to_department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_documents: {
        Row: {
          document_type: string
          expiry_alert_sent_at: string | null
          expiry_date: string | null
          file_path: string
          id: string
          organization_id: string
          profile_id: string
          uploaded_at: string
          uploaded_by: string
        }
        Insert: {
          document_type: string
          expiry_alert_sent_at?: string | null
          expiry_date?: string | null
          file_path: string
          id?: string
          organization_id: string
          profile_id: string
          uploaded_at?: string
          uploaded_by: string
        }
        Update: {
          document_type?: string
          expiry_alert_sent_at?: string | null
          expiry_date?: string | null
          file_path?: string
          id?: string
          organization_id?: string
          profile_id?: string
          uploaded_at?: string
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_documents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_documents_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      interviews: {
        Row: {
          application_id: string
          created_at: string
          id: string
          interviewer_id: string | null
          notes: string | null
          organization_id: string
          scheduled_at: string
          score: number | null
          updated_at: string
        }
        Insert: {
          application_id: string
          created_at?: string
          id?: string
          interviewer_id?: string | null
          notes?: string | null
          organization_id: string
          scheduled_at: string
          score?: number | null
          updated_at?: string
        }
        Update: {
          application_id?: string
          created_at?: string
          id?: string
          interviewer_id?: string | null
          notes?: string | null
          organization_id?: string
          scheduled_at?: string
          score?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "interviews_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interviews_interviewer_id_fkey"
            columns: ["interviewer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interviews_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      job_postings: {
        Row: {
          created_at: string
          created_by: string
          department_id: string | null
          description: string | null
          id: string
          organization_id: string
          position_id: string | null
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by: string
          department_id?: string | null
          description?: string | null
          id?: string
          organization_id: string
          position_id?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          department_id?: string | null
          description?: string | null
          id?: string
          organization_id?: string
          position_id?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_postings_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_postings_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_postings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_postings_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
      kpi_definitions: {
        Row: {
          created_at: string
          department_id: string | null
          description: string | null
          id: string
          name: string
          organization_id: string
          status: string
          target_type: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: string
          name: string
          organization_id: string
          status?: string
          target_type?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: string
          target_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kpi_definitions_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kpi_definitions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_requests: {
        Row: {
          admin_comment: string | null
          created_at: string
          days_requested: number | null
          employee_id: string
          end_date: string
          id: string
          leave_type_id: string
          organization_id: string
          reason: string
          reviewed_at: string | null
          reviewed_by: string | null
          start_date: string
          status: string
          updated_at: string
        }
        Insert: {
          admin_comment?: string | null
          created_at?: string
          days_requested?: number | null
          employee_id: string
          end_date: string
          id?: string
          leave_type_id: string
          organization_id: string
          reason: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          start_date: string
          status?: string
          updated_at?: string
        }
        Update: {
          admin_comment?: string | null
          created_at?: string
          days_requested?: number | null
          employee_id?: string
          end_date?: string
          id?: string
          leave_type_id?: string
          organization_id?: string
          reason?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          start_date?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_leave_type_id_fkey"
            columns: ["leave_type_id"]
            isOneToOne: false
            referencedRelation: "leave_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_allowances: {
        Row: {
          days: number
          employee_id: string
          id: string
          leave_type_id: string
          note: string | null
          organization_id: string
          set_at: string
          set_by: string | null
          year: number
        }
        Insert: {
          days: number
          employee_id: string
          id?: string
          leave_type_id: string
          note?: string | null
          organization_id: string
          set_at?: string
          set_by?: string | null
          year: number
        }
        Update: {
          days?: number
          employee_id?: string
          id?: string
          leave_type_id?: string
          note?: string | null
          organization_id?: string
          set_at?: string
          set_by?: string | null
          year?: number
        }
        Relationships: []
      }
      leave_adjustments: {
        Row: {
          created_at: string
          created_by: string
          days: number
          employee_id: string
          id: string
          leave_type_id: string
          organization_id: string
          reason: string
          year: number
        }
        Insert: {
          created_at?: string
          created_by: string
          days: number
          employee_id: string
          id?: string
          leave_type_id: string
          organization_id: string
          reason: string
          year: number
        }
        Update: {
          created_at?: string
          created_by?: string
          days?: number
          employee_id?: string
          id?: string
          leave_type_id?: string
          organization_id?: string
          reason?: string
          year?: number
        }
        Relationships: []
      }
      leave_types: {
        Row: {
          annual_entitlement_days: number
          created_at: string
          id: string
          is_unlimited: boolean
          name: string
          organization_id: string
          status: string
          type_key: string | null
          updated_at: string
        }
        Insert: {
          annual_entitlement_days?: number
          created_at?: string
          id?: string
          is_unlimited?: boolean
          name: string
          organization_id: string
          status?: string
          type_key?: string | null
          updated_at?: string
        }
        Update: {
          annual_entitlement_days?: number
          created_at?: string
          id?: string
          is_unlimited?: boolean
          name?: string
          organization_id?: string
          status?: string
          type_key?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_types_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string | null
          conversation_id: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          image_url: string | null
          organization_id: string
          sender_id: string
        }
        Insert: {
          body?: string | null
          conversation_id: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          image_url?: string | null
          organization_id: string
          sender_id: string
        }
        Update: {
          body?: string | null
          conversation_id?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          image_url?: string | null
          organization_id?: string
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string
          created_at: string
          id: string
          link: string | null
          organization_id: string
          profile_id: string
          read_at: string | null
          title: string
          type: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          link?: string | null
          organization_id: string
          profile_id: string
          read_at?: string | null
          title: string
          type: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          link?: string | null
          organization_id?: string
          profile_id?: string
          read_at?: string | null
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      onboarding_checklists: {
        Row: {
          created_at: string
          id: string
          organization_id: string
          sort_order: number
          status: string
          task_name: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          organization_id: string
          sort_order?: number
          status?: string
          task_name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string
          sort_order?: number
          status?: string
          task_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_checklists_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      onboarding_tasks: {
        Row: {
          checklist_item_id: string | null
          completed_at: string | null
          completed_by: string | null
          created_at: string
          id: string
          organization_id: string
          profile_id: string
          task_name: string
        }
        Insert: {
          checklist_item_id?: string | null
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          id?: string
          organization_id: string
          profile_id: string
          task_name: string
        }
        Update: {
          checklist_item_id?: string | null
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          profile_id?: string
          task_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_tasks_checklist_item_id_fkey"
            columns: ["checklist_item_id"]
            isOneToOne: false
            referencedRelation: "onboarding_checklists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_tasks_completed_by_fkey"
            columns: ["completed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_tasks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_tasks_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bonuses: {
        Row: {
          amount: number
          awarded_by: string
          category: string
          created_at: string
          employee_id: string
          id: string
          is_reversed: boolean
          organization_id: string
          pay_period: string
          reason: string
          reversed_at: string | null
          reversed_by: string | null
          reversed_reason: string | null
          updated_at: string
        }
        Insert: {
          amount: number
          awarded_by: string
          category: string
          created_at?: string
          employee_id: string
          id?: string
          is_reversed?: boolean
          organization_id: string
          pay_period: string
          reason: string
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          awarded_by?: string
          category?: string
          created_at?: string
          employee_id?: string
          id?: string
          is_reversed?: boolean
          organization_id?: string
          pay_period?: string
          reason?: string
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      pay_period_entries: {
        Row: {
          base_salary: number | null
          bonus_count: number
          bonus_lines: Json
          created_at: string
          deduction_count: number
          employee_id: string
          id: string
          lines: Json
          net_pay: number | null
          organization_id: string
          overtime_count: number
          overtime_lines: Json
          pay_period_id: string
          period: string
          total_bonuses: number
          total_deductions: number
          total_night_shift: number
          night_shift_count: number
          night_shift_lines: Json
          total_overtime: number
        }
        Insert: {
          base_salary?: number | null
          bonus_count?: number
          bonus_lines?: Json
          created_at?: string
          deduction_count?: number
          employee_id: string
          id?: string
          lines?: Json
          net_pay?: number | null
          organization_id: string
          overtime_count?: number
          overtime_lines?: Json
          pay_period_id: string
          period: string
          total_bonuses?: number
          total_deductions?: number
          total_overtime?: number
          total_night_shift?: number
          night_shift_count?: number
          night_shift_lines?: Json
        }
        Update: {
          base_salary?: number | null
          bonus_count?: number
          bonus_lines?: Json
          created_at?: string
          deduction_count?: number
          employee_id?: string
          id?: string
          lines?: Json
          net_pay?: number | null
          organization_id?: string
          overtime_count?: number
          overtime_lines?: Json
          pay_period_id?: string
          period?: string
          total_bonuses?: number
          total_deductions?: number
          total_overtime?: number
          total_night_shift?: number
          night_shift_count?: number
          night_shift_lines?: Json
        }
        Relationships: []
      }
      payslip_batch_runs: {
        Row: {
          failed_count: number
          finished_at: string | null
          force: boolean
          generated_count: number
          heartbeat_at: string
          id: string
          mode: string
          organization_id: string
          period: string
          skipped_count: number
          started_at: string
          started_by: string
          status: string
        }
        Insert: {
          failed_count?: number
          finished_at?: string | null
          force?: boolean
          generated_count?: number
          heartbeat_at?: string
          id?: string
          mode: string
          organization_id: string
          period: string
          skipped_count?: number
          started_at?: string
          started_by: string
          status?: string
        }
        Update: {
          failed_count?: number
          finished_at?: string | null
          force?: boolean
          generated_count?: number
          heartbeat_at?: string
          id?: string
          mode?: string
          organization_id?: string
          period?: string
          skipped_count?: number
          started_at?: string
          started_by?: string
          status?: string
        }
        Relationships: []
      }
      pay_periods: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          created_at: string
          end_date: string
          id: string
          organization_id: string
          period: string
          reopen_reason: string | null
          reopened_at: string | null
          reopened_by: string | null
          start_date: string
          status: string
          updated_at: string
        }
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          end_date: string
          id?: string
          organization_id: string
          period: string
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          start_date: string
          status?: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          end_date?: string
          id?: string
          organization_id?: string
          period?: string
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          start_date?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      organization_settings: {
        Row: {
          created_at: string
          document_expiry_alert_days: number
          inactivity_timeout_minutes: number
          late_deduction_rate_kes_per_hour: number
          late_first_block_minutes: number
          late_first_block_amount_kes: number
          organization_id: string
          overtime_max_hours_per_day: number
          overtime_rate_per_hour_kes: number
          night_shift_amount_kes: number
          night_shift_window_start: string
          performance_review_cycle: string
          updated_at: string
          working_days_of_week: number[]
          working_days_per_month: number
        }
        Insert: {
          created_at?: string
          document_expiry_alert_days?: number
          inactivity_timeout_minutes?: number
          late_deduction_rate_kes_per_hour?: number
          late_first_block_minutes?: number
          late_first_block_amount_kes?: number
          organization_id: string
          overtime_max_hours_per_day?: number
          overtime_rate_per_hour_kes?: number
          night_shift_amount_kes?: number
          night_shift_window_start?: string
          performance_review_cycle?: string
          updated_at?: string
          working_days_of_week?: number[]
          working_days_per_month?: number
        }
        Update: {
          created_at?: string
          document_expiry_alert_days?: number
          inactivity_timeout_minutes?: number
          late_deduction_rate_kes_per_hour?: number
          late_first_block_minutes?: number
          late_first_block_amount_kes?: number
          organization_id?: string
          overtime_max_hours_per_day?: number
          overtime_rate_per_hour_kes?: number
          night_shift_amount_kes?: number
          night_shift_window_start?: string
          performance_review_cycle?: string
          updated_at?: string
          working_days_of_week?: number[]
          working_days_per_month?: number
        }
        Relationships: [
          {
            foreignKeyName: "organization_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          accent_color: string | null
          address_line: string | null
          brand_color: string | null
          created_at: string
          id: string
          logo_path: string | null
          name: string
          secondary_color: string | null
          status: string
          updated_at: string
        }
        Insert: {
          accent_color?: string | null
          address_line?: string | null
          brand_color?: string | null
          created_at?: string
          id?: string
          logo_path?: string | null
          name: string
          secondary_color?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          accent_color?: string | null
          address_line?: string | null
          brand_color?: string | null
          created_at?: string
          id?: string
          logo_path?: string | null
          name?: string
          secondary_color?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      performance_review_scores: {
        Row: {
          comment: string | null
          created_at: string
          id: string
          kpi_id: string
          organization_id: string
          review_id: string
          score: number | null
          updated_at: string
        }
        Insert: {
          comment?: string | null
          created_at?: string
          id?: string
          kpi_id: string
          organization_id: string
          review_id: string
          score?: number | null
          updated_at?: string
        }
        Update: {
          comment?: string | null
          created_at?: string
          id?: string
          kpi_id?: string
          organization_id?: string
          review_id?: string
          score?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "performance_review_scores_kpi_id_fkey"
            columns: ["kpi_id"]
            isOneToOne: false
            referencedRelation: "kpi_definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "performance_review_scores_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "performance_review_scores_review_id_fkey"
            columns: ["review_id"]
            isOneToOne: false
            referencedRelation: "performance_reviews"
            referencedColumns: ["id"]
          },
        ]
      }
      performance_reviews: {
        Row: {
          comments: string | null
          created_at: string
          id: string
          organization_id: string
          overall_score: number | null
          period_end: string
          period_start: string
          profile_id: string
          review_type: string
          reviewer_id: string | null
          status: string
          submitted_at: string | null
          updated_at: string
        }
        Insert: {
          comments?: string | null
          created_at?: string
          id?: string
          organization_id: string
          overall_score?: number | null
          period_end: string
          period_start: string
          profile_id: string
          review_type: string
          reviewer_id?: string | null
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          comments?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          overall_score?: number | null
          period_end?: string
          period_start?: string
          profile_id?: string
          review_type?: string
          reviewer_id?: string | null
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "performance_reviews_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "performance_reviews_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "performance_reviews_reviewer_id_fkey"
            columns: ["reviewer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      positions: {
        Row: {
          created_at: string
          department_id: string
          id: string
          organization_id: string
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          department_id: string
          id?: string
          organization_id: string
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          department_id?: string
          id?: string
          organization_id?: string
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "positions_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "positions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          base_salary: number | null
          contract_end_date: string | null
          contract_expiry_alert_sent_at: string | null
          contract_start_date: string | null
          created_at: string
          department: string | null
          department_id: string | null
          email: string
          employment_type: string
          full_name: string
          id: string
          job_title: string | null
          must_change_password: boolean
          next_of_kin_name: string | null
          next_of_kin_phone: string | null
          organization_id: string
          phone: string | null
          photo_url: string | null
          position_id: string | null
          profile_completed: boolean
          reporting_manager_id: string | null
          role: string
          status: string
          updated_at: string
          username: string
          work_location_id: string | null
        }
        Insert: {
          base_salary?: number | null
          contract_end_date?: string | null
          contract_expiry_alert_sent_at?: string | null
          contract_start_date?: string | null
          created_at?: string
          department?: string | null
          department_id?: string | null
          email: string
          employment_type?: string
          full_name: string
          id: string
          job_title?: string | null
          must_change_password?: boolean
          next_of_kin_name?: string | null
          next_of_kin_phone?: string | null
          organization_id: string
          phone?: string | null
          photo_url?: string | null
          position_id?: string | null
          profile_completed?: boolean
          reporting_manager_id?: string | null
          role: string
          status?: string
          updated_at?: string
          username: string
          work_location_id?: string | null
        }
        Update: {
          base_salary?: number | null
          contract_end_date?: string | null
          contract_expiry_alert_sent_at?: string | null
          contract_start_date?: string | null
          created_at?: string
          department?: string | null
          department_id?: string | null
          email?: string
          employment_type?: string
          full_name?: string
          id?: string
          job_title?: string | null
          must_change_password?: boolean
          next_of_kin_name?: string | null
          next_of_kin_phone?: string | null
          organization_id?: string
          phone?: string | null
          photo_url?: string | null
          position_id?: string | null
          profile_completed?: boolean
          reporting_manager_id?: string | null
          role?: string
          status?: string
          updated_at?: string
          username?: string
          work_location_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_reporting_manager_id_fkey"
            columns: ["reporting_manager_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_work_location_id_fkey"
            columns: ["work_location_id"]
            isOneToOne: false
            referencedRelation: "work_locations"
            referencedColumns: ["id"]
          },
        ]
      }
      company_closures: {
        Row: {
          created_at: string
          created_by: string | null
          end_date: string
          id: string
          name: string
          organization_id: string
          start_date: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          end_date: string
          id?: string
          name: string
          organization_id: string
          start_date: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          end_date?: string
          id?: string
          name?: string
          organization_id?: string
          start_date?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_closures_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_closures_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      closure_exemptions: {
        Row: {
          closure_id: string
          created_at: string
          employee_id: string
          organization_id: string
        }
        Insert: {
          closure_id: string
          created_at?: string
          employee_id: string
          organization_id: string
        }
        Update: {
          closure_id?: string
          created_at?: string
          employee_id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "closure_exemptions_closure_id_fkey"
            columns: ["closure_id"]
            isOneToOne: false
            referencedRelation: "company_closures"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closure_exemptions_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closure_exemptions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      overtime_records: {
        Row: {
          amount: number | null
          capped: boolean
          corrected_end_at: string | null
          counted_from: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_reason: string | null
          employee_id: string
          ended_at: string | null
          id: string
          is_reversed: boolean
          minutes_worked: number | null
          no_clock_out: boolean
          organization_id: string
          overtime_start_at: string
          paid_minutes: number | null
          pay_period: string | null
          rate_per_hour: number | null
          reversed_at: string | null
          reversed_by: string | null
          reversed_reason: string | null
          status: string
          updated_at: string
          work_date: string
          work_location_id: string
        }
        Insert: {
          amount?: number | null
          capped?: boolean
          corrected_end_at?: string | null
          counted_from: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          employee_id: string
          ended_at?: string | null
          id?: string
          is_reversed?: boolean
          minutes_worked?: number | null
          no_clock_out?: boolean
          organization_id: string
          overtime_start_at: string
          paid_minutes?: number | null
          pay_period?: string | null
          rate_per_hour?: number | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          status?: string
          updated_at?: string
          work_date: string
          work_location_id: string
        }
        Update: {
          amount?: number | null
          capped?: boolean
          corrected_end_at?: string | null
          counted_from?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          employee_id?: string
          ended_at?: string | null
          id?: string
          is_reversed?: boolean
          minutes_worked?: number | null
          no_clock_out?: boolean
          organization_id?: string
          overtime_start_at?: string
          paid_minutes?: number | null
          pay_period?: string | null
          rate_per_hour?: number | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          status?: string
          updated_at?: string
          work_date?: string
          work_location_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "overtime_records_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "overtime_records_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "overtime_records_work_location_id_fkey"
            columns: ["work_location_id"]
            isOneToOne: false
            referencedRelation: "work_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "overtime_records_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "overtime_records_reversed_by_fkey"
            columns: ["reversed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      night_shifts: {
        Row: {
          amount: number | null
          applied_by: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_reason: string | null
          employee_id: string
          id: string
          is_reversed: boolean
          note: string | null
          organization_id: string
          pay_period: string | null
          reversed_at: string | null
          reversed_by: string | null
          reversed_reason: string | null
          shift_date: string
          status: string
          updated_at: string
        }
        Insert: {
          amount?: number | null
          applied_by: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          employee_id: string
          id?: string
          is_reversed?: boolean
          note?: string | null
          organization_id: string
          pay_period?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          shift_date: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number | null
          applied_by?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          employee_id?: string
          id?: string
          is_reversed?: boolean
          note?: string | null
          organization_id?: string
          pay_period?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          shift_date?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      public_holidays: {
        Row: {
          created_at: string
          holiday_date: string
          id: string
          name: string
          organization_id: string
        }
        Insert: {
          created_at?: string
          holiday_date: string
          id?: string
          name: string
          organization_id: string
        }
        Update: {
          created_at?: string
          holiday_date?: string
          id?: string
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "public_holidays_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      training_attendance: {
        Row: {
          attended: boolean
          certificate_file_path: string | null
          created_at: string
          id: string
          marked_at: string | null
          marked_by: string | null
          organization_id: string
          profile_id: string
          training_id: string
          updated_at: string
        }
        Insert: {
          attended?: boolean
          certificate_file_path?: string | null
          created_at?: string
          id?: string
          marked_at?: string | null
          marked_by?: string | null
          organization_id: string
          profile_id: string
          training_id: string
          updated_at?: string
        }
        Update: {
          attended?: boolean
          certificate_file_path?: string | null
          created_at?: string
          id?: string
          marked_at?: string | null
          marked_by?: string | null
          organization_id?: string
          profile_id?: string
          training_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_attendance_marked_by_fkey"
            columns: ["marked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_attendance_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_attendance_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_attendance_training_id_fkey"
            columns: ["training_id"]
            isOneToOne: false
            referencedRelation: "trainings"
            referencedColumns: ["id"]
          },
        ]
      }
      trainings: {
        Row: {
          cost: number | null
          created_at: string
          created_by: string
          description: string | null
          id: string
          organization_id: string
          scheduled_date: string
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          cost?: number | null
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          organization_id: string
          scheduled_date: string
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          cost?: number | null
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          organization_id?: string
          scheduled_date?: string
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trainings_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trainings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      // Phase 14 — Disciplinary & Employee Relations (0016_disciplinary.sql)
      // Manually added; will be replaced by `npm run db:types` after migration applied.
      disciplinary_cases: {
        Row: {
          id: string
          organization_id: string
          profile_id: string
          raised_by: string
          case_type: string
          status: string
          description: string
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          profile_id: string
          raised_by: string
          case_type: string
          status?: string
          description: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          profile_id?: string
          raised_by?: string
          case_type?: string
          status?: string
          description?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "disciplinary_cases_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "disciplinary_cases_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "disciplinary_cases_raised_by_fkey"
            columns: ["raised_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "disciplinary_cases_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      disciplinary_case_documents: {
        Row: {
          id: string
          case_id: string
          organization_id: string
          file_path: string
          uploaded_by: string
          uploaded_at: string
        }
        Insert: {
          id?: string
          case_id: string
          organization_id: string
          file_path: string
          uploaded_by: string
          uploaded_at?: string
        }
        Update: {
          id?: string
          case_id?: string
          organization_id?: string
          file_path?: string
          uploaded_by?: string
          uploaded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "disciplinary_case_documents_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "disciplinary_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "disciplinary_case_documents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "disciplinary_case_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      work_locations: {
        Row: {
          created_at: string
          grace_period_minutes: number
          id: string
          latitude: number
          longitude: number
          name: string
          organization_id: string
          overtime_start_time: string | null
          radius_meters: number
          start_time: string
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          grace_period_minutes?: number
          id?: string
          latitude: number
          longitude: number
          name: string
          organization_id: string
          overtime_start_time?: string | null
          radius_meters?: number
          start_time?: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          grace_period_minutes?: number
          id?: string
          latitude?: number
          longitude?: number
          name?: string
          organization_id?: string
          overtime_start_time?: string | null
          radius_meters?: number
          start_time?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_locations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      can_access_conversation: {
        Args: { p_conversation_id: string }
        Returns: boolean
      }
      check_expiring_documents: { Args: never; Returns: Json }
      conversation_people: {
        Args: { p_conversation_ids: string[]; p_include_senders?: boolean }
        Returns: { conversation_id: string; profile_id: string; full_name: string }[]
      }
      can_read_message_attachment: { Args: { p_path: string }; Returns: boolean }
      award_bonuses: { Args: { p_awards: Json; p_category: string; p_reason: string }; Returns: Json }
      reverse_bonus: { Args: { p_bonus_id: string; p_reason: string }; Returns: undefined }
      close_pay_period: { Args: { p_period: string }; Returns: Json }
      leave_balances: {
        Args: { p_year: number; p_employee?: string; p_exclude_request?: string }
        Returns: {
          employee_id: string
          organization_id: string
          department_id: string | null
          leave_type_id: string
          leave_type_name: string
          type_active: boolean
          is_unlimited: boolean
          year: number
          entitlement: number
          override_days: number | null
          allowance: number
          adjustments: number
          approved: number
          pending: number
          remaining: number | null
          leave_type_key: string | null
          closure_days: number
        }[]
      }
      approve_overtime: {
        Args: { p_record: string; p_end_at?: string | null; p_reason?: string | null }
        Returns: Json
      }
      reject_overtime: { Args: { p_record: string; p_reason: string }; Returns: undefined }
      reverse_overtime: { Args: { p_record: string; p_reason: string }; Returns: undefined }
      run_overtime_check: { Args: { p_now?: string; p_org?: string | null }; Returns: Json }
      update_overtime_settings: { Args: { p_rate: number; p_max_hours: number }; Returns: undefined }
      set_location_overtime_start: { Args: { p_location: string; p_time: string | null }; Returns: undefined }
      apply_night_shift: {
        Args: { p_shift_date: string; p_employee?: string | null; p_note?: string | null }
        Returns: string
      }
      approve_night_shift: { Args: { p_shift: string }; Returns: Json }
      reject_night_shift: { Args: { p_shift: string; p_reason: string }; Returns: undefined }
      cancel_night_shift: { Args: { p_shift: string }; Returns: undefined }
      reverse_night_shift: { Args: { p_shift: string; p_reason: string }; Returns: Json }
      update_night_shift_settings: { Args: { p_amount: number; p_window_start: string }; Returns: undefined }
      closure_charge_dates: {
        Args: { p_from: string; p_to: string; p_employee?: string }
        Returns: { employee_id: string; closure_id: string; charge_date: string }[]
      }
      create_company_closure: {
        Args: { p_name: string; p_start: string; p_end: string; p_exempt?: string[]; p_reason?: string | null }
        Returns: Json
      }
      update_company_closure: {
        Args: { p_closure: string; p_name: string; p_start: string; p_end: string; p_exempt?: string[]; p_reason?: string | null }
        Returns: Json
      }
      delete_company_closure: { Args: { p_closure: string; p_reason?: string | null }; Returns: Json }
      set_leave_allowance: {
        Args: { p_employee: string; p_leave_type: string; p_year: number; p_days: number; p_note: string }
        Returns: string
      }
      clear_leave_allowance: {
        Args: { p_employee: string; p_leave_type: string; p_year: number }
        Returns: undefined
      }
      add_leave_adjustment: {
        Args: { p_employee: string; p_leave_type: string; p_year: number; p_days: number; p_reason: string }
        Returns: string
      }
      start_payslip_batch: { Args: { p_period: string; p_mode: string; p_force?: boolean }; Returns: string }
      touch_payslip_batch: { Args: { p_run: string; p_generated: number; p_skipped: number; p_failed: number }; Returns: undefined }
      finish_payslip_batch: { Args: { p_run: string; p_status: string }; Returns: Json }
      notify_payslips_ready: { Args: { p_run: string; p_period: string; p_employee_ids: string[] }; Returns: number }
      reopen_pay_period: { Args: { p_period: string; p_reason: string }; Returns: Json }
      update_organization_branding: { Args: { p_brand_color: string | null; p_address_line: string | null }; Returns: undefined }
      set_organization_logo: { Args: { p_logo_path: string | null }; Returns: undefined }
      nairobi_today: { Args: Record<PropertyKey, never>; Returns: string }
      pay_period_of: { Args: { p_date: string }; Returns: string }
      send_bulk_message: {
        Args: {
          p_recipient_ids: string[]
          p_body: string | null
          p_image_path?: string | null
          p_as_group?: boolean
          p_group_title?: string | null
          p_selection_summary?: string | null
        }
        Returns: Json
      }
      employee_department_on: {
        Args: { p_employee_id: string; p_date: string }
        Returns: string | null
      }
      resolve_department_by_name: {
        Args: { p_org: string; p_name: string }
        Returns: string | null
      }
      update_employee_record: {
        Args: {
          p_employee_id: string
          p_full_name: string
          p_phone: string | null
          p_job_title: string | null
          p_role: string
          p_work_location_id: string | null
          p_base_salary: number | null
          p_status: string
          p_department_id: string | null
          p_position_id: string | null
          p_reporting_manager_id: string | null
          p_employment_type: string
          p_contract_start_date: string | null
          p_contract_end_date: string | null
          p_change_note?: string | null
          p_effective_date?: string | null
        }
        Returns: undefined
      }
      list_message_contacts: {
        Args: never
        Returns: {
          id: string
          full_name: string
          job_title: string | null
          department: string | null
          role: string
        }[]
      }
      message_preview_text: {
        Args: { p_body: string; p_image_url: string }
        Returns: string
      }
      start_direct_conversation: {
        Args: { p_other_profile_id: string }
        Returns: string
      }
      update_organization_theme: {
        Args: { p_accent: string | null; p_primary: string | null; p_secondary: string | null }
        Returns: undefined
      }
      create_channel: {
        Args: { p_department_id: string | null; p_scope: string; p_title: string }
        Returns: string
      }
      delete_message_for_everyone: {
        Args: { p_message_id: string }
        Returns: Json
      }
      current_org_id: { Args: never; Returns: string }
      haversine_meters: {
        Args: { lat1: number; lat2: number; lon1: number; lon2: number }
        Returns: number
      }
      is_direct_manager: { Args: { target_employee_id: string }; Returns: boolean }
      is_org_staff: { Args: never; Returns: boolean }
      is_super_admin: { Args: never; Returns: boolean }
      record_clock_event: {
        Args: {
          p_accuracy_meters: number
          p_client_captured_at: string
          p_event_type: string
          p_latitude: number
          p_longitude: number
        }
        Returns: Json
      }
      record_clock_event_v2: {
        Args: {
          p_accuracy_meters: number
          p_attempt_id?: string
          p_device_captured_at: string
          p_event_type: string
          p_latitude: number
          p_longitude: number
          p_queued?: boolean
        }
        Returns: Json
      }
      run_day_close: { Args: { p_work_date?: string }; Returns: Json }
      server_time: { Args: never; Returns: string }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
