use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Duration, Local, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

use crate::handlers::{anticheat, session_scoring};
use crate::middleware::AuthUser;
use crate::models::AppState;

const TOKEN_CHARSET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TOKEN_LENGTH: usize = 6;

#[derive(Debug, Serialize)]
pub struct ErrorResponse {
    status: &'static str,
    message: &'static str,
}

pub type ApiError = (StatusCode, Json<ErrorResponse>);

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ProctorExamResponse {
    pub id: Uuid,
    pub title: String,
    pub subject: String,
    pub description: Option<String>,
    pub duration_minutes: i32,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub exam_token: String,
    pub is_random_questions: bool,
    pub is_random_options: bool,
    pub shuffle_questions: bool,
    pub shuffle_options: bool,
    pub is_active: bool,
    pub category: String,
    pub target_major: Option<String>,
    pub supervisor_code: Option<String>,
    pub created_at: DateTime<Utc>,
    pub question_count: i64,
    pub ongoing_count: i64,
    pub finished_count: i64,
}

#[derive(Debug, Serialize)]
pub struct GlobalTokenResponse {
    pub token: String,
    pub token_updated_at: DateTime<Utc>,
    pub next_rotation_at: DateTime<Utc>,
    pub rotation_minutes: i64,
}

const DEFAULT_TOKEN_ROTATION_MINUTES: i64 = 15;
const MIN_TOKEN_ROTATION_MINUTES: i64 = 1;
const MAX_TOKEN_ROTATION_MINUTES: i64 = 1440;

#[derive(Debug, sqlx::FromRow)]
struct GlobalTokenRow {
    value: String,
    updated_at: Option<DateTime<Utc>>,
}

fn token_response_from_row(row: GlobalTokenRow, rotation_minutes: i64) -> GlobalTokenResponse {
    let token_updated_at = row.updated_at.unwrap_or_else(Utc::now);
    GlobalTokenResponse {
        token: row.value,
        token_updated_at,
        next_rotation_at: token_updated_at + Duration::minutes(rotation_minutes),
        rotation_minutes,
    }
}

/// Durasi rotasi token (menit) dari app_settings. Jika belum ada atau tidak valid, pakai default 15.
async fn load_token_rotation_minutes(pool: &sqlx::PgPool) -> i64 {
    let raw: Option<String> = sqlx::query_scalar(
        "SELECT value FROM app_settings WHERE key = 'token_rotation_minutes'",
    )
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    raw.and_then(|value| value.trim().parse::<i64>().ok())
        .filter(|minutes| {
            (MIN_TOKEN_ROTATION_MINUTES..=MAX_TOKEN_ROTATION_MINUTES).contains(minutes)
        })
        .unwrap_or(DEFAULT_TOKEN_ROTATION_MINUTES)
}

#[derive(Debug, Serialize)]
pub struct ToggleExamResponse {
    pub exam_id: Uuid,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct MonitoringQuery {
    pub exam_id: Option<Uuid>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct MonitoringRow {
    pub user_id: Uuid,
    pub session_id: Option<Uuid>,
    pub nisn: Option<String>,
    pub username: String,
    pub full_name: String,
    pub class_name: Option<String>,
    pub major: Option<String>,
    pub plain_password: Option<String>,
    pub is_logged_in: bool,
    pub session_status: String,
    pub answered_count: i64,
    pub start_time: Option<DateTime<Utc>>,
    pub score: Option<Decimal>,
    pub violation_count: i32,
    pub max_violations: i32,
    pub last_violation_reason: Option<String>,
    pub is_locked: bool,
    pub total_violations: i32,
    pub unlock_count: i32,
}

#[derive(Debug, Serialize)]
pub struct MessageResponse {
    pub status: &'static str,
    pub message: &'static str,
}

#[derive(Debug, Deserialize)]
pub struct ResetSessionRequest {
    pub action: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ResetSessionResponse {
    pub status: &'static str,
    pub message: &'static str,
    pub session_id: Uuid,
    pub session_status: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct SessionResetRow {
    id: Uuid,
    exam_id: Uuid,
    status: String,
    end_time: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateExamRequest {
    pub title: String,
    pub subject: String,
    pub description: Option<String>,
    pub duration_minutes: i32,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub category: Option<String>,
    pub target_major: Option<String>,
    pub shuffle_questions: Option<bool>,
    pub shuffle_options: Option<bool>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CreatedExamResponse {
    pub id: Uuid,
    pub title: String,
    pub subject: String,
    pub description: Option<String>,
    pub duration_minutes: i32,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub exam_token: String,
    pub is_random_questions: bool,
    pub is_random_options: bool,
    pub shuffle_questions: bool,
    pub shuffle_options: bool,
    pub is_active: bool,
    pub category: String,
    pub target_major: Option<String>,
    pub supervisor_code: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct BulkQuestionItem {
    pub question_number: i32,
    pub question_type: String,
    pub content_html: String,
    pub image_url: Option<String>,
    pub option_a: Option<String>,
    pub option_b: Option<String>,
    pub option_c: Option<String>,
    pub option_d: Option<String>,
    pub option_e: Option<String>,
    pub correct_answer: Option<String>,
}

#[derive(Debug)]
struct NormalizedQuestion {
    question_number: i32,
    question_type: String,
    content_html: String,
    image_url: Option<String>,
    option_a: Option<String>,
    option_b: Option<String>,
    option_c: Option<String>,
    option_d: Option<String>,
    option_e: Option<String>,
    correct_answer: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BulkImportResponse {
    pub exam_id: Uuid,
    pub imported_count: i64,
}

#[derive(Debug, sqlx::FromRow)]
struct ScoreExportRow {
    session_id: Option<Uuid>,
    nisn: Option<String>,
    full_name: String,
    class_name: Option<String>,
    status: String,
    score: Option<Decimal>,
    finish_time: Option<DateTime<Utc>>,
}

pub fn api_error(status: StatusCode, message: &'static str) -> ApiError {
    (
        status,
        Json(ErrorResponse {
            status: "error",
            message,
        }),
    )
}

fn ensure_proctor(auth_user: &AuthUser) -> Result<(), ApiError> {
    if auth_user.role == "admin" || auth_user.role == "proctor" {
        Ok(())
    } else {
        Err(api_error(
            StatusCode::FORBIDDEN,
            "Hanya admin atau proktor yang dapat mengakses endpoint ini",
        ))
    }
}

fn optional_trimmed(value: Option<String>) -> Option<String> {
    value.and_then(|text| {
        let trimmed = text.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

fn csv_escape(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

fn normalize_question(item: BulkQuestionItem) -> Result<NormalizedQuestion, ApiError> {
    if item.question_number <= 0 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Nomor soal harus lebih besar dari 0",
        ));
    }

    let question_type = item.question_type.trim().to_ascii_lowercase();
    if question_type != "multiple_choice" && question_type != "essay" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Tipe soal harus multiple_choice atau essay",
        ));
    }

    let content_html = item.content_html.trim().to_string();
    if content_html.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Konten soal tidak boleh kosong",
        ));
    }

    let correct_answer = optional_trimmed(item.correct_answer).map(|answer| answer.to_ascii_uppercase());
    if let Some(answer) = &correct_answer {
        if answer.len() > 10 {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Kunci jawaban terlalu panjang",
            ));
        }
    }

    if question_type == "multiple_choice" {
        match correct_answer.as_deref() {
            Some("A" | "B" | "C" | "D" | "E") => {}
            _ => {
                return Err(api_error(
                    StatusCode::BAD_REQUEST,
                    "Kunci jawaban pilihan ganda harus A, B, C, D, atau E",
                ));
            }
        }
    }

    Ok(NormalizedQuestion {
        question_number: item.question_number,
        question_type,
        content_html,
        image_url: optional_trimmed(item.image_url),
        option_a: optional_trimmed(item.option_a),
        option_b: optional_trimmed(item.option_b),
        option_c: optional_trimmed(item.option_c),
        option_d: optional_trimmed(item.option_d),
        option_e: optional_trimmed(item.option_e),
        correct_answer,
    })
}

fn upload_api_error(err: String) -> ApiError {
    eprintln!("{err}");
    api_error(
        StatusCode::BAD_REQUEST,
        "Gagal menyimpan gambar soal. Pastikan file PNG, JPG, WEBP, atau GIF valid.",
    )
}

async fn persist_html_images(html: String) -> Result<String, ApiError> {
    tokio::task::spawn_blocking(move || crate::uploads::rewrite_embedded_images(&html))
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memproses gambar soal",
            )
        })?
        .map_err(upload_api_error)
}

async fn persist_logo_setting(logo_url: String) -> Result<String, ApiError> {
    tokio::task::spawn_blocking(move || crate::uploads::persist_logo_value(&logo_url))
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memproses logo aplikasi",
            )
        })?
        .map_err(|err| {
            eprintln!("{err}");
            api_error(
                StatusCode::BAD_REQUEST,
                "Gagal menyimpan logo. Pastikan file PNG, JPG, atau WEBP valid dan maksimal 1 MB.",
            )
        })
}

async fn persist_optional_images(value: Option<String>) -> Result<Option<String>, ApiError> {
    match value {
        Some(text) => Ok(Some(persist_html_images(text).await?)),
        None => Ok(None),
    }
}

async fn persist_normalized_question_images(
    mut question: NormalizedQuestion,
) -> Result<NormalizedQuestion, ApiError> {
    question.content_html = persist_html_images(question.content_html).await?;
    question.image_url = persist_optional_images(question.image_url).await?;
    question.option_a = persist_optional_images(question.option_a).await?;
    question.option_b = persist_optional_images(question.option_b).await?;
    question.option_c = persist_optional_images(question.option_c).await?;
    question.option_d = persist_optional_images(question.option_d).await?;
    question.option_e = persist_optional_images(question.option_e).await?;
    Ok(question)
}

fn generate_exam_token() -> String {
    let bytes = Uuid::new_v4().into_bytes();
    (0..TOKEN_LENGTH)
        .map(|index| {
            let charset_index = (bytes[index] as usize) % TOKEN_CHARSET.len();
            TOKEN_CHARSET[charset_index] as char
        })
        .collect()
}

const SUPERVISOR_CODE_CHARSET: &[u8] = b"abcdefghijkmnpqrstuvwxyz23456789";
const SUPERVISOR_CODE_SUFFIX_LEN: usize = 5;

fn subject_supervisor_prefix(subject_or_title: &str) -> String {
    let words: Vec<String> = subject_or_title
        .split(|ch: char| !ch.is_alphabetic())
        .filter(|word| !word.is_empty())
        .map(|word| word.to_ascii_lowercase())
        .collect();

    if words.is_empty() {
        return "mapel".to_string();
    }

    if words.len() == 1 {
        return words[0].chars().take(3).collect();
    }

    let initials: String = words
        .iter()
        .filter_map(|word| word.chars().next())
        .take(4)
        .collect();
    if initials.len() >= 3 {
        return initials;
    }

    let mut prefix = String::new();
    if let Some(first) = words[0].chars().next() {
        prefix.push(first);
    }
    prefix.extend(words[1].chars().take(3));
    prefix.chars().take(4).collect()
}

/// Membuat ID login pengawas yang persisten untuk satu ujian.
pub fn generate_supervisor_code(subject_or_title: &str, target_major: Option<&str>) -> String {
    let prefix = target_major
        .map(str::trim)
        .filter(|major| !major.is_empty())
        .map(|major| major.to_ascii_lowercase())
        .unwrap_or_else(|| subject_supervisor_prefix(subject_or_title));

    let bytes = Uuid::new_v4().into_bytes();
    let suffix: String = (0..SUPERVISOR_CODE_SUFFIX_LEN)
        .map(|index| {
            let charset_index = (bytes[index] as usize) % SUPERVISOR_CODE_CHARSET.len();
            SUPERVISOR_CODE_CHARSET[charset_index] as char
        })
        .collect();

    format!("{prefix}-{suffix}")
}

async fn allocate_supervisor_code(
    pool: &sqlx::PgPool,
    subject_or_title: &str,
    target_major: Option<&str>,
) -> Result<String, ApiError> {
    for _ in 0..20 {
        let code = generate_supervisor_code(subject_or_title, target_major);
        let exists = sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM exams WHERE supervisor_code = $1",
        )
        .bind(&code)
        .fetch_optional(pool)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memeriksa ID pengawas",
            )
        })?;

        if exists.is_none() {
            return Ok(code);
        }
    }

    Err(api_error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Gagal membuat ID pengawas unik",
    ))
}

