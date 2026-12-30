/** Role pengguna sesuai constraint `users.role` di backend. */
export type UserRole = "student" | "proctor" | "admin";

/** Jurusan SMK yang dipakai untuk filter ujian produktif. */
export type StudentMajor = "APT" | "TKJ" | "RPL";

/** Kategori mapel ujian. */
export type ExamCategory = "normatif" | "produktif";

/** Jenis soal sesuai constraint `questions.question_type`. */
export type QuestionType = "multiple_choice" | "essay";

/**
 * Status sesi pada daftar ujian aktif.
 * Backend mengembalikan `"not_started"` jika siswa belum punya sesi.
 */
export type ExamSessionStatus = "not_started" | "ongoing" | "finished";

/**
 * User pada response `POST /auth/login`.
 * `password_hash` dan `active_token` tidak dikirim ke klien.
 */
export interface User {
  id: string;
  nisn: string | null;
  username: string;
  full_name: string;
  class_name: string | null;
  major: string | null;
  role: UserRole;
  is_logged_in: boolean;
  created_at: string;
}

/** Response sukses `POST /auth/login`. */
export interface LoginResponse {
  token: string;
  user: User;
}

/** Response error standar dari backend. */
export interface ApiErrorResponse {
  status: "error";
  message: string;
}

/** Baris `GET /api/proctor/exams/summary`. */
export interface ExamSummary {
  id: string;
  exam_code: string | null;
  title: string;
  target_major: string | null;
  supervisor_code: string | null;
  duration_minutes: number;
  is_active: boolean;
  start_time: string;
  end_time: string;
  question_count: number;
  student_count: number;
  in_progress_count: number;
  finished_count: number;
  not_started_count: number;
  shuffle_questions: boolean;
  shuffle_options: boolean;
}

/** Soal pada `GET /api/proctor/exams/:exam_id/detail`. */
export interface ExamDetailQuestion {
  id: string;
  question_number: number;
  question_type: QuestionType;
  content_html: string;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  option_e: string | null;
  correct_answer: string | null;
}

/** `GET /api/proctor/exams/:exam_id/detail`. */
export interface ExamDetail {
  id: string;
  exam_code: string | null;
  title: string;
  target_major: string | null;
  duration_minutes: number;
  is_active: boolean;
  start_time: string;
  end_time: string;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  questions: ExamDetailQuestion[];
}

/** `PUT /api/proctor/exams/:exam_id`. */
export interface UpdateExamResponse {
  shuffle_questions: boolean;
  shuffle_options: boolean;
  id: string;
  title: string;
  target_major: string | null;
  duration_minutes: number;
  start_time: string;
  end_time: string;
}

/** `PUT /api/proctor/exams/:exam_id/questions/:question_id`. */
export interface UpdateQuestionResponse {
  id: string;
  question_number: number;
  question_type: QuestionType;
}

/** Response `DELETE /api/proctor/exams/:exam_id`. */
export interface DeleteExamResponse {
  deleted_exam_id: string;
  deleted_questions: number;
  deleted_sessions: number;
  deleted_students: number;
}

/** Ringkasan `POST /api/proctor/import/excel-data`. */
export interface ExcelImportSummary {
  exams_saved: number;
  students_saved: number;
  answer_keys_saved: number;
}

/** Ringkasan `POST /api/proctor/import/word-questions`. */
export interface WordImportSummary {
  exam_code: string;
  updated_count: number;
  inserted_count: number;
}

/** Baris akun admin/proktor dari `GET /api/proctor/staff`. */
export interface StaffUser {
  id: string;
  username: string;
  full_name: string;
  role: "admin" | "proctor";
  is_logged_in: boolean;
  created_at: string;
}

/** Pengaturan identitas aplikasi dari `GET /api/settings`. */
export interface AppSettings {
  app_title: string;
  app_subtitle: string;
  app_logo_url: string;
  /** `true` jika logo ada di database tetapi file-nya tidak ada di server ini. */
  app_logo_missing?: boolean;
  app_favicon_url: string;
  app_timezone: string;
}

/**
 * Item daftar ujian dari `GET /exams/active`.
 * `exam_token` tidak dikembalikan ke siswa.
 */
export interface Exam {
  id: string;
  title: string;
  subject: string;
  description: string | null;
  duration_minutes: number;
  start_time: string;
  end_time: string;
  is_random_questions: boolean;
  is_random_options: boolean;
  is_active: boolean;
  created_at: string;
  session_status: ExamSessionStatus;
}

/**
 * Soal pada `GET /exams/sessions/{session_id}/questions`.
 * `correct_answer` tidak dikirim ke klien.
 */
export interface Question {
  id: string;
  question_number: number;
  question_type: QuestionType;
  content_html: string;
  image_url: string | null;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  option_e: string | null;
  /** Opsi dalam urutan tampil; `key` adalah huruf asli yang disimpan sebagai jawaban. */
  options: { key: string; text: string }[];
  selected_option: string | null;
  essay_answer: string | null;
  is_doubtful: boolean;
}

/**
 * Sesi ujian dari `POST /exams/start`.
 * `server_time` dipakai untuk menyelaraskan timer di klien.
 */
export interface ExamSession {
  session_id: string;
  start_time: string;
  end_time: string;
  server_time: string;
}

/** Response `GET /exams/sessions/{session_id}/questions`. */
export interface SessionQuestionsResponse {
  session_id: string;
  end_time: string;
  server_time: string;
  is_locked: boolean;
  violation_count: number;
  max_violations: number;
  questions: Question[];
}

/** Response `POST /student/exam/{session_id}/violation` dan `GET .../status`. */
export interface ViolationState {
  violation_count: number;
  max_violations: number;
  is_locked: boolean;
  session_status: string;
}

