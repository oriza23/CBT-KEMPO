use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use jsonwebtoken::{encode, EncodingKey, Header};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::handlers::anticheat;
use crate::middleware::{AuthSupervisor, Claims};
use crate::models::AppState;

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

#[derive(Debug, Deserialize)]
pub struct SupervisorLoginRequest {
    pub code: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SupervisorExamInfo {
    pub id: Uuid,
    pub title: String,
    pub subject: String,
    pub target_major: Option<String>,
    pub supervisor_code: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SupervisorLoginResponse {
    pub token: String,
    pub exam: SupervisorExamInfo,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SupervisorStudentRow {
    pub user_id: Uuid,
    pub nisn: Option<String>,
    pub full_name: String,
    pub class_name: Option<String>,
    pub is_logged_in: bool,
    pub session_status: String,
    pub answered_count: i64,
    pub start_time: Option<DateTime<Utc>>,
    pub session_id: Option<Uuid>,
    pub violation_count: i32,
    pub max_violations: i32,
    pub last_violation_reason: Option<String>,
    pub is_locked: bool,
    pub total_violations: i32,
    pub unlock_count: i32,
}

#[derive(Debug, Serialize)]
pub struct SupervisorDashboardResponse {
    pub exam: SupervisorExamInfo,
    pub global_exam_token: String,
    pub question_count: i64,
    pub students: Vec<SupervisorStudentRow>,
}

#[derive(Debug, Serialize)]
pub struct MessageResponse {
    pub status: &'static str,
    pub message: &'static str,
}

#[derive(Debug, sqlx::FromRow)]
struct SupervisorExamRow {
    id: Uuid,
    title: String,
    subject: String,
    target_major: Option<String>,
    supervisor_code: Option<String>,
    is_active: bool,
}

fn create_supervisor_token(exam_id: Uuid, jwt_secret: &str) -> Result<String, ApiError> {
    let exp = (Utc::now() + Duration::hours(24)).timestamp();
    if exp < 0 {
        return Err(api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membuat token pengawas",
        ));
    }

    let claims = Claims {
        sub: exam_id.to_string(),
        role: "supervisor".to_string(),
        exp: exp as usize,
        exam_id: Some(exam_id.to_string()),
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(jwt_secret.as_bytes()),
    )
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membuat token pengawas",
        )
    })
}

async fn fetch_exam_by_id(
    pool: &sqlx::PgPool,
    exam_id: Uuid,
) -> Result<SupervisorExamRow, ApiError> {
    sqlx::query_as::<_, SupervisorExamRow>(
        r#"
        SELECT id, title, subject, target_major, supervisor_code, is_active
        FROM exams
        WHERE id = $1
        "#,
    )
    .bind(exam_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data ujian",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::UNAUTHORIZED, "ID Pengawas tidak valid"))
}

fn exam_info(exam: &SupervisorExamRow) -> SupervisorExamInfo {
    SupervisorExamInfo {
        id: exam.id,
        title: exam.title.clone(),
        subject: exam.subject.clone(),
        target_major: exam.target_major.clone(),
        supervisor_code: exam.supervisor_code.clone(),
    }
}

async fn ensure_exam_active(exam: &SupervisorExamRow) -> Result<(), ApiError> {
    if exam.is_active {
        Ok(())
    } else {
        Err(api_error(
            StatusCode::FORBIDDEN,
            "Ujian sedang tidak aktif. Hubungi proktor untuk mengaktifkan ujian.",
        ))
    }
}

pub async fn login(
    State(state): State<AppState>,
    Json(payload): Json<SupervisorLoginRequest>,
) -> Result<Json<SupervisorLoginResponse>, ApiError> {
    let code = payload.code.trim().to_ascii_lowercase();
    if code.is_empty() {
        return Err(api_error(
            StatusCode::UNAUTHORIZED,
            "ID Pengawas tidak valid",
        ));
    }

    let exam = sqlx::query_as::<_, SupervisorExamRow>(
        r#"
        SELECT id, title, subject, target_major, supervisor_code, is_active
        FROM exams
        WHERE LOWER(supervisor_code) = $1
        "#,
    )
    .bind(&code)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memeriksa ID pengawas",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::UNAUTHORIZED, "ID Pengawas tidak valid"))?;

    ensure_exam_active(&exam).await?;

    let token = create_supervisor_token(exam.id, &state.jwt_secret)?;
    Ok(Json(SupervisorLoginResponse {
        token,
        exam: exam_info(&exam),
    }))
}

pub async fn dashboard(
    State(state): State<AppState>,
    auth: AuthSupervisor,
) -> Result<Json<SupervisorDashboardResponse>, ApiError> {
    let exam = fetch_exam_by_id(&state.db, auth.exam_id).await?;
    ensure_exam_active(&exam).await?;

    let global_exam_token = sqlx::query_scalar::<_, String>(
        "SELECT value FROM app_settings WHERE key = 'global_exam_token'",
    )
    .fetch_optional(&state.db)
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
    })?;

    let question_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM questions WHERE exam_id = $1",
    )
    .bind(exam.id)
    .fetch_one(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menghitung jumlah soal",
        )
    })?;

    let students = sqlx::query_as::<_, SupervisorStudentRow>(
        r#"
        SELECT
            u.id AS user_id,
            u.nisn,
            u.full_name,
            u.class_name,
            u.is_logged_in,
            CASE
                WHEN s.status = 'ongoing' THEN 'ongoing'
                WHEN s.status = 'finished' THEN 'finished'
                ELSE 'belum_mulai'
            END AS session_status,
            COALESCE(a.answered_count, 0) AS answered_count,
            s.start_time,
            s.id AS session_id,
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
    .bind(exam.id)
    .bind(exam.target_major.as_deref())
    .bind(anticheat::load_max_violations(&state.db).await)
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil daftar siswa",
        )
    })?;

    Ok(Json(SupervisorDashboardResponse {
        exam: exam_info(&exam),
        global_exam_token,
        question_count,
        students,
    }))
}

pub async fn reset_login(
    State(state): State<AppState>,
    auth: AuthSupervisor,
    Path(user_id): Path<Uuid>,
) -> Result<Json<MessageResponse>, ApiError> {
    let exam = fetch_exam_by_id(&state.db, auth.exam_id).await?;
    ensure_exam_active(&exam).await?;

    let student = sqlx::query_as::<_, (String, Option<String>)>(
        "SELECT role, major FROM users WHERE id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memeriksa data siswa",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Siswa tidak ditemukan"))?;

    if student.0 != "student" {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Pengawas hanya dapat mereset login siswa",
        ));
    }

    if let Some(target_major) = exam.target_major.as_deref() {
        if student.1.as_deref() != Some(target_major) {
            return Err(api_error(
                StatusCode::FORBIDDEN,
                "Siswa ini tidak termasuk ujian yang sedang diawasi",
            ));
        }
    }

    sqlx::query(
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

    state.forget_active_token(user_id).await;

    Ok(Json(MessageResponse {
        status: "ok",
        message: "Login siswa berhasil direset",
    }))
}