pub async fn backfill_supervisor_codes(pool: &sqlx::PgPool) -> Result<(), sqlx::Error> {
    let exams = sqlx::query_as::<_, (Uuid, String, String, Option<String>)>(
        r#"
        SELECT id, title, subject, target_major
        FROM exams
        WHERE supervisor_code IS NULL OR BTRIM(supervisor_code) = ''
        "#,
    )
    .fetch_all(pool)
    .await?;

    for (exam_id, title, subject, target_major) in exams {
        let source = if subject.trim().is_empty() {
            title.as_str()
        } else {
            subject.as_str()
        };

        for _ in 0..20 {
            let code = generate_supervisor_code(source, target_major.as_deref());
            let updated = sqlx::query(
                r#"
                UPDATE exams
                SET supervisor_code = $1
                WHERE id = $2
                  AND (supervisor_code IS NULL OR BTRIM(supervisor_code) = '')
                  AND NOT EXISTS (
                      SELECT 1 FROM exams other WHERE other.supervisor_code = $1
                  )
                "#,
            )
            .bind(&code)
            .bind(exam_id)
            .execute(pool)
            .await?;

            if updated.rows_affected() > 0 {
                break;
            }
        }
    }

    Ok(())
}

async fn ensure_exam_exists(pool: &sqlx::PgPool, exam_id: Uuid) -> Result<(), ApiError> {
    let exists = sqlx::query_scalar::<_, Uuid>("SELECT id FROM exams WHERE id = $1")
        .bind(exam_id)
        .fetch_optional(pool)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memeriksa data ujian",
            )
        })?;

    if exists.is_none() {
        return Err(api_error(StatusCode::NOT_FOUND, "Ujian tidak ditemukan"));
    }

    Ok(())
}

pub async fn create_exam(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<CreateExamRequest>,
) -> Result<(StatusCode, Json<CreatedExamResponse>), ApiError> {
    ensure_proctor(&auth_user)?;

    let title = payload.title.trim().to_string();
    let subject = payload.subject.trim().to_string();
    if title.is_empty() || subject.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Judul dan mata pelajaran wajib diisi",
        ));
    }
    if payload.duration_minutes <= 0 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Durasi ujian harus lebih besar dari 0 menit",
        ));
    }
    if payload.end_time <= payload.start_time {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Waktu selesai harus setelah waktu mulai",
        ));
    }

    let category = payload
        .category
        .as_deref()
        .unwrap_or("normatif")
        .trim()
        .to_ascii_lowercase();
    if category != "normatif" && category != "produktif" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Kategori ujian harus normatif atau produktif",
        ));
    }

    let target_major = optional_trimmed(payload.target_major).map(|major| major.to_ascii_uppercase());
    if let Some(major) = target_major.as_deref() {
        if major != "APT" && major != "TKJ" && major != "RPL" {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Target jurusan harus APT, TKJ, atau RPL",
            ));
        }
    }
    if category == "produktif" && target_major.is_none() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Ujian produktif wajib memilih target jurusan",
        ));
    }
    let target_major = if category == "normatif" {
        None
    } else {
        target_major
    };

    let exam_token = generate_exam_token();
    let supervisor_code =
        allocate_supervisor_code(&state.db, &subject, target_major.as_deref()).await?;
    let description = optional_trimmed(payload.description);

    let exam = sqlx::query_as::<_, CreatedExamResponse>(
        r#"
        INSERT INTO exams (
            title, subject, description, duration_minutes, start_time, end_time,
            exam_token, category, target_major, supervisor_code,
            shuffle_questions, shuffle_options
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING
            id, title, subject, description, duration_minutes, start_time, end_time,
            exam_token, is_random_questions, is_random_options,
            shuffle_questions, shuffle_options, is_active,
            category, target_major, supervisor_code, created_at
        "#,
    )
    .bind(&title)
    .bind(&subject)
    .bind(&description)
    .bind(payload.duration_minutes)
    .bind(payload.start_time)
    .bind(payload.end_time)
    .bind(&exam_token)
    .bind(&category)
    .bind(&target_major)
    .bind(&supervisor_code)
    .bind(payload.shuffle_questions.unwrap_or(true))
    .bind(payload.shuffle_options.unwrap_or(true))
    .fetch_one(&state.db)
    .await
    .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "Gagal membuat ujian"))?;

    Ok((StatusCode::CREATED, Json(exam)))
}

pub async fn bulk_import_questions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
    Json(payload): Json<Vec<BulkQuestionItem>>,
) -> Result<Json<BulkImportResponse>, ApiError> {
    ensure_proctor(&auth_user)?;
    ensure_exam_exists(&state.db, exam_id).await?;

    if payload.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Daftar soal tidak boleh kosong",
        ));
    }

    let mut seen_numbers = HashSet::new();
    let mut questions = Vec::with_capacity(payload.len());
    for item in payload {
        let question = persist_normalized_question_images(normalize_question(item)?).await?;
        if !seen_numbers.insert(question.question_number) {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Nomor soal tidak boleh duplikat dalam satu impor",
            ));
        }
        questions.push(question);
    }

    let mut tx = state.db.begin().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memulai transaksi impor soal",
        )
    })?;

    for question in &questions {
        let inserted = sqlx::query(
            r#"
            INSERT INTO questions (
                exam_id, question_number, question_type, content_html, image_url,
                option_a, option_b, option_c, option_d, option_e, correct_answer
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            "#,
        )
        .bind(exam_id)
        .bind(question.question_number)
        .bind(&question.question_type)
        .bind(&question.content_html)
        .bind(&question.image_url)
        .bind(&question.option_a)
        .bind(&question.option_b)
        .bind(&question.option_c)
        .bind(&question.option_d)
        .bind(&question.option_e)
        .bind(&question.correct_answer)
        .execute(&mut *tx)
        .await;

        if let Err(err) = inserted {
            let _ = tx.rollback().await;
            let is_unique = matches!(
                &err,
                sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505")
            );
            if is_unique {
                return Err(api_error(
                    StatusCode::CONFLICT,
                    "Nomor soal sudah ada pada ujian ini",
                ));
            }
            return Err(api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menyimpan soal, seluruh impor dibatalkan",
            ));
        }
    }

    tx.commit().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyelesaikan impor soal",
        )
    })?;

    state.invalidate_exam_questions(exam_id).await;

    Ok(Json(BulkImportResponse {
        exam_id,
        imported_count: questions.len() as i64,
    }))
}

pub async fn export_scores(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
) -> Result<Response, ApiError> {
    ensure_proctor(&auth_user)?;
    ensure_exam_exists(&state.db, exam_id).await?;

    let computed_scores =
        session_scoring::compute_exam_session_scores(&state.db, exam_id)
            .await
            .map_err(|_| {
                api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Gagal menghitung rekap nilai",
                )
            })?;

    let rows = sqlx::query_as::<_, ScoreExportRow>(
        r#"
        SELECT
            s.id AS session_id,
            u.nisn,
            u.full_name,
            u.class_name,
            CASE
                WHEN s.status = 'ongoing' THEN 'ongoing'
                WHEN s.status = 'finished' THEN 'finished'
                ELSE 'belum_mulai'
            END AS status,
            s.score,
            s.finish_time
        FROM users u
        LEFT JOIN exam_sessions s
            ON s.user_id = u.id
           AND s.exam_id = $1
        WHERE u.role = 'student'
        ORDER BY u.class_name NULLS LAST, u.full_name ASC
        "#,
    )
    .bind(exam_id)
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil rekap nilai",
        )
    })?;

    let mut csv = String::from("\u{FEFF}nisn,full_name,class_name,status,score,finish_time\n");
    for row in rows {
        let score = row
            .session_id
            .and_then(|session_id| computed_scores.get(&session_id).copied())
            .or(row.score)
            .map(session_scoring::format_score)
            .unwrap_or_default();
        let finish_time = row
            .finish_time
            .map(|value| value.to_rfc3339())
            .unwrap_or_default();
        csv.push_str(&format!(
            "{},{},{},{},{},{}\n",
            csv_escape(row.nisn.as_deref().unwrap_or("")),
            csv_escape(&row.full_name),
            csv_escape(row.class_name.as_deref().unwrap_or("")),
            csv_escape(&row.status),
            csv_escape(&score),
            csv_escape(&finish_time),
        ));
    }

    let filename = format!("rekap-nilai-{exam_id}.csv");
    let disposition = format!("attachment; filename=\"{filename}\"");
    let mut response = csv.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&disposition).map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menyiapkan unduhan CSV",
            )
        })?,
    );

    Ok(response)
}

pub async fn list_exams(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<Vec<ProctorExamResponse>>, ApiError> {
    ensure_proctor(&auth_user)?;

    let exams = sqlx::query_as::<_, ProctorExamResponse>(
        r#"
        SELECT
            e.id,
            e.title,
            e.subject,
            e.description,
            e.duration_minutes,
            e.start_time,
            e.end_time,
            e.exam_token,
            e.is_random_questions,
            e.is_random_options,
            e.shuffle_questions,
            e.shuffle_options,
            e.is_active,
            e.category,
            e.target_major,
            e.supervisor_code,
            e.created_at,
            COUNT(DISTINCT q.id) AS question_count,
            COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'ongoing') AS ongoing_count,
            COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'finished') AS finished_count
        FROM exams e
        LEFT JOIN questions q ON q.exam_id = e.id
        LEFT JOIN exam_sessions s ON s.exam_id = e.id
        GROUP BY e.id
        ORDER BY e.start_time DESC, e.created_at DESC
        "#,
    )
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil daftar ujian",
        )
    })?;

    Ok(Json(exams))
}

async fn fetch_global_token_row(pool: &sqlx::PgPool) -> Result<GlobalTokenRow, ApiError> {
    sqlx::query_as::<_, GlobalTokenRow>(
        "SELECT value, updated_at FROM app_settings WHERE key = 'global_exam_token'",
    )
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil token ujian",
        )
    })?
    .ok_or_else(|| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Token ujian global belum diatur",
        )
    })
}

async fn save_global_exam_token(
    pool: &sqlx::PgPool,
    token: &str,
) -> Result<GlobalTokenResponse, ApiError> {
    let row = sqlx::query_as::<_, GlobalTokenRow>(
        r#"
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('global_exam_token', $1, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = NOW()
        RETURNING value, updated_at
        "#,
    )
    .bind(token)
    .fetch_one(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memperbarui token ujian",
        )
    })?;

    let rotation_minutes = load_token_rotation_minutes(pool).await;
    Ok(token_response_from_row(row, rotation_minutes))
}

async fn rotate_global_exam_token_if_due(pool: &sqlx::PgPool) -> Result<Option<String>, String> {
    let rotation_minutes = load_token_rotation_minutes(pool).await;
    let mut tx = pool
        .begin()
        .await
        .map_err(|err| format!("gagal memulai transaksi token: {err}"))?;

    let current = sqlx::query_as::<_, GlobalTokenRow>(
        r#"
        SELECT value, updated_at
        FROM app_settings
        WHERE key = 'global_exam_token'
        FOR UPDATE
        "#,
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|err| format!("gagal membaca token global: {err}"))?;

    let Some(current) = current else {
        tx.rollback()
            .await
            .map_err(|err| format!("gagal membatalkan transaksi token: {err}"))?;
        return Ok(None);
    };

    let due = match current.updated_at {
        Some(updated_at) => Utc::now() >= updated_at + Duration::minutes(rotation_minutes),
        None => true,
    };
    if !due {
        tx.rollback()
            .await
            .map_err(|err| format!("gagal membatalkan transaksi token: {err}"))?;
        return Ok(None);
    }

    let mut next_token = generate_exam_token();
    while next_token.eq_ignore_ascii_case(&current.value) {
        next_token = generate_exam_token();
    }

    sqlx::query(
        r#"
        UPDATE app_settings
        SET value = $1,
            updated_at = NOW()
        WHERE key = 'global_exam_token'
        "#,
    )
    .bind(&next_token)
    .execute(&mut *tx)
    .await
    .map_err(|err| format!("gagal menyimpan token baru: {err}"))?;

    tx.commit()
        .await
        .map_err(|err| format!("gagal menyelesaikan rotasi token: {err}"))?;

    Ok(Some(next_token))
}

