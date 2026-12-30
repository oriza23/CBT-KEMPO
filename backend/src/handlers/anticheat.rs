//! Keamanan ujian (anti-cheat): pencatatan pelanggaran, kunci sesi, dan buka kunci.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::middleware::{AuthSupervisor, AuthUser};
use crate::models::AppState;

pub const DEFAULT_MAX_VIOLATIONS: i32 = 3;
const MAX_REASON_CHARS: usize = 200;
/// Kejadian beruntun dalam jendela ini (mis. keluar fullscreen + pindah tab sekaligus) dihitung sekali.
const DUPLICATE_WINDOW_MILLIS: i32 = 1500;

#[derive(Debug, Serialize)]
pub struct ErrorResponse {
    status: &'static str,
    message: &'static str,
}

type ApiError = (StatusCode, Json<ErrorResponse>);

fn api_error(status: StatusCode, message: &'static str) -> ApiError {
    (
        status,
        Json(ErrorResponse {
            status: "error",
            message,
        }),
    )
}

fn db_error(message: &'static str) -> impl FnOnce(sqlx::Error) -> ApiError {
    move |_| api_error(StatusCode::INTERNAL_SERVER_ERROR, message)
}

/// Menyiapkan kolom & pengaturan anti-cheat (aman dijalankan berulang, sama dengan migrasi 014).
pub async fn ensure_anti_cheat_schema(pool: &sqlx::PgPool) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        ALTER TABLE exam_sessions
            ADD COLUMN IF NOT EXISTS violation_count INT NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS last_violation_reason TEXT,
            ADD COLUMN IF NOT EXISTS last_violation_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS unlock_count INT NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS total_violations INT NOT NULL DEFAULT 0
        "#,
    )
    .execute(pool)
    .await?;
    sqlx::query(
        "UPDATE exam_sessions SET total_violations = violation_count WHERE total_violations < violation_count",
    )
    .execute(pool)
    .await?;
    sqlx::query(
        r#"
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('max_violations', '3', NOW())
        ON CONFLICT (key) DO NOTHING
        "#,
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Batas pelanggaran dari `app_settings.max_violations` (1–100, default 3).
pub async fn load_max_violations(pool: &sqlx::PgPool) -> i32 {
    sqlx::query_scalar::<_, String>("SELECT value FROM app_settings WHERE key = 'max_violations'")
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .and_then(|value| value.trim().parse::<i32>().ok())
        .filter(|value| (1..=100).contains(value))
        .unwrap_or(DEFAULT_MAX_VIOLATIONS)
}

#[derive(Debug, Deserialize)]
pub struct ViolationRequest {
    pub reason: String,
}

#[derive(Debug, Serialize)]
pub struct ViolationStateResponse {
    pub violation_count: i32,
    pub max_violations: i32,
    pub is_locked: bool,
    pub session_status: String,
}

/// Pencatatan pelanggaran hanya berlaku bagi siswa; kepemilikan sesi diperiksa di query.
fn ensure_student(auth_user: &AuthUser) -> Result<(), ApiError> {
    if auth_user.role != "student" {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Akses hanya untuk siswa",
        ));
    }
    Ok(())
}