/** Body `POST /exams/sessions/{session_id}/answer`. */
export interface SaveAnswerRequest {
  question_id: string;
  selected_option: string | null;
  essay_answer: string | null;
  is_doubtful: boolean;
}

/** Response sukses simpan jawaban. */
export interface SaveAnswerResponse {
  status: "saved";
  updated_at: string;
}

/** Response sukses `POST /exams/sessions/{session_id}/finish`. */
export interface FinishExamResponse {
  status: "finished";
  message: string;
}

/** Status sesi pada monitoring proktor. */
export type ProctorSessionStatus = "belum_mulai" | "ongoing" | "finished";

/** Item daftar ujian dari `GET /proctor/exams`. */
export interface ProctorExam {
  id: string;
  title: string;
  subject: string;
  description: string | null;
  duration_minutes: number;
  start_time: string;
  end_time: string;
  exam_token: string;
  is_random_questions: boolean;
  is_random_options: boolean;
  is_active: boolean;
  category: ExamCategory;
  target_major: string | null;
  supervisor_code: string | null;
  created_at: string;
  question_count: number;
  ongoing_count: number;
  finished_count: number;
}

/** Response `GET /proctor/token` dan `POST /proctor/token/regenerate`. */
export interface ProctorTokenResponse {
  token: string;
  token_updated_at: string;
  next_rotation_at: string;
  rotation_minutes: number;
}

/** Response `PATCH /proctor/exams/:exam_id/toggle`. */
export interface ProctorToggleResponse {
  exam_id: string;
  is_active: boolean;
}

/** Baris monitoring dari `GET /proctor/monitoring`. */
export interface MonitoringRow {
  user_id: string;
  session_id: string | null;
  nisn: string | null;
  username: string;
  full_name: string;
  class_name: string | null;
  major: string | null;
  plain_password: string | null;
  is_logged_in: boolean;
  session_status: ProctorSessionStatus;
  answered_count: number;
  start_time: string | null;
  score: string | number | null;
  violation_count: number;
  max_violations: number;
  last_violation_reason: string | null;
  is_locked: boolean;
  /** Kumulatif; tidak di-reset saat kunci dibuka. */
  total_violations: number;
  unlock_count: number;
}

/** Response pesan umum dari endpoint proktor. */
export interface ProctorMessageResponse {
  status: string;
  message: string;
}

/** `POST /proctor/exams/:exam_id/sessions/:session_id/force-finish`. */
export interface ForceFinishSessionResponse {
  session_id: string;
  status: string;
  score: string | number;
}

/** `POST /proctor/exams/:exam_id/force-finish-all`. */
export interface ForceFinishAllResponse {
  exam_id: string;
  forced_count: number;
}

/** Body `POST /proctor/exams`. */
export interface CreateExamRequest {
  title: string;
  subject: string;
  description: string | null;
  duration_minutes: number;
  start_time: string;
  end_time: string;
  category: ExamCategory;
  target_major: string | null;
}

/** Response `POST /proctor/exams`. */
export interface CreatedExamResponse {
  id: string;
  title: string;
  subject: string;
  description: string | null;
  duration_minutes: number;
  start_time: string;
  end_time: string;
  exam_token: string;
  is_random_questions: boolean;
  is_random_options: boolean;
  is_active: boolean;
  category: ExamCategory;
  target_major: string | null;
  supervisor_code: string | null;
  created_at: string;
}

/** Data ujian pada login dan dashboard pengawas. */
export interface SupervisorExam {
  id: string;
  title: string;
  subject: string;
  target_major: string | null;
  supervisor_code: string | null;
}

/** Response `POST /supervisor/login`. */
export interface SupervisorLoginResponse {
  token: string;
  exam: SupervisorExam;
}

/** Baris siswa pada dashboard pengawas. */
export interface SupervisorStudentRow {
  user_id: string;
  nisn: string | null;
  full_name: string;
  class_name: string | null;
  is_logged_in: boolean;
  session_status: ProctorSessionStatus;
  answered_count: number;
  start_time: string | null;
  session_id: string | null;
  violation_count: number;
  max_violations: number;
  last_violation_reason: string | null;
  is_locked: boolean;
  /** Kumulatif; tidak di-reset saat kunci dibuka. */
  total_violations: number;
  unlock_count: number;
}

/** Response `GET /supervisor/dashboard`. */
export interface SupervisorDashboardResponse {
  exam: SupervisorExam;
  global_exam_token: string;
  question_count: number;
  students: SupervisorStudentRow[];
}

/** Response `GET /proctor/system/version`. */
export interface SystemVersionResponse {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  last_commit_message: string;
  latest_commit_message: string;
}

/** Response `POST /proctor/system/update`. */
export interface SystemUpdateStartResponse {
  started: boolean;
  message: string;
}

/** Response `GET /proctor/system/update-status`. */
export interface SystemUpdateStatusResponse {
  status: "IDLE" | "RUNNING" | "DONE" | "FAILED" | string;
  log: string;
}

/** Response `GET /proctor/time-status`. */
export interface ProctorTimeStatus {
  app_timezone: string;
  os_time: string;
  os_timezone: string;
  db_time: string;
  db_time_iso: string;
  db_timezone: string;
  clock_skew_seconds: number;
  is_synced: boolean;
  checked_at: string;
}

/** Response `POST /proctor/sync-timezone`. */
export interface ProctorTimeSyncResponse extends ProctorTimeStatus {
  db_updated: boolean;
  os_updated: boolean;
  os_message: string | null;
  manual_command: string | null;
}