pub async fn run_global_token_rotation_loop(pool: sqlx::PgPool) {
    let mut ticker = tokio::time::interval(std::time::Duration::from_secs(20));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    loop {
        ticker.tick().await;
        match rotate_global_exam_token_if_due(&pool).await {
            Ok(Some(new_token)) => {
                println!("[AUTO-TOKEN] Token global diperbarui otomatis: {new_token}");
            }
            Ok(None) => {}
            Err(err) => {
                eprintln!("[AUTO-TOKEN] {err}");
            }
        }
    }
}

pub async fn get_global_token(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<GlobalTokenResponse>, ApiError> {
    ensure_proctor(&auth_user)?;
    let row = fetch_global_token_row(&state.db).await?;
    let rotation_minutes = load_token_rotation_minutes(&state.db).await;
    Ok(Json(token_response_from_row(row, rotation_minutes)))
}

#[derive(Debug, Deserialize)]
pub struct UpdateTokenRotationRequest {
    pub minutes: i64,
}

pub async fn update_token_rotation(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<UpdateTokenRotationRequest>,
) -> Result<Json<GlobalTokenResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    if !(MIN_TOKEN_ROTATION_MINUTES..=MAX_TOKEN_ROTATION_MINUTES).contains(&payload.minutes) {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Durasi rotasi token harus antara 1 sampai 1440 menit",
        ));
    }

    sqlx::query(
        r#"
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('token_rotation_minutes', $1, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = NOW()
        "#,
    )
    .bind(payload.minutes.to_string())
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyimpan durasi rotasi token",
        )
    })?;

    let row = fetch_global_token_row(&state.db).await?;
    Ok(Json(token_response_from_row(row, payload.minutes)))
}

pub async fn regenerate_global_token(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<GlobalTokenResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let current = fetch_global_token_row(&state.db).await.ok();
    let mut token = generate_exam_token();
    if let Some(current) = current {
        while token.eq_ignore_ascii_case(&current.value) {
            token = generate_exam_token();
        }
    }

    Ok(Json(save_global_exam_token(&state.db, &token).await?))
}

pub async fn toggle_exam(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
) -> Result<Json<ToggleExamResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let is_active = sqlx::query_scalar::<_, bool>(
        r#"
        UPDATE exams
        SET is_active = NOT is_active
        WHERE id = $1
        RETURNING is_active
        "#,
    )
    .bind(exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengubah status ujian",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Ujian tidak ditemukan"))?;

    Ok(Json(ToggleExamResponse { exam_id, is_active }))
}

pub async fn monitoring(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<MonitoringQuery>,
) -> Result<Json<Vec<MonitoringRow>>, ApiError> {
    ensure_proctor(&auth_user)?;

    let target_major = if let Some(exam_id) = query.exam_id {
        ensure_exam_exists(&state.db, exam_id).await?;
        sqlx::query_scalar::<_, Option<String>>("SELECT target_major FROM exams WHERE id = $1")
            .bind(exam_id)
            .fetch_one(&state.db)
            .await
            .map_err(|_| {
                api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Gagal mengambil target jurusan ujian",
                )
            })?
    } else {
        None
    };

    let rows = if let Some(exam_id) = query.exam_id {
        sqlx::query_as::<_, MonitoringRow>(
            r#"
            SELECT
                u.id AS user_id,
                s.id AS session_id,
                u.nisn,
                u.username,
                u.full_name,
                u.class_name,
                u.major,
                u.plain_password,
                u.is_logged_in,
                CASE
                    WHEN s.status = 'ongoing' THEN 'ongoing'
                    WHEN s.status = 'finished' THEN 'finished'
                    ELSE 'belum_mulai'
                END AS session_status,
                COALESCE(a.answered_count, 0) AS answered_count,
                s.start_time,
                s.score,
                COALESCE(s.violation_count, 0) AS violation_count,
                $3::INT AS max_violations,
                s.last_violation_reason,
                COALESCE(s.is_locked, FALSE) AS is_locked,
                COALESCE(s.total_violations, 0) AS total_violations,
                COALESCE(s.unlock_count, 0) AS unlock_count
            FROM users u
            LEFT JOIN exam_sessions s
                ON s.user_id = u.id
               AND s.exam_id = $1
            LEFT JOIN (
                SELECT
                    session_id,
                    COUNT(*) FILTER (
                        WHERE selected_option IS NOT NULL
                           OR (essay_answer IS NOT NULL AND BTRIM(essay_answer) <> '')
                    ) AS answered_count
                FROM student_answers
                GROUP BY session_id
            ) a ON a.session_id = s.id
            WHERE u.role = 'student'
              AND ($2::VARCHAR IS NULL OR u.major = $2)
            ORDER BY u.class_name NULLS LAST, u.full_name ASC
            "#,
        )
        .bind(exam_id)
        .bind(target_major)
        .bind(anticheat::load_max_violations(&state.db).await)
        .fetch_all(&state.db)
        .await
    } else {
        sqlx::query_as::<_, MonitoringRow>(
            r#"
            SELECT
                u.id AS user_id,
                NULL::UUID AS session_id,
                u.nisn,
                u.username,
                u.full_name,
                u.class_name,
                u.major,
                u.plain_password,
                u.is_logged_in,
                'belum_mulai' AS session_status,
                0::BIGINT AS answered_count,
                NULL::TIMESTAMPTZ AS start_time,
                NULL::DECIMAL AS score,
                0 AS violation_count,
                $1::INT AS max_violations,
                NULL::TEXT AS last_violation_reason,
                FALSE AS is_locked,
                0 AS total_violations,
                0 AS unlock_count
            FROM users u
            WHERE u.role = 'student'
            ORDER BY u.class_name NULLS LAST, u.full_name ASC
            "#,
        )
        .bind(anticheat::load_max_violations(&state.db).await)
        .fetch_all(&state.db)
        .await
    }
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data monitoring peserta",
        )
    })?;

    let mut rows = rows;
    if let Some(exam_id) = query.exam_id {
        let computed_scores =
            session_scoring::compute_exam_session_scores(&state.db, exam_id)
                .await
                .map_err(|_| {
                    api_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Gagal menghitung nilai monitoring",
                    )
                })?;
        for row in &mut rows {
            if row.session_status == "finished" {
                if let Some(session_id) = row.session_id {
                    if let Some(score) = computed_scores.get(&session_id) {
                        row.score = Some(*score);
                    }
                }
            }
        }
    }

    Ok(Json(rows))
}

#[derive(Debug, sqlx::FromRow)]
struct OngoingSessionRow {
    id: Uuid,
    user_id: Uuid,
}

async fn force_finish_one_session(
    executor: &mut sqlx::PgConnection,
    exam_id: Uuid,
    session_id: Uuid,
) -> Result<(Decimal, Uuid), ApiError> {
    let session = sqlx::query_as::<_, OngoingSessionRow>(
        r#"
        SELECT id, user_id
        FROM exam_sessions
        WHERE id = $1
          AND exam_id = $2
          AND status IN ('ongoing', 'in_progress')
        "#,
    )
    .bind(session_id)
    .bind(exam_id)
    .fetch_optional(&mut *executor)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memeriksa sesi ujian",
        )
    })?
    .ok_or_else(|| {
        api_error(
            StatusCode::NOT_FOUND,
            "Sesi tidak ditemukan atau tidak sedang berlangsung pada mapel ini",
        )
    })?;

    let score =
        session_scoring::compute_session_score(&mut *executor, session.id, exam_id)
            .await
            .map_err(|_| {
                api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Gagal menghitung skor ujian",
                )
            })?;

    let updated = sqlx::query(
        r#"
        UPDATE exam_sessions
        SET status = 'finished',
            finish_time = NOW(),
            score = $1
        WHERE id = $2
          AND exam_id = $3
          AND status IN ('ongoing', 'in_progress')
        "#,
    )
    .bind(score)
    .bind(session.id)
    .bind(exam_id)
    .execute(&mut *executor)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyelesaikan sesi ujian",
        )
    })?;

    if updated.rows_affected() == 0 {
        return Err(api_error(
            StatusCode::CONFLICT,
            "Sesi ujian sudah tidak sedang berlangsung",
        ));
    }

    sqlx::query(
        r#"
        UPDATE users
        SET is_logged_in = FALSE,
            active_token = NULL
        WHERE id = $1
        "#,
    )
    .bind(session.user_id)
    .execute(&mut *executor)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mereset status login siswa",
        )
    })?;

    Ok((score, session.user_id))
}

async fn forget_session_login_cache(state: &AppState, user_id: Uuid) {
    state.forget_active_token(user_id).await;
}

#[derive(Debug, Serialize)]
pub struct ForceFinishSessionResponse {
    pub session_id: Uuid,
    pub status: &'static str,
    pub score: Decimal,
}

pub async fn force_finish_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((exam_id, session_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<ForceFinishSessionResponse>, ApiError> {
    ensure_proctor(&auth_user)?;
    ensure_exam_exists(&state.db, exam_id).await?;

    let mut conn = state.db.acquire().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memulai koneksi database",
        )
    })?;

    let (score, user_id) = force_finish_one_session(&mut *conn, exam_id, session_id).await?;
    forget_session_login_cache(&state, user_id).await;

    Ok(Json(ForceFinishSessionResponse {
        session_id,
        status: "finished",
        score,
    }))
}

#[derive(Debug, Serialize)]
pub struct ForceFinishAllResponse {
    pub exam_id: Uuid,
    pub forced_count: i64,
}

pub async fn force_finish_all_sessions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
) -> Result<Json<ForceFinishAllResponse>, ApiError> {
    ensure_proctor(&auth_user)?;
    ensure_exam_exists(&state.db, exam_id).await?;

    let mut tx = state.db.begin().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memulai transaksi force finish",
        )
    })?;

    let sessions = sqlx::query_as::<_, OngoingSessionRow>(
        r#"
        SELECT id, user_id
        FROM exam_sessions
        WHERE exam_id = $1
          AND status = 'ongoing'
        ORDER BY start_time ASC NULLS LAST
        FOR UPDATE
        "#,
    )
    .bind(exam_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil sesi yang sedang berlangsung",
        )
    })?;

    let mut forced_count: i64 = 0;
    let mut finished_user_ids = Vec::new();
    for session in sessions {
        let (_, user_id) = force_finish_one_session(&mut *tx, exam_id, session.id).await?;
        finished_user_ids.push(user_id);
        forced_count += 1;
    }

    tx.commit().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyelesaikan transaksi force finish",
        )
    })?;

    for user_id in finished_user_ids {
        forget_session_login_cache(&state, user_id).await;
    }

    Ok(Json(ForceFinishAllResponse {
        exam_id,
        forced_count,
    }))
}

#[derive(Debug, sqlx::FromRow)]
struct ExpiredExamRow {
    id: Uuid,
    exam_code: Option<String>,
    title: String,
}

