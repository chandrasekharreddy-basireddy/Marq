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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      assessment_groups: {
        Row: {
          best_of_n: number | null
          created_at: string
          id: string
          name: string
          offering_id: string
          position: number
          weight_pct: number
        }
        ComputedFields: never
        Insert: {
          best_of_n?: number | null
          created_at?: string
          id?: string
          name: string
          offering_id: string
          position?: number
          weight_pct: number
        }
        Update: {
          best_of_n?: number | null
          created_at?: string
          id?: string
          name?: string
          offering_id?: string
          position?: number
          weight_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "assessment_groups_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
        ]
      }
      assessments: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          component_type: string
          created_at: string
          group_id: string | null
          id: string
          max_marks: number
          moderation_note: string | null
          offering_id: string
          published_at: string | null
          published_by: string | null
          recheck_closes_at: string | null
          show_class_stats: boolean
          status: string
          submission_deadline: string | null
          submitted_at: string | null
          submitted_by: string | null
          title: string
          updated_at: string
          weightage_pct: number
          workflow_state: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          component_type: string
          created_at?: string
          group_id?: string | null
          id?: string
          max_marks: number
          moderation_note?: string | null
          offering_id: string
          published_at?: string | null
          published_by?: string | null
          recheck_closes_at?: string | null
          show_class_stats?: boolean
          status?: string
          submission_deadline?: string | null
          submitted_at?: string | null
          submitted_by?: string | null
          title: string
          updated_at?: string
          weightage_pct?: number
          workflow_state?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          component_type?: string
          created_at?: string
          group_id?: string | null
          id?: string
          max_marks?: number
          moderation_note?: string | null
          offering_id?: string
          published_at?: string | null
          published_by?: string | null
          recheck_closes_at?: string | null
          show_class_stats?: boolean
          status?: string
          submission_deadline?: string | null
          submitted_at?: string | null
          submitted_by?: string | null
          title?: string
          updated_at?: string
          weightage_pct?: number
          workflow_state?: string
        }
        Relationships: [
          {
            foreignKeyName: "assessments_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assessments_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "assessment_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assessments_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assessments_published_by_fkey"
            columns: ["published_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assessments_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_snapshots: {
        Row: {
          attendance_pct: number | null
          classes_attended: number | null
          classes_held: number | null
          columns_json: NonNullable<Json>
          id: string
          offering_id: string
          source_filename: string
          student_id: string
          threshold_pct: number
          updated_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          attendance_pct?: number | null
          classes_attended?: number | null
          classes_held?: number | null
          columns_json?: NonNullable<Json>
          id?: string
          offering_id: string
          source_filename: string
          student_id: string
          threshold_pct?: number
          updated_at?: string
          uploaded_by?: string | null
        }
        Update: {
          attendance_pct?: number | null
          classes_attended?: number | null
          classes_held?: number | null
          columns_json?: NonNullable<Json>
          id?: string
          offering_id?: string
          source_filename?: string
          student_id?: string
          threshold_pct?: number
          updated_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_snapshots_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_snapshots_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_snapshots_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_otps: {
        Row: {
          attempts: number
          created_at: string
          email: string
          expires_at: string
          id: string
          ip_address: string | null
          max_attempts: number
          otp_hash: string
          purpose: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          email: string
          expires_at: string
          id?: string
          ip_address?: string | null
          max_attempts?: number
          otp_hash: string
          purpose: string
          used_at?: string | null
        }
        Update: {
          attempts?: number
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          ip_address?: string | null
          max_attempts?: number
          otp_hash?: string
          purpose?: string
          used_at?: string | null
        }
        Relationships: []
      }
      auth_rate_limits: {
        Row: {
          bucket_key: string
          hit_count: number
          updated_at: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          bucket_key: string
          hit_count?: number
          updated_at?: string
          window_start?: string
        }
        Update: {
          bucket_key?: string
          hit_count?: number
          updated_at?: string
          window_start?: string
        }
        Relationships: []
      }
      course_offerings: {
        Row: {
          course_id: string
          created_at: string
          faculty_user_id: string | null
          id: string
          is_cross_school: boolean
          section_id: string | null
          section_kind: string
          section_label: string
          semester: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          created_at?: string
          faculty_user_id?: string | null
          id?: string
          is_cross_school?: boolean
          section_id?: string | null
          section_kind: string
          section_label: string
          semester: string
        }
        Update: {
          course_id?: string
          created_at?: string
          faculty_user_id?: string | null
          id?: string
          is_cross_school?: boolean
          section_id?: string | null
          section_kind?: string
          section_label?: string
          semester?: string
        }
        Relationships: [
          {
            foreignKeyName: "course_offerings_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_offerings_faculty_user_id_fkey"
            columns: ["faculty_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_offerings_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "sections"
            referencedColumns: ["id"]
          },
        ]
      }
      course_results: {
        Row: {
          credits: number
          grade: string | null
          grade_points: number | null
          id: string
          is_complete: boolean
          locked_at: string
          locked_by: string | null
          offering_id: string
          pct: number | null
          semester: string
          student_id: string
        }
        ComputedFields: never
        Insert: {
          credits?: number
          grade?: string | null
          grade_points?: number | null
          id?: string
          is_complete?: boolean
          locked_at?: string
          locked_by?: string | null
          offering_id: string
          pct?: number | null
          semester: string
          student_id: string
        }
        Update: {
          credits?: number
          grade?: string | null
          grade_points?: number | null
          id?: string
          is_complete?: boolean
          locked_at?: string
          locked_by?: string | null
          offering_id?: string
          pct?: number | null
          semester?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "course_results_locked_by_fkey"
            columns: ["locked_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_results_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_results_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
        ]
      }
      courses: {
        Row: {
          code: string
          course_type: string
          created_at: string
          credits: number
          id: string
          school_code: string
          title: string
        }
        ComputedFields: never
        Insert: {
          code: string
          course_type?: string
          created_at?: string
          credits?: number
          id?: string
          school_code: string
          title: string
        }
        Update: {
          code?: string
          course_type?: string
          created_at?: string
          credits?: number
          id?: string
          school_code?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "courses_school_code_fkey"
            columns: ["school_code"]
            isOneToOne: false
            referencedRelation: "schools"
            referencedColumns: ["code"]
          },
        ]
      }
      departments: {
        Row: {
          code: string
          created_at: string
          head_user_id: string | null
          id: string
          name: string
          school_code: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          head_user_id?: string | null
          id?: string
          name: string
          school_code: string
        }
        Update: {
          code?: string
          created_at?: string
          head_user_id?: string | null
          id?: string
          name?: string
          school_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_head_user_id_fkey"
            columns: ["head_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "departments_school_code_fkey"
            columns: ["school_code"]
            isOneToOne: false
            referencedRelation: "schools"
            referencedColumns: ["code"]
          },
        ]
      }
      email_outbox: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          provider_message_id: string | null
          recipient_email: string
          sent_at: string | null
          status: string
          subject: string
          template_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          provider_message_id?: string | null
          recipient_email: string
          sent_at?: string | null
          status?: string
          subject: string
          template_type: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          provider_message_id?: string | null
          recipient_email?: string
          sent_at?: string | null
          status?: string
          subject?: string
          template_type?: string
        }
        Relationships: []
      }
      email_queue: {
        Row: {
          attempts: number
          claimed_at: string | null
          created_at: string
          html: string
          id: string
          last_error: string | null
          sent_at: string | null
          status: string
          subject: string
          template_type: string
          text: string
          to_email: string
          to_name: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          html: string
          id?: string
          last_error?: string | null
          sent_at?: string | null
          status?: string
          subject: string
          template_type: string
          text: string
          to_email: string
          to_name?: string | null
        }
        Update: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          html?: string
          id?: string
          last_error?: string | null
          sent_at?: string | null
          status?: string
          subject?: string
          template_type?: string
          text?: string
          to_email?: string
          to_name?: string | null
        }
        Relationships: []
      }
      enrollments: {
        Row: {
          enrolled_at: string
          id: string
          offering_id: string
          student_id: string
        }
        ComputedFields: never
        Insert: {
          enrolled_at?: string
          id?: string
          offering_id: string
          student_id: string
        }
        Update: {
          enrolled_at?: string
          id?: string
          offering_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "enrollments_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "enrollments_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
        ]
      }
      grade_curves: {
        Row: {
          cutoffs_json: NonNullable<Json>
          offering_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          cutoffs_json: NonNullable<Json>
          offering_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          cutoffs_json?: NonNullable<Json>
          offering_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "grade_curves_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: true
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grade_curves_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      marks: {
        Row: {
          assessment_id: string
          attendance_status: string
          id: string
          is_makeup: boolean
          remarks: string | null
          score: number | null
          student_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          attendance_status?: string
          id?: string
          is_makeup?: boolean
          remarks?: string | null
          score?: number | null
          student_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          assessment_id?: string
          attendance_status?: string
          id?: string
          is_makeup?: boolean
          remarks?: string | null
          score?: number | null
          student_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marks_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marks_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marks_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      marks_history: {
        Row: {
          assessment_id: string
          changed_at: string
          changed_by: string | null
          id: string
          mark_id: string
          new_score: number | null
          new_status: string | null
          old_score: number | null
          old_status: string | null
          student_id: string
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          changed_at?: string
          changed_by?: string | null
          id?: string
          mark_id: string
          new_score?: number | null
          new_status?: string | null
          old_score?: number | null
          old_status?: string | null
          student_id: string
        }
        Update: {
          assessment_id?: string
          changed_at?: string
          changed_by?: string | null
          id?: string
          mark_id?: string
          new_score?: number | null
          new_status?: string | null
          old_score?: number | null
          old_status?: string | null
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marks_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string
          created_at: string
          id: string
          kind: string
          link: string | null
          read_at: string | null
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: string
          kind: string
          link?: string | null
          read_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          kind?: string
          link?: string | null
          read_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      offering_faculty: {
        Row: {
          added_by: string | null
          created_at: string
          id: string
          offering_id: string
          role_in_offering: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          created_at?: string
          id?: string
          offering_id: string
          role_in_offering?: string
          user_id: string
        }
        Update: {
          added_by?: string | null
          created_at?: string
          id?: string
          offering_id?: string
          role_in_offering?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "offering_faculty_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offering_faculty_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offering_faculty_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      offering_tas: {
        Row: {
          assigned_by: string | null
          created_at: string
          id: string
          offering_id: string
          ta_user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          offering_id: string
          ta_user_id: string
        }
        Update: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          offering_id?: string
          ta_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "offering_tas_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offering_tas_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offering_tas_ta_user_id_fkey"
            columns: ["ta_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth_key: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth_key: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth_key?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      recheck_events: {
        Row: {
          actor_user_id: string | null
          created_at: string
          event: string
          id: string
          note: string | null
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          created_at?: string
          event: string
          id?: string
          note?: string | null
          ticket_id: string
        }
        Update: {
          actor_user_id?: string | null
          created_at?: string
          event?: string
          id?: string
          note?: string | null
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recheck_events_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recheck_events_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "recheck_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      recheck_tickets: {
        Row: {
          created_at: string
          faculty_response: string | null
          id: string
          mark_id: string
          previous_score: number | null
          reason: string
          resolved_by: string | null
          status: string
          student_id: string
          updated_at: string
          updated_score: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          faculty_response?: string | null
          id?: string
          mark_id: string
          previous_score?: number | null
          reason: string
          resolved_by?: string | null
          status?: string
          student_id: string
          updated_at?: string
          updated_score?: number | null
        }
        Update: {
          created_at?: string
          faculty_response?: string | null
          id?: string
          mark_id?: string
          previous_score?: number | null
          reason?: string
          resolved_by?: string | null
          status?: string
          student_id?: string
          updated_at?: string
          updated_score?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "recheck_tickets_mark_id_fkey"
            columns: ["mark_id"]
            isOneToOne: false
            referencedRelation: "marks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recheck_tickets_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recheck_tickets_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
        ]
      }
      schools: {
        Row: {
          code: string
          created_at: string
          email_subdomain: string
          name: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          email_subdomain: string
          name: string
        }
        Update: {
          code?: string
          created_at?: string
          email_subdomain?: string
          name?: string
        }
        Relationships: []
      }
      sections: {
        Row: {
          created_at: string
          department_id: string
          id: string
          label: string
          name: string
          strength: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id: string
          id?: string
          label: string
          name: string
          strength?: number | null
        }
        Update: {
          created_at?: string
          department_id?: string
          id?: string
          label?: string
          name?: string
          strength?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "sections_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      security_audit_logs: {
        Row: {
          actor_user_id: string | null
          created_at: string
          event_type: string
          id: string
          ip_address: string | null
          metadata: NonNullable<Json>
          target_ref: string | null
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          ip_address?: string | null
          metadata?: NonNullable<Json>
          target_ref?: string | null
        }
        Update: {
          actor_user_id?: string | null
          created_at?: string
          event_type?: string
          id?: string
          ip_address?: string | null
          metadata?: NonNullable<Json>
          target_ref?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "security_audit_logs_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      semester_results: {
        Row: {
          computed_at: string
          credits_earned: number
          id: string
          is_complete: boolean
          locked_at: string | null
          semester: string
          sgpa: number | null
          student_id: string
        }
        ComputedFields: never
        Insert: {
          computed_at?: string
          credits_earned?: number
          id?: string
          is_complete?: boolean
          locked_at?: string | null
          semester: string
          sgpa?: number | null
          student_id: string
        }
        Update: {
          computed_at?: string
          credits_earned?: number
          id?: string
          is_complete?: boolean
          locked_at?: string | null
          semester?: string
          sgpa?: number | null
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "semester_results_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
        ]
      }
      semesters: {
        Row: {
          created_at: string
          is_locked: boolean
          locked_at: string | null
          locked_by: string | null
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          is_locked?: boolean
          locked_at?: string | null
          locked_by?: string | null
          name: string
        }
        Update: {
          created_at?: string
          is_locked?: boolean
          locked_at?: string | null
          locked_by?: string | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "semesters_locked_by_fkey"
            columns: ["locked_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_allowlist: {
        Row: {
          added_by: string | null
          assigned_role: string
          created_at: string
          department: string | null
          email: string
          school_code: string | null
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          assigned_role: string
          created_at?: string
          department?: string | null
          email: string
          school_code?: string | null
        }
        Update: {
          added_by?: string | null
          assigned_role?: string
          created_at?: string
          department?: string | null
          email?: string
          school_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_allowlist_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_allowlist_school_code_fkey"
            columns: ["school_code"]
            isOneToOne: false
            referencedRelation: "schools"
            referencedColumns: ["code"]
          },
        ]
      }
      students: {
        Row: {
          application_no: string | null
          batch_year: number
          claimed_pending_email: string | null
          created_at: string
          email: string | null
          eta_group: string | null
          full_name: string
          id: string
          lab_section: string | null
          prn: string | null
          provisional_no: string | null
          school_code: string
          theory_section: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          application_no?: string | null
          batch_year: number
          claimed_pending_email?: string | null
          created_at?: string
          email?: string | null
          eta_group?: string | null
          full_name: string
          id?: string
          lab_section?: string | null
          prn?: string | null
          provisional_no?: string | null
          school_code: string
          theory_section?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          application_no?: string | null
          batch_year?: number
          claimed_pending_email?: string | null
          created_at?: string
          email?: string | null
          eta_group?: string | null
          full_name?: string
          id?: string
          lab_section?: string | null
          prn?: string | null
          provisional_no?: string | null
          school_code?: string
          theory_section?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "students_school_code_fkey"
            columns: ["school_code"]
            isOneToOne: false
            referencedRelation: "schools"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "students_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      upload_audit_logs: {
        Row: {
          archetype_detected: string
          created_at: string
          filename: string
          id: string
          matched_rows: number
          offering_id: string
          total_rows: number
          unmatched_rows: number
          updated_cells: number
          uploaded_by: string
          warnings_json: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          archetype_detected: string
          created_at?: string
          filename: string
          id?: string
          matched_rows?: number
          offering_id: string
          total_rows?: number
          unmatched_rows?: number
          updated_cells?: number
          uploaded_by: string
          warnings_json?: NonNullable<Json>
        }
        Update: {
          archetype_detected?: string
          created_at?: string
          filename?: string
          id?: string
          matched_rows?: number
          offering_id?: string
          total_rows?: number
          unmatched_rows?: number
          updated_cells?: number
          uploaded_by?: string
          warnings_json?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "upload_audit_logs_offering_id_fkey"
            columns: ["offering_id"]
            isOneToOne: false
            referencedRelation: "course_offerings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "upload_audit_logs_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      user_sessions: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          ip_address: string | null
          last_seen_at: string
          revoked_at: string | null
          token_hash: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          ip_address?: string | null
          last_seen_at?: string
          revoked_at?: string | null
          token_hash: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          ip_address?: string | null
          last_seen_at?: string
          revoked_at?: string | null
          token_hash?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          created_at: string
          email: string
          email_verified: boolean
          failed_login_attempts: number
          full_name: string
          id: string
          is_active: boolean
          last_login_at: string | null
          locked_until: string | null
          password_hash: string
          pending_prn: string | null
          role: string
          school_code: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          email_verified?: boolean
          failed_login_attempts?: number
          full_name: string
          id?: string
          is_active?: boolean
          last_login_at?: string | null
          locked_until?: string | null
          password_hash: string
          pending_prn?: string | null
          role?: string
          school_code?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          email_verified?: boolean
          failed_login_attempts?: number
          full_name?: string
          id?: string
          is_active?: boolean
          last_login_at?: string | null
          locked_until?: string | null
          password_hash?: string
          pending_prn?: string | null
          role?: string
          school_code?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "users_school_code_fkey"
            columns: ["school_code"]
            isOneToOne: false
            referencedRelation: "schools"
            referencedColumns: ["code"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_at_risk: {
        Args: { p_limit?: number }
        Returns: {
          absents: number
          avg_pct: number
          full_name: string
          prn: string
          school_code: string
          student_id: string
        }[]
      }
      assessment_transition_allowed: {
        Args: { p_from: string; p_role: string; p_to: string }
        Returns: boolean
      }
      check_rate_limit: {
        Args: {
          p_bucket_key: string
          p_max_hits: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      commit_marksheet: {
        Args: {
          p_actor: string
          p_assessments: Json
          p_offering: string
          p_rows: Json
        }
        Returns: Json
      }
      offering_plan_total: { Args: { p_offering: string }; Returns: number }
      verify_and_consume_otp: {
        Args: { p_email: string; p_otp_hash: string; p_purpose: string }
        Returns: string
      }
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