async fn load_owned_state(
    pool: &sqlx::PgPool,
    session_id: Uuid,
    user_id: Uuid,
) -> Result<(i32, bool, String), ApiError> {
    sqlx::query_as::<_, (i32, bool, String)>(
        "SELECT violation_count, is_locked, status FROM exam_sessions WHERE id = $1 AND user_id = $2",
    )
    .bind(session_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(db_error("Gagal mengambil sesi ujian"))?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Sesi ujian tidak ditemukan"))
}

/// `GET /student/exam/{session_id}/status` — dipakai layar terkunci untuk menunggu dibuka.
pub async fn violation_status(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<Uuid>,
) -> Result<Json<ViolationStateResponse>, ApiError> {
    ensure_student(&auth_user)?;
    let (violation_count, is_locked, session_status) =
        load_owned_state(&state.db, session_id, auth_user.id).await?;
    Ok(Json(ViolationStateResponse {
        violation_count,
        max_violations: load_max_violations(&state.db).await,
        is_locked,
        session_status,
    }))
}

/// `POST /student/exam/{session_id}/violation`
pub async fn record_violation(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<Uuid>,
    Json(payload): Json<ViolationRequest>,
) -> Result<Json<ViolationStateResponse>, ApiError> {
    ensure_student(&auth_user)?;
    let reason: String = payload.reason.trim().chars().take(MAX_REASON_CHARS).collect();
    if reason.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Alasan pelanggaran wajib diisi",
        ));
    }
    let max_violations = load_max_violations(&state.db).await;

    // Satu UPDATE atomik: aman bila beberapa kejadian datang bersamaan.
    sqlx::query(
        r#"
        UPDATE exam_sessions
        SET violation_count = violation_count + 1,
            total_violations = total_violations + 1,
            last_violation_reason = $1,
            last_violation_at = NOW(),
            is_locked = (violation_count + 1) >= $2
        WHERE id = $3
          AND user_id = $4
          AND status = 'ongoing'
          AND is_locked = FALSE
          AND NOW() <= end_time
          AND (
                last_violation_at IS NULL
                OR last_violation_at < NOW() - make_interval(secs => $5::float8 / 1000)
          )
        "#,
    )
    .bind(&reason)
    .bind(max_violations)
    .bind(session_id)
    .bind(auth_user.id)
    .bind(DUPLICATE_WINDOW_MILLIS)
    .execute(&state.db)
    .await
    .map_err(db_error("Gagal mencatat pelanggaran"))?;

    let (violation_count, is_locked, session_status) =
        load_owned_state(&state.db, session_id, auth_user.id).await?;
    Ok(Json(ViolationStateResponse {
        violation_count,
        max_violations,
        is_locked,
        session_status,
    }))
}

#[derive(Debug, Serialize)]
pub struct UnlockResponse {
    pub status: &'static str,
    pub message: &'static str,
}

/// Membuka kunci dan mengembalikan jatah pelanggaran ke 0. Alasan terakhir disimpan sebagai riwayat.
async fn unlock(pool: &sqlx::PgPool, session_id: Uuid) -> Result<Json<UnlockResponse>, ApiError> {
    let updated = sqlx::query(
        r#"
        UPDATE exam_sessions
        SET is_locked = FALSE,
            violation_count = 0,
            last_violation_at = NULL,
            unlock_count = unlock_count + 1
        WHERE id = $1 AND status = 'ongoing' AND is_locked = TRUE
        "#,
    )
    .bind(session_id)
    .execute(pool)
    .await
    .map_err(db_error("Gagal membuka kunci ujian"))?;

    if updated.rows_affected() == 0 {
        return Err(api_error(
            StatusCode::CONFLICT,
            "Sesi ini tidak sedang terkunci",
        ));
    }

    Ok(Json(UnlockResponse {
        status: "ok",
        message: "Kunci ujian berhasil dibuka",
    }))
}

/// `POST /proctor/sessions/{session_id}/unlock`
pub async fn proctor_unlock(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<Uuid>,
) -> Result<Json<UnlockResponse>, ApiError> {
    if auth_user.role != "admin" && auth_user.role != "proctor" {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Akses hanya untuk proktor",
        ));
    }
    unlock(&state.db, session_id).await
}

/// `POST /supervisor/sessions/{session_id}/unlock` — hanya untuk ujian yang diawasi.
pub async fn supervisor_unlock(
    State(state): State<AppState>,
    auth: AuthSupervisor,
    Path(session_id): Path<Uuid>,
) -> Result<Json<UnlockResponse>, ApiError> {
    let allowed = sqlx::query_scalar::<_, Uuid>(
        r#"
        SELECT s.id
        FROM exam_sessions s
        JOIN exams e ON e.id = s.exam_id
        WHERE s.id = $1 AND s.exam_id = $2 AND e.is_active = TRUE
        "#,
    )
    .bind(session_id)
    .bind(auth.exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error("Gagal memeriksa sesi ujian"))?;

    if allowed.is_none() {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Sesi ini tidak termasuk ujian yang sedang diawasi",
        ));
    }
    unlock(&state.db, session_id).await
}