async fn auto_finish_exam_sessions(
    state: &AppState,
    exam_id: Uuid,
) -> Result<i64, String> {
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(|err| format!("gagal memulai transaksi: {err}"))?;

    let still_expired = sqlx::query_scalar::<_, bool>(
        r#"
        SELECT end_time <= NOW()
        FROM exams
        WHERE id = $1
        FOR UPDATE
        "#,
    )
    .bind(exam_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|err| format!("gagal memeriksa jadwal mapel: {err}"))?
    .unwrap_or(false);

    if !still_expired {
        tx.rollback()
            .await
            .map_err(|err| format!("gagal membatalkan transaksi: {err}"))?;
        return Ok(0);
    }

    let sessions = sqlx::query_as::<_, OngoingSessionRow>(
        r#"
        SELECT id, user_id
        FROM exam_sessions
        WHERE exam_id = $1
          AND status IN ('ongoing', 'in_progress')
        ORDER BY start_time ASC NULLS LAST
        FOR UPDATE
        "#,
    )
    .bind(exam_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(|err| format!("gagal mengambil sesi aktif: {err}"))?;

    let mut forced_count: i64 = 0;
    let mut finished_user_ids = Vec::new();
    for session in sessions {
        let (_, user_id) = force_finish_one_session(&mut *tx, exam_id, session.id)
            .await
            .map_err(|(_, body)| body.0.message.to_string())?;
        finished_user_ids.push(user_id);
        forced_count += 1;
    }

    tx.commit()
        .await
        .map_err(|err| format!("gagal menyelesaikan transaksi: {err}"))?;

    for user_id in finished_user_ids {
        forget_session_login_cache(state, user_id).await;
    }

    Ok(forced_count)
}

async fn auto_finish_expired_exams(state: &AppState) -> Result<(), String> {
    let exams = sqlx::query_as::<_, ExpiredExamRow>(
        r#"
        SELECT e.id, e.exam_code, e.title
        FROM exams e
        WHERE e.end_time <= NOW()
          AND EXISTS (
            SELECT 1
            FROM exam_sessions s
            WHERE s.exam_id = e.id
              AND s.status IN ('ongoing', 'in_progress')
          )
        ORDER BY e.end_time ASC, e.title ASC
        "#,
    )
    .fetch_all(&state.db)
    .await
    .map_err(|err| format!("gagal mencari mapel yang sudah berakhir: {err}"))?;

    for exam in exams {
        match auto_finish_exam_sessions(state, exam.id).await {
            Ok(count) if count > 0 => {
                let exam_code = exam
                    .exam_code
                    .as_deref()
                    .filter(|value| !value.trim().is_empty())
                    .unwrap_or("-");
                println!(
                    "[AUTO-FINISH] Exam {exam_code} ({}) berakhir. {count} sesi diselesaikan otomatis.",
                    exam.title
                );
            }
            Ok(_) => {}
            Err(err) => {
                eprintln!(
                    "[AUTO-FINISH] Gagal menyelesaikan mapel {} ({}): {err}",
                    exam.exam_code.as_deref().unwrap_or("-"),
                    exam.title
                );
            }
        }
    }

    Ok(())
}

pub async fn run_exam_auto_finish_loop(state: AppState) {
    let mut ticker = tokio::time::interval(std::time::Duration::from_secs(20));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    loop {
        ticker.tick().await;
        if let Err(err) = auto_finish_expired_exams(&state).await {
            eprintln!("[AUTO-FINISH] {err}");
        }
    }
}

pub async fn reset_login(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(user_id): Path<Uuid>,
) -> Result<Json<MessageResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let updated = sqlx::query(
        r#"
        UPDATE users
        SET is_logged_in = FALSE,
            active_token = NULL
        WHERE id = $1
        "#,
    )
    .bind(user_id)
    .execute(&state.db)
    .await
    .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "Gagal mereset login"))?;

    if updated.rows_affected() == 0 {
        return Err(api_error(StatusCode::NOT_FOUND, "Pengguna tidak ditemukan"));
    }

    state.forget_active_token(user_id).await;

    Ok(Json(MessageResponse {
        status: "ok",
        message: "Login pengguna berhasil direset",
    }))
}

pub async fn reset_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<Uuid>,
    payload: Option<Json<ResetSessionRequest>>,
) -> Result<Json<ResetSessionResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let action = payload
        .and_then(|Json(body)| body.action)
        .unwrap_or_else(|| "reopen".to_string());
    let action = action.trim().to_ascii_lowercase();

    if action != "reopen" && action != "delete" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Aksi reset sesi harus reopen atau delete",
        ));
    }

    let session = sqlx::query_as::<_, SessionResetRow>(
        r#"
        SELECT id, exam_id, status, end_time
        FROM exam_sessions
        WHERE id = $1
        "#,
    )
    .bind(session_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil sesi ujian",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Sesi ujian tidak ditemukan"))?;

    if action == "delete" {
        sqlx::query("DELETE FROM exam_sessions WHERE id = $1")
            .bind(session.id)
            .execute(&state.db)
            .await
            .map_err(|_| {
                api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Gagal menghapus sesi ujian",
                )
            })?;

        return Ok(Json(ResetSessionResponse {
            status: "ok",
            message: "Sesi ujian berhasil dihapus",
            session_id: session.id,
            session_status: None,
        }));
    }

    if session.status != "finished" && session.status != "ongoing" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Status sesi ujian tidak dikenali",
        ));
    }

    let duration_minutes = sqlx::query_scalar::<_, i32>(
        "SELECT duration_minutes FROM exams WHERE id = $1",
    )
    .bind(session.exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data ujian",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Ujian tidak ditemukan"))?;

    let next_end_time = if session.end_time <= Utc::now() {
        Utc::now() + Duration::minutes(i64::from(duration_minutes))
    } else {
        session.end_time
    };

    sqlx::query(
        r#"
        UPDATE exam_sessions
        SET status = 'ongoing',
            finish_time = NULL,
            score = NULL,
            end_time = $1,
            is_locked = FALSE,
            violation_count = 0,
            last_violation_at = NULL
        WHERE id = $2
        "#,
    )
    .bind(next_end_time)
    .bind(session.id)
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membuka kembali sesi ujian",
        )
    })?;

    Ok(Json(ResetSessionResponse {
        status: "ok",
        message: "Sesi ujian dikembalikan ke status ongoing",
        session_id: session.id,
        session_status: Some("ongoing".to_string()),
    }))
}

const DEFAULT_APP_TITLE: &str = "CBT SMK";
const DEFAULT_APP_SUBTITLE: &str = "CBT Application";
const DEFAULT_APP_TIMEZONE: &str = "Asia/Makassar";

#[derive(Debug, Clone, Serialize)]
pub struct AppSettingsResponse {
    pub app_title: String,
    pub app_subtitle: String,
    pub app_logo_url: String,
    /// `true` jika database masih menyimpan URL logo, tetapi file-nya tidak ada di server ini.
    /// Logo dikosongkan agar frontend menampilkan fallback, dan admin diminta upload ulang.
    pub app_logo_missing: bool,
    pub app_favicon_url: String,
    pub app_timezone: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateAppSettingsRequest {
    pub app_title: String,
    pub app_subtitle: String,
    pub app_logo_url: Option<String>,
    pub app_favicon_url: Option<String>,
    pub app_timezone: String,
    pub cache_mode: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CacheSettingsResponse {
    pub cache_mode: String,
    pub effective_cache_mode: String,
    pub redis_available: bool,
}

#[derive(Debug, Deserialize)]
pub struct UploadLogoRequest {
    pub logo_data_url: String,
    pub app_favicon_url: Option<String>,
}

pub async fn ensure_app_branding_defaults(pool: &sqlx::PgPool) -> Result<(), sqlx::Error> {
    let defaults = [
        ("app_title", DEFAULT_APP_TITLE),
        ("app_subtitle", DEFAULT_APP_SUBTITLE),
        ("app_logo_url", ""),
        ("app_favicon_url", ""),
        ("app_timezone", DEFAULT_APP_TIMEZONE),
        ("cache_mode", "redis"),
    ];

    for (key, value) in defaults {
        sqlx::query(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ($1, $2, NOW())
            ON CONFLICT (key) DO NOTHING
            "#,
        )
        .bind(key)
        .bind(value)
        .execute(pool)
        .await?;
    }

    Ok(())
}

pub async fn ensure_exam_shuffle_columns(pool: &sqlx::PgPool) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        ALTER TABLE exams
            ADD COLUMN IF NOT EXISTS shuffle_questions BOOLEAN NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS shuffle_options BOOLEAN NOT NULL DEFAULT true
        "#,
    )
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn ensure_cache_mode_default(pool: &sqlx::PgPool) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('cache_mode', 'redis', NOW())
        ON CONFLICT (key) DO NOTHING
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        UPDATE app_settings
        SET value = 'redis', updated_at = NOW()
        WHERE key = 'cache_mode' AND value = 'memory'
        "#,
    )
    .execute(pool)
    .await?;
    Ok(())
}

async fn upsert_setting(
    pool: &sqlx::PgPool,
    key: &str,
    value: &str,
) -> Result<(), ApiError> {
    sqlx::query(
        r#"
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = NOW()
        "#,
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyimpan pengaturan aplikasi",
        )
    })?;
    Ok(())
}

async fn load_app_settings(pool: &sqlx::PgPool) -> Result<AppSettingsResponse, ApiError> {
    let rows = sqlx::query_as::<_, (String, String)>(
        r#"
        SELECT key, value
        FROM app_settings
        WHERE key IN ('app_title', 'app_subtitle', 'app_logo_url', 'app_favicon_url', 'app_timezone')
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil pengaturan aplikasi",
        )
    })?;

    let mut map = HashMap::new();
    for (key, value) in rows {
        map.insert(key, value);
    }

    let raw_logo_url = map.get("app_logo_url").cloned().unwrap_or_default();
    let logo_missing = raw_logo_url.starts_with("/uploads/")
        && !crate::uploads::upload_url_exists(&raw_logo_url);
    let app_logo_url = if logo_missing {
        String::new()
    } else {
        raw_logo_url
    };

    Ok(AppSettingsResponse {
        app_title: map
            .get("app_title")
            .cloned()
            .unwrap_or_else(|| DEFAULT_APP_TITLE.to_string()),
        app_subtitle: map
            .get("app_subtitle")
            .cloned()
            .unwrap_or_else(|| DEFAULT_APP_SUBTITLE.to_string()),
        app_logo_url,
        app_logo_missing: logo_missing,
        app_favicon_url: map.get("app_favicon_url").cloned().unwrap_or_default(),
        app_timezone: map
            .get("app_timezone")
            .cloned()
            .unwrap_or_else(|| DEFAULT_APP_TIMEZONE.to_string()),
    })
}

/// Whitelist zona waktu aplikasi. Dipakai untuk pengaturan & sinkronisasi (aman dari injeksi perintah).
const ALLOWED_APP_TIMEZONES: [&str; 4] = ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "UTC"];
/// Selisih jam OS/Backend dan PostgreSQL (detik) yang masih dianggap sinkron.
const TIME_SYNC_TOLERANCE_SECONDS: f64 = 5.0;

fn is_allowed_timezone(timezone: &str) -> bool {
    ALLOWED_APP_TIMEZONES.contains(&timezone)
}

fn normalize_timezone_name(raw: &str) -> String {
    let trimmed = raw.trim();
    match trimmed {
        "" => "unknown".to_string(),
        "Etc/UTC" => "UTC".to_string(),
        other => other.to_string(),
    }
}

async fn load_app_timezone(pool: &sqlx::PgPool) -> String {
    sqlx::query_scalar::<_, String>("SELECT value FROM app_settings WHERE key = 'app_timezone'")
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .filter(|value| is_allowed_timezone(value))
        .unwrap_or_else(|| DEFAULT_APP_TIMEZONE.to_string())
}

/// Zona waktu OS: `timedatectl`, lalu fallback ke `/etc/timezone`.
async fn read_os_timezone() -> String {
    let from_timedatectl = tokio::process::Command::new("timedatectl")
        .args(["show", "--property=Timezone", "--value"])
        .output()
        .await
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|value| !value.is_empty());
    if let Some(timezone) = from_timedatectl {
        return normalize_timezone_name(&timezone);
    }

    let from_file = tokio::fs::read_to_string("/etc/timezone")
        .await
        .ok()
        .map(|value| value.trim().to_string())
        .unwrap_or_default();
    normalize_timezone_name(&from_file)
}

struct DbClock {
    now_text: String,
    timezone: String,
    epoch: f64,
}

/// Membaca jam PostgreSQL lewat koneksi baru agar menampilkan default database terbaru
/// (koneksi pool lama bisa masih memakai zona waktu sebelum sinkronisasi).
async fn read_db_clock() -> Result<DbClock, ApiError> {
    use sqlx::Connection;

    let database_url = std::env::var("DATABASE_URL").map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "DATABASE_URL belum diatur di backend",
        )
    })?;
    let mut conn = sqlx::PgConnection::connect(&database_url).await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal terhubung ke PostgreSQL untuk membaca waktu",
        )
    })?;
    let (now_text, timezone, epoch) = sqlx::query_as::<_, (String, String, f64)>(
        "SELECT NOW()::text, current_setting('TimeZone'), EXTRACT(EPOCH FROM clock_timestamp())::float8",
    )
    .fetch_one(&mut conn)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membaca waktu PostgreSQL",
        )
    })?;
    let _ = conn.close().await;

    Ok(DbClock {
        now_text,
        timezone: normalize_timezone_name(&timezone),
        epoch,
    })
}

#[derive(Debug, Serialize)]
pub struct TimeStatusResponse {
    pub app_timezone: String,
    pub os_time: String,
    pub os_timezone: String,
    pub db_time: String,
    pub db_time_iso: String,
    pub db_timezone: String,
    pub clock_skew_seconds: f64,
    pub is_synced: bool,
    pub checked_at: String,
}

async fn build_time_status(pool: &sqlx::PgPool) -> Result<TimeStatusResponse, ApiError> {
    let app_timezone = load_app_timezone(pool).await;
    let os_timezone = read_os_timezone().await;
    let db = read_db_clock().await?;

    let now = Utc::now();
    let now_epoch = now.timestamp() as f64 + f64::from(now.timestamp_subsec_millis()) / 1000.0;
    let clock_skew_seconds = ((now_epoch - db.epoch).abs() * 10.0).round() / 10.0;
    let db_time_iso = DateTime::<Utc>::from_timestamp(
        db.epoch.floor() as i64,
        (db.epoch.fract() * 1_000_000_000.0) as u32,
    )
    .unwrap_or(now)
    .to_rfc3339();

    let is_synced = os_timezone == app_timezone
        && db.timezone == app_timezone
        && clock_skew_seconds <= TIME_SYNC_TOLERANCE_SECONDS;

    Ok(TimeStatusResponse {
        app_timezone,
        os_time: Local::now().to_rfc3339(),
        os_timezone,
        db_time: db.now_text,
        db_time_iso,
        db_timezone: db.timezone,
        clock_skew_seconds,
        is_synced,
        checked_at: now.to_rfc3339(),
    })
}

fn ensure_admin(auth_user: &AuthUser) -> Result<(), ApiError> {
    if auth_user.role == "admin" {
        Ok(())
    } else {
        Err(api_error(
            StatusCode::FORBIDDEN,
            "Hanya admin yang dapat menyinkronkan zona waktu server",
        ))
    }
}

pub async fn get_time_status(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<TimeStatusResponse>, ApiError> {
    ensure_proctor(&auth_user)?;
    Ok(Json(build_time_status(&state.db).await?))
}

#[derive(Debug, Deserialize)]
pub struct SyncTimezoneRequest {
    pub timezone: String,
}

#[derive(Debug, Serialize)]
pub struct TimeSyncResponse {
    #[serde(flatten)]
    pub status: TimeStatusResponse,
    pub db_updated: bool,
    pub os_updated: bool,
    pub os_message: Option<String>,
    pub manual_command: Option<String>,
}

/// Mengubah zona OS lewat `timedatectl` tanpa shell. Jika gagal, kembalikan perintah manual untuk SSH.
async fn set_os_timezone(timezone: &str) -> (bool, Option<String>, Option<String>) {
    let manual_command = format!(
        "timedatectl set-timezone {timezone} && systemctl restart postgresql cbt-backend"
    );
    match tokio::process::Command::new("timedatectl")
        .args(["set-timezone", timezone])
        .output()
        .await
    {
        Ok(output) if output.status.success() => (true, None, None),
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let reason = if stderr.is_empty() {
                "izin ditolak atau timedatectl gagal".to_string()
            } else {
                stderr
            };
            (
                false,
                Some(format!("Zona OS belum diubah otomatis: {reason}")),
                Some(manual_command),
            )
        }
        Err(err) => (
            false,
            Some(format!("timedatectl tidak tersedia: {err}")),
            Some(manual_command),
        ),
    }
}

pub async fn sync_timezone(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<SyncTimezoneRequest>,
) -> Result<Json<TimeSyncResponse>, ApiError> {
    ensure_admin(&auth_user)?;

    let timezone = payload.timezone.trim().to_string();
    if !is_allowed_timezone(&timezone) {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Zona waktu tidak diizinkan. Pilih Asia/Jakarta, Asia/Makassar, Asia/Jayapura, atau UTC",
        ));
    }

    // Nilai sudah lolos whitelist, dan nama database diberi kutip ganda, jadi aman disusun ke SQL.
    let db_name: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&state.db)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal membaca nama database",
            )
        })?;
    let quoted_db = format!("\"{}\"", db_name.replace('"', "\"\""));
    sqlx::query(&format!(
        "ALTER DATABASE {quoted_db} SET timezone TO '{timezone}'"
    ))
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengubah zona waktu database",
        )
    })?;

    let (os_updated, os_message, manual_command) = set_os_timezone(&timezone).await;
    upsert_setting(&state.db, "app_timezone", &timezone).await?;

    let status = build_time_status(&state.db).await?;
    Ok(Json(TimeSyncResponse {
        status,
        db_updated: true,
        os_updated,
        os_message,
        manual_command,
    }))
}

fn validate_favicon_data_url(data_url: &str) -> Result<(), ApiError> {
    let trimmed = data_url.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    let Some((header_raw, encoded)) = trimmed.split_once(',') else {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Format favicon harus data URL base64",
        ));
    };

    let header = header_raw.to_ascii_lowercase();
    if header != "data:image/png;base64" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Favicon harus berformat PNG transparan",
        ));
    }

    let payload_len = encoded.trim().len();
    let estimated_bytes = payload_len.saturating_mul(3) / 4;
    if estimated_bytes > 256_000 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Ukuran favicon melebihi batas aman",
        ));
    }

    Ok(())
}

pub async fn get_public_settings(
    State(state): State<AppState>,
) -> Result<Json<AppSettingsResponse>, ApiError> {
    let settings = load_app_settings(&state.db).await?;
    Ok(Json(settings))
}

pub async fn update_app_settings(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<UpdateAppSettingsRequest>,
) -> Result<Json<AppSettingsResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let title = payload.app_title.trim();
    let subtitle = payload.app_subtitle.trim();
    if title.is_empty() || subtitle.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Judul dan subjudul aplikasi wajib diisi",
        ));
    }

    let timezone = payload.app_timezone.trim();
    if !is_allowed_timezone(timezone) {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Zona waktu tidak valid",
        ));
    }

    let logo_url = payload
        .app_logo_url
        .unwrap_or_default()
        .trim()
        .to_string();
    let mut favicon_url = payload
        .app_favicon_url
        .unwrap_or_default()
        .trim()
        .to_string();

    let logo_url = if logo_url.is_empty() {
        favicon_url.clear();
        String::new()
    } else {
        if !favicon_url.is_empty() {
            validate_favicon_data_url(&favicon_url)?;
        }
        persist_logo_setting(logo_url).await?
    };

    upsert_setting(&state.db, "app_title", title).await?;
    upsert_setting(&state.db, "app_subtitle", subtitle).await?;
    upsert_setting(&state.db, "app_logo_url", &logo_url).await?;
    upsert_setting(&state.db, "app_favicon_url", &favicon_url).await?;
    upsert_setting(&state.db, "app_timezone", timezone).await?;

    if let Some(cache_mode) = payload.cache_mode.as_deref() {
        apply_cache_mode(&state, cache_mode).await?;
    }

    let settings = load_app_settings(&state.db).await?;
    Ok(Json(settings))
}

async fn apply_cache_mode(state: &AppState, cache_mode: &str) -> Result<(), ApiError> {
    let requested = cache_mode.trim().to_ascii_lowercase();
    if requested != crate::state::CACHE_MODE_PURE && requested != crate::state::CACHE_MODE_REDIS {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Mode cache harus pure atau redis",
        ));
    }
    let Some(normalized) = crate::state::normalize_cache_mode(&requested) else {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Mode cache harus pure atau redis",
        ));
    };

    upsert_setting(&state.db, "cache_mode", normalized).await?;
    state.set_cache_mode(normalized).await;
    state.clear_all_caches().await;
    Ok(())
}

async fn cache_settings_payload(state: &AppState) -> CacheSettingsResponse {
    CacheSettingsResponse {
        cache_mode: state.configured_cache_mode().await,
        effective_cache_mode: state.effective_cache_mode().await,
        redis_available: state.redis_available().await,
    }
}

pub async fn get_proctor_settings(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<CacheSettingsResponse>, ApiError> {
    ensure_proctor(&auth_user)?;
    Ok(Json(cache_settings_payload(&state).await))
}

pub async fn clear_runtime_cache(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<CacheSettingsResponse>, ApiError> {
    ensure_proctor(&auth_user)?;
    state.clear_all_caches().await;
    Ok(Json(cache_settings_payload(&state).await))
}

pub async fn upload_app_logo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<UploadLogoRequest>,
) -> Result<Json<AppSettingsResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let data_url = payload.logo_data_url.trim();
    let stored_logo = persist_logo_setting(data_url.to_string()).await?;

    let favicon_url = payload
        .app_favicon_url
        .unwrap_or_default()
        .trim()
        .to_string();
    if !favicon_url.is_empty() {
        validate_favicon_data_url(&favicon_url)?;
    }

    upsert_setting(&state.db, "app_logo_url", &stored_logo).await?;
    upsert_setting(&state.db, "app_favicon_url", &favicon_url).await?;
    let settings = load_app_settings(&state.db).await?;
    Ok(Json(settings))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct StaffUserResponse {
    pub id: Uuid,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub is_logged_in: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateStaffRequest {
    pub username: String,
    pub full_name: String,
    pub password: String,
    pub role: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateStaffPasswordRequest {
    pub new_password: String,
}

const STUDENT_BCRYPT_COST: u32 = 4;

async fn hash_password_with_cost(password: &str, cost: u32) -> Result<String, ApiError> {
    let plain = password.to_string();
    tokio::task::spawn_blocking(move || bcrypt::hash(plain, cost))
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal meng-hash password",
            )
        })?
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal meng-hash password",
            )
        })
}

async fn hash_password(password: &str) -> Result<String, ApiError> {
    hash_password_with_cost(password, bcrypt::DEFAULT_COST).await
}

async fn hash_student_password(password: &str) -> Result<String, ApiError> {
    hash_password_with_cost(password, STUDENT_BCRYPT_COST).await
}

fn validate_staff_role(role: &str) -> Result<(), ApiError> {
    if role == "admin" || role == "proctor" {
        Ok(())
    } else {
        Err(api_error(
            StatusCode::BAD_REQUEST,
            "Role hanya boleh admin atau proktor",
        ))
    }
}

pub async fn list_staff(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<Vec<StaffUserResponse>>, ApiError> {
    ensure_proctor(&auth_user)?;

    let rows = sqlx::query_as::<_, StaffUserResponse>(
        r#"
        SELECT id, username, full_name, role, is_logged_in, created_at
        FROM users
        WHERE role IN ('admin', 'proctor')
        ORDER BY full_name ASC, username ASC
        "#,
    )
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil daftar akun proktor",
        )
    })?;

    Ok(Json(rows))
}

pub async fn create_staff(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<CreateStaffRequest>,
) -> Result<Json<StaffUserResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let username = payload.username.trim();
    let full_name = payload.full_name.trim();
    let role = payload.role.trim();

    if username.is_empty() || full_name.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Username dan nama lengkap wajib diisi",
        ));
    }

    validate_staff_role(role)?;

    if payload.password.len() < 6 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Password minimal 6 karakter",
        ));
    }

    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*)::bigint FROM users WHERE username = $1",
    )
    .bind(username)
    .fetch_one(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memeriksa username",
        )
    })?;

    if exists > 0 {
        return Err(api_error(
            StatusCode::CONFLICT,
            "Username sudah digunakan",
        ));
    }

    let password_hash = hash_password(&payload.password).await?;

    let created = sqlx::query_as::<_, StaffUserResponse>(
        r#"
        INSERT INTO users (
            nisn, username, full_name, class_name, major, password_hash, role
        )
        VALUES (NULL, $1, $2, NULL, NULL, $3, $4)
        RETURNING id, username, full_name, role, is_logged_in, created_at
        "#,
    )
    .bind(username)
    .bind(full_name)
    .bind(&password_hash)
    .bind(role)
    .fetch_one(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membuat akun proktor",
        )
    })?;

    Ok(Json(created))
}

pub async fn update_staff_password(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(user_id): Path<Uuid>,
    Json(payload): Json<UpdateStaffPasswordRequest>,
) -> Result<Json<MessageResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    if payload.new_password.len() < 6 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Password minimal 6 karakter",
        ));
    }

    let role = sqlx::query_scalar::<_, Option<String>>(
        "SELECT role FROM users WHERE id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data pengguna",
        )
    })?
    .flatten();

    let role = role.ok_or_else(|| {
        api_error(StatusCode::NOT_FOUND, "Akun tidak ditemukan")
    })?;

    if role != "admin" && role != "proctor" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Hanya akun admin atau proktor yang dapat diubah",
        ));
    }

    let password_hash = hash_password(&payload.new_password).await?;

    let updated = sqlx::query(
        r#"
        UPDATE users
        SET password_hash = $1
        WHERE id = $2
          AND role IN ('admin', 'proctor')
        "#,
    )
    .bind(&password_hash)
    .bind(user_id)
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memperbarui password",
        )
    })?;

    if updated.rows_affected() == 0 {
        return Err(api_error(StatusCode::NOT_FOUND, "Akun tidak ditemukan"));
    }

    Ok(Json(MessageResponse {
        status: "ok",
        message: "Password berhasil diperbarui",
    }))
}

#[derive(Debug, Deserialize)]
pub struct CreateStudentRequest {
    pub nisn: String,
    pub username: String,
    pub password: String,
    pub full_name: String,
    pub class_name: Option<String>,
    pub major: Option<String>,
}

pub async fn create_student(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<CreateStudentRequest>,
) -> Result<Json<MessageResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let username = payload.username.trim();
    let nisn = payload.nisn.trim();
    let full_name = payload.full_name.trim();
    if username.is_empty() || nisn.is_empty() || full_name.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "NISN, username, dan nama lengkap siswa wajib diisi",
        ));
    }
    if payload.password.len() < 6 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Password siswa minimal 6 karakter",
        ));
    }

    let class_name = optional_trimmed(payload.class_name.clone());
    let major = optional_trimmed(payload.major.clone()).map(|m| m.to_ascii_uppercase());
    if let Some(m) = major.as_deref() {
        if m != "APT" && m != "TKJ" && m != "RPL" {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Jurusan siswa harus APT, TKJ, atau RPL",
            ));
        }
    }

    let password_hash = hash_student_password(&payload.password).await?;
    sqlx::query(
        r#"
        INSERT INTO users (
            nisn, username, full_name, class_name, major, password_hash, plain_password, role
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'student')
        "#,
    )
    .bind(nisn)
    .bind(username)
    .bind(full_name)
    .bind(&class_name)
    .bind(&major)
    .bind(&password_hash)
    .bind(payload.password.trim())
    .execute(&state.db)
    .await
    .map_err(|err| {
        if let sqlx::Error::Database(db_err) = &err {
            if db_err.code().as_deref() == Some("23505") {
                return api_error(
                    StatusCode::CONFLICT,
                    "NISN atau username siswa sudah digunakan",
                );
            }
        }
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menambah siswa",
        )
    })?;

    Ok(Json(MessageResponse {
        status: "ok",
        message: "Siswa berhasil ditambahkan",
    }))
}

pub async fn update_student_password(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(user_id): Path<Uuid>,
    Json(payload): Json<UpdateStaffPasswordRequest>,
) -> Result<Json<MessageResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    if payload.new_password.len() < 6 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Password minimal 6 karakter",
        ));
    }

    let password_hash = hash_student_password(&payload.new_password).await?;
    let updated = sqlx::query(
        r#"
        UPDATE users
        SET password_hash = $1,
            plain_password = $2
        WHERE id = $3
          AND role = 'student'
        "#,
    )
    .bind(&password_hash)
    .bind(payload.new_password.trim())
    .bind(user_id)
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memperbarui password siswa",
        )
    })?;

    if updated.rows_affected() == 0 {
        return Err(api_error(StatusCode::NOT_FOUND, "Siswa tidak ditemukan"));
    }

    Ok(Json(MessageResponse {
        status: "ok",
        message: "Password siswa berhasil diperbarui",
    }))
}

pub async fn delete_staff(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(user_id): Path<Uuid>,
) -> Result<Json<MessageResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    if user_id == auth_user.id {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Tidak dapat menghapus akun yang sedang digunakan",
        ));
    }

    let role = sqlx::query_scalar::<_, Option<String>>(
        "SELECT role FROM users WHERE id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data pengguna",
        )
    })?
    .flatten();

    let role = role.ok_or_else(|| {
        api_error(StatusCode::NOT_FOUND, "Akun tidak ditemukan")
    })?;

    if role != "admin" && role != "proctor" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Hanya akun admin atau proktor yang dapat dihapus",
        ));
    }

    let deleted = sqlx::query(
        r#"
        DELETE FROM users
        WHERE id = $1
          AND role IN ('admin', 'proctor')
        "#,
    )
    .bind(user_id)
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menghapus akun",
        )
    })?;

    if deleted.rows_affected() == 0 {
        return Err(api_error(StatusCode::NOT_FOUND, "Akun tidak ditemukan"));
    }

    Ok(Json(MessageResponse {
        status: "ok",
        message: "Akun berhasil dihapus",
    }))
}

const EXCEL_IMPORT_PLACEHOLDER_HTML: &str =
    "<p><em>Naskah soal diunggah melalui file Word.</em></p>";

#[derive(Debug, Deserialize)]
pub struct ExcelImportExamRow {
    pub kode_mapel: String,
    pub nama_mapel: String,
    pub kategori: Option<String>,
    pub target_jurusan: Option<String>,
    pub durasi_menit: i32,
    #[serde(default)]
    pub waktu_mulai: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub struct ExcelImportStudentRow {
    pub nisn: String,
    pub username: String,
    pub password: String,
    pub nama_lengkap: String,
    pub kelas: Option<String>,
    pub jurusan: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ExcelImportAnswerKeyRow {
    pub kode_mapel: String,
    pub nomor_soal: i32,
    pub tipe_soal: String,
    pub kunci_jawaban: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ExcelImportPayload {
    pub exams: Vec<ExcelImportExamRow>,
    pub students: Vec<ExcelImportStudentRow>,
    pub answer_keys: Vec<ExcelImportAnswerKeyRow>,
    /// Hanya dipakai untuk mapel baru; mapel yang sudah ada tidak diubah.
    pub shuffle_questions: Option<bool>,
    pub shuffle_options: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct ExcelImportSummary {
    pub exams_saved: i64,
    pub students_saved: i64,
    pub answer_keys_saved: i64,
}

#[derive(Debug, Deserialize)]
pub struct WordImportQuestionItem {
    pub question_number: i32,
    pub question_type: Option<String>,
    pub content_html: String,
    pub option_a: Option<String>,
    pub option_b: Option<String>,
    pub option_c: Option<String>,
    pub option_d: Option<String>,
    pub option_e: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WordImportPayload {
    pub exam_code: String,
    pub questions: Vec<WordImportQuestionItem>,
}

#[derive(Debug, Serialize)]
pub struct WordImportSummary {
    pub exam_code: String,
    pub updated_count: i64,
    pub inserted_count: i64,
}

fn normalize_exam_code(value: &str) -> Result<String, ApiError> {
    let code = value.trim();
    if code.is_empty() || code.len() > 30 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Kode mapel tidak valid",
        ));
    }
    Ok(code.to_string())
}

fn parse_exam_category(category: Option<&str>) -> Result<(String, Option<String>), ApiError> {
    let category = category
        .unwrap_or("normatif")
        .trim()
        .to_ascii_lowercase();
    if category != "normatif" && category != "produktif" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Kategori mapel harus normatif atau produktif",
        ));
    }
    Ok((category, None))
}

fn parse_category_with_major(
    category: Option<&str>,
    target: Option<&str>,
) -> Result<(String, Option<String>), ApiError> {
    let (category, _) = parse_exam_category(category)?;
    let mut target_major = optional_trimmed(target.map(|s| s.to_string()))
        .map(|major| major.to_ascii_uppercase());

    if let Some(major) = target_major.as_deref() {
        if major != "APT" && major != "TKJ" && major != "RPL" {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Target jurusan harus APT, TKJ, atau RPL",
            ));
        }
    }

    if category == "produktif" && target_major.is_none() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Mapel produktif wajib memiliki target jurusan",
        ));
    }

    if category == "normatif" {
        target_major = None;
    }

    Ok((category, target_major))
}

async fn resolve_exam_id_by_code(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    exam_code: &str,
) -> Result<Option<Uuid>, sqlx::Error> {
    sqlx::query_scalar::<_, Uuid>(
        r#"
        SELECT id
        FROM exams
        WHERE exam_code = $1
        "#,
    )
    .bind(exam_code)
    .fetch_optional(executor)
    .await
}

async fn upsert_exam_from_import(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    pool: &sqlx::PgPool,
    row: &ExcelImportExamRow,
    (shuffle_questions, shuffle_options): (bool, bool),
) -> Result<Uuid, ApiError> {
    let exam_code = normalize_exam_code(&row.kode_mapel)?;
    let nama = row.nama_mapel.trim();
    if nama.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Nama mapel wajib diisi",
        ));
    }
    if row.durasi_menit <= 0 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Durasi menit harus lebih besar dari 0",
        ));
    }

    let (category, target_major) =
        parse_category_with_major(row.kategori.as_deref(), row.target_jurusan.as_deref())?;

    if let Some(existing_id) = resolve_exam_id_by_code(&mut **tx, &exam_code)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memeriksa kode mapel",
            )
        })?
    {
        if let Some(start_time) = row.waktu_mulai {
            let end_time = start_time + Duration::minutes(i64::from(row.durasi_menit));
            sqlx::query(
                r#"
                UPDATE exams
                SET title = $1,
                    subject = $1,
                    duration_minutes = $2,
                    category = $3,
                    target_major = $4,
                    start_time = $5,
                    end_time = $6
                WHERE id = $7
                "#,
            )
            .bind(nama)
            .bind(row.durasi_menit)
            .bind(&category)
            .bind(&target_major)
            .bind(start_time)
            .bind(end_time)
            .bind(existing_id)
            .execute(&mut **tx)
            .await
            .map_err(|_| {
                api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Gagal memperbarui data mapel",
                )
            })?;
        } else {
            sqlx::query(
                r#"
                UPDATE exams
                SET title = $1,
                    subject = $1,
                    duration_minutes = $2,
                    category = $3,
                    target_major = $4
                WHERE id = $5
                "#,
            )
            .bind(nama)
            .bind(row.durasi_menit)
            .bind(&category)
            .bind(&target_major)
            .bind(existing_id)
            .execute(&mut **tx)
            .await
            .map_err(|_| {
                api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Gagal memperbarui data mapel",
                )
            })?;
        }

        return Ok(existing_id);
    }

    let start_time = row.waktu_mulai.unwrap_or_else(Utc::now);
    let end_time = start_time + Duration::minutes(i64::from(row.durasi_menit));
    let exam_token = generate_exam_token();
    let supervisor_code = allocate_supervisor_code(pool, nama, target_major.as_deref()).await?;

    let exam_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO exams (
            exam_code, title, subject, description, duration_minutes,
            start_time, end_time, exam_token, category, target_major, supervisor_code,
            shuffle_questions, shuffle_options
        )
        VALUES ($1, $2, $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING id
        "#,
    )
    .bind(&exam_code)
    .bind(nama)
    .bind(row.durasi_menit)
    .bind(start_time)
    .bind(end_time)
    .bind(&exam_token)
    .bind(&category)
    .bind(&target_major)
    .bind(&supervisor_code)
    .bind(shuffle_questions)
    .bind(shuffle_options)
    .fetch_one(&mut **tx)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyimpan data mapel",
        )
    })?;

    Ok(exam_id)
}

pub async fn import_excel_data(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<ExcelImportPayload>,
) -> Result<Json<ExcelImportSummary>, ApiError> {
    ensure_proctor(&auth_user)?;

    if payload.exams.is_empty()
        && payload.students.is_empty()
        && payload.answer_keys.is_empty()
    {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Data impor Excel kosong",
        ));
    }

    let mut tx = state.db.begin().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memulai transaksi impor Excel",
        )
    })?;

    let mut exam_ids: HashMap<String, Uuid> = HashMap::new();
    let mut cache_exam_ids: HashSet<Uuid> = HashSet::new();
    let mut exams_saved: i64 = 0;

    for row in &payload.exams {
        let code = normalize_exam_code(&row.kode_mapel)?;
        let shuffle = (
            payload.shuffle_questions.unwrap_or(true),
            payload.shuffle_options.unwrap_or(true),
        );
        let exam_id = upsert_exam_from_import(&mut tx, &state.db, row, shuffle).await?;
        exam_ids.insert(code, exam_id);
        cache_exam_ids.insert(exam_id);
        exams_saved += 1;
    }

    let mut students_saved: i64 = 0;
    for row in &payload.students {
        let username = row.username.trim();
        let nisn = row.nisn.trim();
        let full_name = row.nama_lengkap.trim();
        if username.is_empty() || nisn.is_empty() || full_name.is_empty() {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "NISN, username, dan nama lengkap siswa wajib diisi",
            ));
        }
        if row.password.len() < 6 {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Password siswa minimal 6 karakter",
            ));
        }

        let class_name = optional_trimmed(row.kelas.clone());
        let major = optional_trimmed(row.jurusan.clone()).map(|m| m.to_ascii_uppercase());
        if let Some(m) = major.as_deref() {
            if m != "APT" && m != "TKJ" && m != "RPL" {
                return Err(api_error(
                    StatusCode::BAD_REQUEST,
                    "Jurusan siswa harus APT, TKJ, atau RPL",
                ));
            }
        }

        let password_hash = hash_student_password(&row.password).await?;

        sqlx::query(
            r#"
            INSERT INTO users (
                nisn, username, full_name, class_name, major, password_hash, plain_password, role
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'student')
            ON CONFLICT (username) DO UPDATE SET
                nisn = EXCLUDED.nisn,
                full_name = EXCLUDED.full_name,
                class_name = EXCLUDED.class_name,
                major = EXCLUDED.major,
                password_hash = EXCLUDED.password_hash,
                plain_password = EXCLUDED.plain_password
            "#,
        )
        .bind(nisn)
        .bind(username)
        .bind(full_name)
        .bind(&class_name)
        .bind(&major)
        .bind(&password_hash)
        .bind(row.password.trim())
        .execute(&mut *tx)
        .await
        .map_err(|err| {
            if let sqlx::Error::Database(db_err) = &err {
                if db_err.code().as_deref() == Some("23505") {
                    return api_error(
                        StatusCode::CONFLICT,
                        "NISN atau username siswa sudah digunakan",
                    );
                }
            }
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menyimpan data siswa",
            )
        })?;

        students_saved += 1;
    }

    let mut answer_keys_saved: i64 = 0;
    for row in &payload.answer_keys {
        let code = normalize_exam_code(&row.kode_mapel)?;
        let exam_id = if let Some(id) = exam_ids.get(&code) {
            *id
        } else if let Some(id) = resolve_exam_id_by_code(&mut *tx, &code)
            .await
            .map_err(|_| {
                api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Gagal mencari mapel untuk kunci jawaban",
                )
            })? {
            id
        } else {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Kode mapel pada kunci jawaban tidak ditemukan di sheet MAPEL",
            ));
        };
        cache_exam_ids.insert(exam_id);

        if row.nomor_soal <= 0 {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Nomor soal pada kunci jawaban tidak valid",
            ));
        }

        let question_type = row.tipe_soal.trim().to_ascii_lowercase();
        if question_type != "multiple_choice" && question_type != "essay" {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Tipe soal kunci jawaban harus multiple_choice atau essay",
            ));
        }

        let correct_answer =
            optional_trimmed(row.kunci_jawaban.clone()).map(|answer| answer.to_ascii_uppercase());
        if question_type == "multiple_choice" {
            match correct_answer.as_deref() {
                Some("A" | "B" | "C" | "D" | "E") => {}
                _ => {
                    return Err(api_error(
                        StatusCode::BAD_REQUEST,
                        "Kunci pilihan ganda harus A, B, C, D, atau E",
                    ));
                }
            }
        }

        sqlx::query(
            r#"
            INSERT INTO questions (
                exam_id, question_number, question_type, content_html, correct_answer
            )
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (exam_id, question_number) DO UPDATE SET
                question_type = EXCLUDED.question_type,
                correct_answer = EXCLUDED.correct_answer
            "#,
        )
        .bind(exam_id)
        .bind(row.nomor_soal)
        .bind(&question_type)
        .bind(EXCEL_IMPORT_PLACEHOLDER_HTML)
        .bind(&correct_answer)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menyimpan kunci jawaban",
            )
        })?;

        answer_keys_saved += 1;
    }

    tx.commit().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyelesaikan impor Excel",
        )
    })?;

    state.invalidate_exam_questions_many(cache_exam_ids).await;

    Ok(Json(ExcelImportSummary {
        exams_saved,
        students_saved,
        answer_keys_saved,
    }))
}

pub async fn import_word_questions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<WordImportPayload>,
) -> Result<Json<WordImportSummary>, ApiError> {
    ensure_proctor(&auth_user)?;

    let exam_code = normalize_exam_code(&payload.exam_code)?;
    if payload.questions.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Daftar soal Word kosong",
        ));
    }

    let exam_id = resolve_exam_id_by_code(&state.db, &exam_code)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal mencari kode mapel",
            )
        })?
        .ok_or_else(|| {
            api_error(
                StatusCode::NOT_FOUND,
                "Kode mapel dari Word tidak ditemukan. Upload file Excel terlebih dahulu.",
            )
        })?;

    let mut updated_count: i64 = 0;
    let mut inserted_count: i64 = 0;

    let mut tx = state.db.begin().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memulai transaksi impor Word",
        )
    })?;

    for item in &payload.questions {
        if item.question_number <= 0 {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Nomor soal tidak valid",
            ));
        }

        let content_html = persist_html_images(item.content_html.trim().to_string()).await?;
        if content_html.is_empty() {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Konten soal tidak boleh kosong",
            ));
        }

        let question_type = item
            .question_type
            .as_deref()
            .unwrap_or("multiple_choice")
            .trim()
            .to_ascii_lowercase();
        if question_type != "multiple_choice" && question_type != "essay" {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Tipe soal Word harus multiple_choice atau essay",
            ));
        }

        let is_essay = question_type == "essay";
        let option_a = if is_essay {
            None
        } else {
            persist_optional_images(optional_trimmed(item.option_a.clone())).await?
        };
        let option_b = if is_essay {
            None
        } else {
            persist_optional_images(optional_trimmed(item.option_b.clone())).await?
        };
        let option_c = if is_essay {
            None
        } else {
            persist_optional_images(optional_trimmed(item.option_c.clone())).await?
        };
        let option_d = if is_essay {
            None
        } else {
            persist_optional_images(optional_trimmed(item.option_d.clone())).await?
        };
        let option_e = if is_essay {
            None
        } else {
            persist_optional_images(optional_trimmed(item.option_e.clone())).await?
        };

        let updated = sqlx::query(
            r#"
            UPDATE questions
            SET content_html = $3,
                question_type = $4,
                option_a = $5,
                option_b = $6,
                option_c = $7,
                option_d = $8,
                option_e = $9
            WHERE exam_id = $1
              AND question_number = $2
            "#,
        )
        .bind(exam_id)
        .bind(item.question_number)
        .bind(&content_html)
        .bind(&question_type)
        .bind(&option_a)
        .bind(&option_b)
        .bind(&option_c)
        .bind(&option_d)
        .bind(&option_e)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memperbarui soal dari Word",
            )
        })?;

        if updated.rows_affected() > 0 {
            updated_count += 1;
            continue;
        }

        sqlx::query(
            r#"
            INSERT INTO questions (
                exam_id, question_number, question_type, content_html,
                option_a, option_b, option_c, option_d, option_e
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            "#,
        )
        .bind(exam_id)
        .bind(item.question_number)
        .bind(&question_type)
        .bind(&content_html)
        .bind(&option_a)
        .bind(&option_b)
        .bind(&option_c)
        .bind(&option_d)
        .bind(&option_e)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menambahkan soal dari Word",
            )
        })?;

        inserted_count += 1;
    }

    tx.commit().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyelesaikan impor Word",
        )
    })?;

    state.invalidate_exam_questions(exam_id).await;

    Ok(Json(WordImportSummary {
        exam_code,
        updated_count,
        inserted_count,
    }))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ExamSummaryResponse {
    pub id: Uuid,
    pub exam_code: Option<String>,
    pub title: String,
    pub target_major: Option<String>,
    pub supervisor_code: Option<String>,
    pub duration_minutes: i32,
    pub shuffle_questions: bool,
    pub shuffle_options: bool,
    pub is_active: bool,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub question_count: i64,
    pub student_count: i64,
    pub in_progress_count: i64,
    pub finished_count: i64,
    pub not_started_count: i64,
}

#[derive(Debug, Serialize)]
pub struct DeleteExamResponse {
    pub deleted_exam_id: Uuid,
    pub deleted_questions: u64,
    pub deleted_sessions: u64,
    pub deleted_students: u64,
}

#[derive(Debug, sqlx::FromRow)]
struct ExamSummaryCountsRow {
    id: Uuid,
    exam_code: Option<String>,
    title: String,
    target_major: Option<String>,
    supervisor_code: Option<String>,
    duration_minutes: i32,
    shuffle_questions: bool,
    shuffle_options: bool,
    is_active: bool,
    start_time: DateTime<Utc>,
    end_time: DateTime<Utc>,
    question_count: i64,
    student_count: i64,
    in_progress_count: i64,
    finished_count: i64,
}

pub async fn list_exams_summary(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<Vec<ExamSummaryResponse>>, ApiError> {
    ensure_proctor(&auth_user)?;

    let rows = sqlx::query_as::<_, ExamSummaryCountsRow>(
        r#"
        SELECT
            e.id,
            e.exam_code,
            e.title,
            e.target_major,
            e.supervisor_code,
            e.duration_minutes,
            e.shuffle_questions,
            e.shuffle_options,
            e.is_active,
            e.start_time,
            e.end_time,
            COALESCE(q.question_count, 0) AS question_count,
            CASE
                WHEN e.target_major IS NOT NULL AND BTRIM(e.target_major) <> '' THEN (
                    SELECT COUNT(*)::bigint
                    FROM users u
                    WHERE u.role = 'student'
                      AND u.major = e.target_major
                )
                ELSE (
                    SELECT COUNT(*)::bigint
                    FROM users u
                    WHERE u.role = 'student'
                )
            END AS student_count,
            COALESCE(sess.in_progress_count, 0) AS in_progress_count,
            COALESCE(sess.finished_count, 0) AS finished_count
        FROM exams e
        LEFT JOIN (
            SELECT exam_id, COUNT(*)::bigint AS question_count
            FROM questions
            GROUP BY exam_id
        ) q ON q.exam_id = e.id
        LEFT JOIN (
            SELECT
                exam_id,
                COUNT(*) FILTER (
                    WHERE status IN ('ongoing', 'in_progress')
                )::bigint AS in_progress_count,
                COUNT(*) FILTER (
                    WHERE status IN ('finished', 'completed')
                )::bigint AS finished_count
            FROM exam_sessions
            GROUP BY exam_id
        ) sess ON sess.exam_id = e.id
        ORDER BY e.title ASC, e.created_at DESC
        "#,
    )
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil ringkasan mapel",
        )
    })?;

    let summaries = rows
        .into_iter()
        .map(|row| {
            let not_started_count = (row.student_count
                - row.in_progress_count
                - row.finished_count)
                .max(0);
            ExamSummaryResponse {
                id: row.id,
                exam_code: row.exam_code,
                title: row.title,
                target_major: row.target_major,
                supervisor_code: row.supervisor_code,
                duration_minutes: row.duration_minutes,
                shuffle_questions: row.shuffle_questions,
                shuffle_options: row.shuffle_options,
                is_active: row.is_active,
                start_time: row.start_time,
                end_time: row.end_time,
                question_count: row.question_count,
                student_count: row.student_count,
                in_progress_count: row.in_progress_count,
                finished_count: row.finished_count,
                not_started_count,
            }
        })
        .collect();

    Ok(Json(summaries))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ExamDetailQuestionResponse {
    pub id: Uuid,
    pub question_number: i32,
    pub question_type: String,
    pub content_html: String,
    pub option_a: Option<String>,
    pub option_b: Option<String>,
    pub option_c: Option<String>,
    pub option_d: Option<String>,
    pub option_e: Option<String>,
    pub correct_answer: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ExamDetailResponse {
    pub id: Uuid,
    pub exam_code: Option<String>,
    pub title: String,
    pub target_major: Option<String>,
    pub duration_minutes: i32,
    pub is_active: bool,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub shuffle_questions: bool,
    pub shuffle_options: bool,
    pub questions: Vec<ExamDetailQuestionResponse>,
}

pub async fn get_exam_detail(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
) -> Result<Json<ExamDetailResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let exam = sqlx::query_as::<_, (
        Uuid,
        Option<String>,
        String,
        Option<String>,
        i32,
        bool,
        DateTime<Utc>,
        DateTime<Utc>,
    )>(
        r#"
        SELECT id, exam_code, title, target_major, duration_minutes, is_active, start_time, end_time
        FROM exams
        WHERE id = $1
        "#,
    )
    .bind(exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data mapel",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Mapel tidak ditemukan"))?;

    let (shuffle_questions, shuffle_options) = sqlx::query_as::<_, (bool, bool)>(
        "SELECT shuffle_questions, shuffle_options FROM exams WHERE id = $1",
    )
    .bind(exam_id)
    .fetch_one(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil pengaturan acak mapel",
        )
    })?;

    let questions = sqlx::query_as::<_, ExamDetailQuestionResponse>(
        r#"
        SELECT
            id,
            question_number,
            question_type,
            content_html,
            option_a,
            option_b,
            option_c,
            option_d,
            option_e,
            correct_answer
        FROM questions
        WHERE exam_id = $1
        ORDER BY question_number ASC
        "#,
    )
    .bind(exam_id)
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil daftar soal",
        )
    })?;

    Ok(Json(ExamDetailResponse {
        id: exam.0,
        exam_code: exam.1,
        title: exam.2,
        target_major: exam.3,
        duration_minutes: exam.4,
        is_active: exam.5,
        start_time: exam.6,
        end_time: exam.7,
        shuffle_questions,
        shuffle_options,
        questions,
    }))
}

#[derive(Debug, Deserialize)]
pub struct UpdateExamRequest {
    pub title: String,
    pub target_major: Option<String>,
    pub duration_minutes: i32,
    pub start_time: DateTime<Utc>,
    #[serde(default)]
    #[allow(dead_code)]
    pub end_time: Option<DateTime<Utc>>,
    pub shuffle_questions: Option<bool>,
    pub shuffle_options: Option<bool>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct UpdateExamResponse {
    pub shuffle_questions: bool,
    pub shuffle_options: bool,
    pub id: Uuid,
    pub title: String,
    pub target_major: Option<String>,
    pub duration_minutes: i32,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
}

pub async fn update_exam(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
    Json(payload): Json<UpdateExamRequest>,
) -> Result<Json<UpdateExamResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let title = payload.title.trim().to_string();
    if title.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Nama mapel wajib diisi",
        ));
    }
    if payload.duration_minutes <= 0 {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Durasi ujian harus lebih besar dari 0 menit",
        ));
    }

    let target_major = optional_trimmed(payload.target_major).map(|major| major.to_ascii_uppercase());

    let end_time = payload.start_time + Duration::minutes(i64::from(payload.duration_minutes));
    if end_time <= payload.start_time {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Waktu selesai ujian tidak valid",
        ));
    }

    let updated = sqlx::query_as::<_, UpdateExamResponse>(
        r#"
        UPDATE exams
        SET title = $1,
            subject = $1,
            target_major = $2,
            duration_minutes = $3,
            start_time = $4,
            end_time = $5,
            shuffle_questions = COALESCE($7, shuffle_questions),
            shuffle_options = COALESCE($8, shuffle_options)
        WHERE id = $6
        RETURNING id, title, target_major, duration_minutes, start_time, end_time,
                  shuffle_questions, shuffle_options
        "#,
    )
    .bind(&title)
    .bind(&target_major)
    .bind(payload.duration_minutes)
    .bind(payload.start_time)
    .bind(end_time)
    .bind(exam_id)
    .bind(payload.shuffle_questions)
    .bind(payload.shuffle_options)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memperbarui mapel",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Mapel tidak ditemukan"))?;

    Ok(Json(updated))
}

#[derive(Debug, Deserialize)]
pub struct UpdateExamShuffleRequest {
    pub shuffle_questions: Option<bool>,
    pub shuffle_options: Option<bool>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ExamShuffleResponse {
    pub shuffle_questions: bool,
    pub shuffle_options: bool,
}

/// Mengubah pengacakan saja, tanpa menyentuh jadwal atau data mapel lain.
pub async fn update_exam_shuffle(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
    Json(payload): Json<UpdateExamShuffleRequest>,
) -> Result<Json<ExamShuffleResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let updated = sqlx::query_as::<_, ExamShuffleResponse>(
        r#"
        UPDATE exams
        SET shuffle_questions = COALESCE($2, shuffle_questions),
            shuffle_options = COALESCE($3, shuffle_options)
        WHERE id = $1
        RETURNING shuffle_questions, shuffle_options
        "#,
    )
    .bind(exam_id)
    .bind(payload.shuffle_questions)
    .bind(payload.shuffle_options)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyimpan pengaturan acak",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Mapel tidak ditemukan"))?;

    Ok(Json(updated))
}

#[derive(Debug, Deserialize)]
pub struct UpdateQuestionRequest {
    pub question_type: String,
    pub content_html: String,
    pub option_a: Option<String>,
    pub option_b: Option<String>,
    pub option_c: Option<String>,
    pub option_d: Option<String>,
    pub option_e: Option<String>,
    pub correct_answer: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct UpdateQuestionResponse {
    pub id: Uuid,
    pub question_number: i32,
    pub question_type: String,
}

fn normalize_question_update(payload: UpdateQuestionRequest) -> Result<NormalizedQuestion, ApiError> {
    let question_type = payload.question_type.trim().to_ascii_lowercase();
    if question_type != "multiple_choice" && question_type != "essay" {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Tipe soal harus multiple_choice atau essay",
        ));
    }

    let content_html = payload.content_html.trim().to_string();
    if content_html.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Konten soal tidak boleh kosong",
        ));
    }

    let correct_answer = if question_type == "essay" {
        optional_trimmed(payload.correct_answer)
    } else {
        optional_trimmed(payload.correct_answer).map(|answer| answer.to_ascii_uppercase())
    };

    let (option_a, option_b, option_c, option_d, option_e) = if question_type == "essay" {
        (None, None, None, None, None)
    } else {
        (
            optional_trimmed(payload.option_a),
            optional_trimmed(payload.option_b),
            optional_trimmed(payload.option_c),
            optional_trimmed(payload.option_d),
            optional_trimmed(payload.option_e),
        )
    };

    if question_type == "multiple_choice" {
        match correct_answer.as_deref() {
            Some("A" | "B" | "C" | "D" | "E") => {}
            _ => {
                return Err(api_error(
                    StatusCode::BAD_REQUEST,
                    "Kunci jawaban pilihan ganda harus A, B, C, D, atau E",
                ));
            }
        }
    }

    Ok(NormalizedQuestion {
        question_number: 0,
        question_type,
        content_html,
        image_url: None,
        option_a,
        option_b,
        option_c,
        option_d,
        option_e,
        correct_answer,
    })
}

pub async fn update_exam_question(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((exam_id, question_id)): Path<(Uuid, Uuid)>,
    Json(payload): Json<UpdateQuestionRequest>,
) -> Result<Json<UpdateQuestionResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let question = persist_normalized_question_images(normalize_question_update(payload)?).await?;

    let updated = sqlx::query_as::<_, (Uuid, i32)>(
        r#"
        UPDATE questions
        SET question_type = $1,
            content_html = $2,
            option_a = $3,
            option_b = $4,
            option_c = $5,
            option_d = $6,
            option_e = $7,
            correct_answer = $8
        WHERE id = $9
          AND exam_id = $10
        RETURNING id, question_number
        "#,
    )
    .bind(&question.question_type)
    .bind(&question.content_html)
    .bind(&question.option_a)
    .bind(&question.option_b)
    .bind(&question.option_c)
    .bind(&question.option_d)
    .bind(&question.option_e)
    .bind(&question.correct_answer)
    .bind(question_id)
    .bind(exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memperbarui soal",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Soal tidak ditemukan pada mapel ini"))?;

    state.invalidate_exam_questions(exam_id).await;

    Ok(Json(UpdateQuestionResponse {
        id: updated.0,
        question_number: updated.1,
        question_type: question.question_type,
    }))
}

pub async fn delete_exam(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(exam_id): Path<Uuid>,
) -> Result<Json<DeleteExamResponse>, ApiError> {
    ensure_proctor(&auth_user)?;

    let exam_meta = sqlx::query_as::<_, (Option<String>,)>(
        r#"
        SELECT target_major
        FROM exams
        WHERE id = $1
        "#,
    )
    .bind(exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memeriksa mapel",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Mapel tidak ditemukan"))?;

    let target_major = exam_meta.0;

    let mut tx = state.db.begin().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memulai transaksi penghapusan mapel",
        )
    })?;

    let session_user_ids = sqlx::query_scalar::<_, Uuid>(
        r#"
        SELECT DISTINCT user_id
        FROM exam_sessions
        WHERE exam_id = $1
        "#,
    )
    .bind(exam_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil peserta mapel",
        )
    })?;

    sqlx::query(
        r#"
        DELETE FROM student_answers
        WHERE session_id IN (
            SELECT id FROM exam_sessions WHERE exam_id = $1
        )
        "#,
    )
    .bind(exam_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menghapus jawaban siswa",
        )
    })?;

    let deleted_sessions = sqlx::query("DELETE FROM exam_sessions WHERE exam_id = $1")
        .bind(exam_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menghapus sesi ujian",
            )
        })?;

    let deleted_questions = sqlx::query("DELETE FROM questions WHERE exam_id = $1")
        .bind(exam_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menghapus soal mapel",
            )
        })?;

    let deleted_exam = sqlx::query("DELETE FROM exams WHERE id = $1")
        .bind(exam_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menghapus mapel",
            )
        })?;

    if deleted_exam.rows_affected() == 0 {
        let _ = tx.rollback().await;
        return Err(api_error(StatusCode::NOT_FOUND, "Mapel tidak ditemukan"));
    }

    let other_exams_same_major = if let Some(major) = target_major.as_deref().filter(|m| !m.trim().is_empty()) {
        sqlx::query_scalar::<_, i64>(
            r#"
            SELECT COUNT(*)::bigint
            FROM exams
            WHERE target_major = $1
            "#,
        )
        .bind(major)
        .fetch_one(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memeriksa mapel jurusan lain",
            )
        })?
    } else {
        0
    };

    let mut deleted_students: u64 = 0;
    let major_still_used = other_exams_same_major > 0;

    for user_id in session_user_ids {
        let should_delete = sqlx::query_scalar::<_, bool>(
            r#"
            SELECT NOT EXISTS (
                SELECT 1 FROM exam_sessions es WHERE es.user_id = $1
            )
            AND EXISTS (
                SELECT 1 FROM users u
                WHERE u.id = $1 AND u.role = 'student'
            )
            "#,
        )
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memeriksa sesi siswa lain",
            )
        })?;

        if !should_delete {
            continue;
        }

        if major_still_used {
            continue;
        }

        let removed = sqlx::query(
            r#"
            DELETE FROM users
            WHERE id = $1
              AND role = 'student'
            "#,
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menghapus akun siswa",
            )
        })?;

        deleted_students += removed.rows_affected();
    }

    tx.commit().await.map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyelesaikan penghapusan mapel",
        )
    })?;

    state.invalidate_exam_questions(exam_id).await;

    Ok(Json(DeleteExamResponse {
        deleted_exam_id: exam_id,
        deleted_questions: deleted_questions.rows_affected(),
        deleted_sessions: deleted_sessions.rows_affected(),
        deleted_students,
    }))
}
