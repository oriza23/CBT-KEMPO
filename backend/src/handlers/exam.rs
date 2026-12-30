use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Error as SqlxError;
use std::collections::HashMap;
use uuid::Uuid;

use crate::handlers::{anticheat, session_scoring};
use crate::handlers::shuffle::{self, QuestionOption};
use crate::middleware::AuthUser;
use crate::models::{AppState, CachedExamQuestion, Exam, ExamSession, Question, StudentAnswer};

#[derive(Debug, Serialize)]
pub struct ErrorResponse {
    status: &'static str,
    message: &'static str,
}

type ApiError = (StatusCode, Json<ErrorResponse>);

#[derive(Debug, sqlx::FromRow)]
struct ActiveExamRow {
    id: Uuid,
    title: String,
    subject: String,
    description: Option<String>,
    duration_minutes: i32,
    start_time: DateTime<Utc>,
    end_time: DateTime<Utc>,
    is_random_questions: bool,
    is_random_options: bool,
    is_active: bool,
    created_at: DateTime<Utc>,
    session_status: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ActiveExamResponse {
    pub id: Uuid,
    pub title: String,
    pub subject: String,
    pub description: Option<String>,
    pub duration_minutes: i32,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub is_random_questions: bool,
    pub is_random_options: bool,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub session_status: String,
}

#[derive(Debug, Deserialize)]
pub struct StartExamRequest {
    pub exam_id: Uuid,
    pub token: String,
}

#[derive(Debug, Serialize)]
pub struct StartExamResponse {
    pub session_id: Uuid,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub server_time: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct QuestionResponse {
    pub id: Uuid,
    pub question_number: i32,
    pub question_type: String,
    pub content_html: String,
    pub image_url: Option<String>,
    pub option_a: Option<String>,
    pub option_b: Option<String>,
    pub option_c: Option<String>,
    pub option_d: Option<String>,
    pub option_e: Option<String>,
    /// Opsi dalam urutan tampil. `key` adalah huruf asli yang harus disimpan sebagai jawaban.
    /// `option_a`..`option_e` tetap berurutan asli untuk klien lama.
    pub options: Vec<QuestionOption>,
    pub selected_option: Option<String>,
    pub essay_answer: Option<String>,
    pub is_doubtful: bool,
}

#[derive(Debug, Serialize)]
pub struct SessionQuestionsResponse {
    pub session_id: Uuid,
    pub end_time: DateTime<Utc>,
    pub server_time: DateTime<Utc>,
    pub is_locked: bool,
    pub violation_count: i32,
    pub max_violations: i32,
    pub questions: Vec<QuestionResponse>,
}

#[derive(Debug, Deserialize)]
pub struct SaveAnswerRequest {
    pub question_id: Uuid,
    pub selected_option: Option<String>,
    pub essay_answer: Option<String>,
    pub is_doubtful: bool,
}

#[derive(Debug, Serialize)]
pub struct SaveAnswerResponse {
    pub status: &'static str,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct FinishExamResponse {
    pub status: &'static str,
    pub message: &'static str,
}

fn api_error(status: StatusCode, message: &'static str) -> ApiError {
    (
        status,
        Json(ErrorResponse {
            status: "error",
            message,
        }),
    )
}

fn session_response(session: &ExamSession) -> StartExamResponse {
    StartExamResponse {
        session_id: session.id,
        start_time: session.start_time,
        end_time: session.end_time,
        server_time: Utc::now(),
    }
}

fn is_unique_violation(error: &SqlxError) -> bool {
    match error {
        SqlxError::Database(db_error) => db_error.code().as_deref() == Some("23505"),
        _ => false,
    }
}

async fn load_owned_session(
    pool: &sqlx::PgPool,
    session_id: Uuid,
    user_id: Uuid,
) -> Result<ExamSession, ApiError> {
    sqlx::query_as::<_, ExamSession>(
        r#"
        SELECT id, user_id, exam_id, start_time, end_time, finish_time, status, score,
               violation_count, is_locked
        FROM exam_sessions
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(session_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil sesi ujian",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Sesi ujian tidak ditemukan"))
}

fn ensure_ongoing(session: &ExamSession) -> Result<(), ApiError> {
    if session.status != "ongoing" {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Sesi ujian tidak sedang berlangsung",
        ));
    }
    Ok(())
}

fn ensure_unlocked(session: &ExamSession) -> Result<(), ApiError> {
    if session.is_locked {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Ujian terkunci. Hubungi Pengawas/Proktor untuk membuka kunci",
        ));
    }
    Ok(())
}

fn ensure_answer_time(session: &ExamSession) -> Result<(), ApiError> {
    let deadline = session.end_time + Duration::seconds(30);
    if Utc::now() > deadline {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Waktu ujian telah berakhir",
        ));
    }
    Ok(())
}

pub async fn list_active(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<Vec<ActiveExamResponse>>, ApiError> {
    let rows = sqlx::query_as::<_, ActiveExamRow>(
        r#"
        SELECT
            e.id,
            e.title,
            e.subject,
            e.description,
            e.duration_minutes,
            e.start_time,
            e.end_time,
            e.is_random_questions,
            e.is_random_options,
            e.is_active,
            e.created_at,
            s.status AS session_status
        FROM exams e
        LEFT JOIN exam_sessions s
            ON s.exam_id = e.id
           AND s.user_id = $1
        WHERE e.is_active = TRUE
          AND (
                e.target_major IS NULL
                OR e.target_major = (
                    SELECT u.major FROM users u WHERE u.id = $1
                )
          )
        ORDER BY e.start_time ASC
        "#,
    )
    .bind(auth_user.id)
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil daftar ujian aktif",
        )
    })?;

    let exams = rows
        .into_iter()
        .map(|row| ActiveExamResponse {
            id: row.id,
            title: row.title,
            subject: row.subject,
            description: row.description,
            duration_minutes: row.duration_minutes,
            start_time: row.start_time,
            end_time: row.end_time,
            is_random_questions: row.is_random_questions,
            is_random_options: row.is_random_options,
            is_active: row.is_active,
            created_at: row.created_at,
            session_status: row
                .session_status
                .unwrap_or_else(|| "not_started".to_string()),
        })
        .collect();

    Ok(Json(exams))
}

async fn fetch_session(
    pool: &sqlx::PgPool,
    user_id: Uuid,
    exam_id: Uuid,
) -> Result<Option<ExamSession>, ApiError> {
    sqlx::query_as::<_, ExamSession>(
        r#"
        SELECT id, user_id, exam_id, start_time, end_time, finish_time, status, score,
               violation_count, is_locked
        FROM exam_sessions
        WHERE user_id = $1 AND exam_id = $2
        "#,
    )
    .bind(user_id)
    .bind(exam_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil sesi ujian",
        )
    })
}

pub async fn start_exam(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<StartExamRequest>,
) -> Result<Json<StartExamResponse>, ApiError> {
    let submitted_token = payload.token.trim();

    let exam = sqlx::query_as::<_, Exam>(
        r#"
        SELECT id, title, subject, description, duration_minutes, start_time, end_time,
               exam_token, is_random_questions, is_random_options, is_active,
               category, target_major, supervisor_code, created_at
        FROM exams
        WHERE id = $1
        "#,
    )
    .bind(payload.exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data ujian",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Ujian tidak ditemukan atau tidak aktif"))?;

    if !exam.is_active {
        return Err(api_error(
            StatusCode::NOT_FOUND,
            "Ujian tidak ditemukan atau tidak aktif",
        ));
    }

    if let Some(target_major) = exam.target_major.as_deref() {
        let student_major = sqlx::query_scalar::<_, Option<String>>(
            "SELECT major FROM users WHERE id = $1",
        )
        .bind(auth_user.id)
        .fetch_optional(&state.db)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memeriksa jurusan peserta",
            )
        })?
        .flatten();

        if student_major.as_deref() != Some(target_major) {
            return Err(api_error(
                StatusCode::FORBIDDEN,
                "Ujian ini tidak ditujukan untuk jurusan Anda",
            ));
        }
    }

    if let Some(session) = fetch_session(&state.db, auth_user.id, exam.id).await? {
        return match session.status.as_str() {
            "finished" => Err(api_error(
                StatusCode::FORBIDDEN,
                "Anda sudah menyelesaikan ujian ini",
            )),
            "ongoing" => {
                if Utc::now() >= exam.end_time {
                    return Err(api_error(
                        StatusCode::FORBIDDEN,
                        "Waktu ujian sudah berakhir",
                    ));
                }
                Ok(Json(session_response(&session)))
            }
            _ => Err(api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Status sesi ujian tidak dikenali",
            )),
        };
    }

    if submitted_token.is_empty() {
        return Err(api_error(StatusCode::BAD_REQUEST, "Token ujian tidak valid"));
    }

    let global_token = sqlx::query_scalar::<_, String>(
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

    if !global_token.eq_ignore_ascii_case(submitted_token) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Token ujian tidak valid"));
    }

    let start_time = Utc::now();
    if start_time < exam.start_time {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Ujian belum dimulai",
        ));
    }
    if start_time >= exam.end_time {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Waktu ujian sudah berakhir",
        ));
    }
    let duration_end = start_time + Duration::minutes(i64::from(exam.duration_minutes));
    let end_time = if duration_end < exam.end_time {
        duration_end
    } else {
        exam.end_time
    };
    if end_time <= start_time {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Waktu ujian sudah berakhir",
        ));
    }

    let insert_result = sqlx::query_as::<_, ExamSession>(
        r#"
        INSERT INTO exam_sessions (user_id, exam_id, start_time, end_time, status)
        VALUES ($1, $2, $3, $4, 'ongoing')
        RETURNING id, user_id, exam_id, start_time, end_time, finish_time, status, score,
                  violation_count, is_locked
        "#,
    )
    .bind(auth_user.id)
    .bind(exam.id)
    .bind(start_time)
    .bind(end_time)
    .fetch_one(&state.db)
    .await;

    match insert_result {
        Ok(session) => Ok(Json(session_response(&session))),
        Err(error) if is_unique_violation(&error) => {
            let session = fetch_session(&state.db, auth_user.id, exam.id)
                .await?
                .ok_or_else(|| {
                    api_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Gagal membuat sesi ujian",
                    )
                })?;

            match session.status.as_str() {
                "finished" => Err(api_error(
                    StatusCode::FORBIDDEN,
                    "Anda sudah menyelesaikan ujian ini",
                )),
                "ongoing" => Ok(Json(session_response(&session))),
                _ => Err(api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Status sesi ujian tidak dikenali",
                )),
            }
        }
        Err(_) => Err(api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membuat sesi ujian",
        )),
    }
}

async fn load_exam_questions_cached(
    state: &AppState,
    exam_id: Uuid,
) -> Result<Vec<CachedExamQuestion>, ApiError> {
    if let Some(cached) = state.get_cached_exam_questions(exam_id).await {
        return Ok(cached);
    }

    let questions = sqlx::query_as::<_, Question>(
        r#"
        SELECT id, exam_id, question_number, question_type, content_html, image_url,
               option_a, option_b, option_c, option_d, option_e, correct_answer, created_at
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
            "Gagal mengambil soal ujian",
        )
    })?;

    let cached: Vec<CachedExamQuestion> = questions
        .into_iter()
        .map(|question| CachedExamQuestion {
            id: question.id,
            question_number: question.question_number,
            question_type: question.question_type,
            content_html: question.content_html,
            image_url: question.image_url,
            option_a: question.option_a,
            option_b: question.option_b,
            option_c: question.option_c,
            option_d: question.option_d,
            option_e: question.option_e,
        })
        .collect();

    state
        .store_exam_questions(exam_id, cached.clone())
        .await;
    Ok(cached)
}

pub async fn get_session_questions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<Uuid>,
) -> Result<Json<SessionQuestionsResponse>, ApiError> {
    let session = sqlx::query_as::<_, ExamSession>(
        r#"
        SELECT id, user_id, exam_id, start_time, end_time, finish_time, status, score,
               violation_count, is_locked
        FROM exam_sessions
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(session_id)
    .bind(auth_user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil sesi ujian",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::NOT_FOUND, "Sesi ujian tidak ditemukan"))?;

    if session.status != "ongoing" {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Sesi ujian tidak sedang berlangsung",
        ));
    }

    let mut questions = load_exam_questions_cached(&state, session.exam_id).await?;

    let (shuffle_questions, shuffle_options) = sqlx::query_as::<_, (bool, bool)>(
        "SELECT shuffle_questions, shuffle_options FROM exams WHERE id = $1",
    )
    .bind(session.exam_id)
    .fetch_one(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil pengaturan ujian",
        )
    })?;

    if shuffle_questions {
        shuffle::shuffle_questions(session.id, &mut questions, |question| question.id);
        // Nomor mengikuti posisi tampil agar navigasi tetap urut 1, 2, 3, ...
        for (number, question) in (1..).zip(questions.iter_mut()) {
            question.question_number = number;
        }
    }

    let answers = sqlx::query_as::<_, StudentAnswer>(
        r#"
        SELECT id, session_id, question_id, selected_option, essay_answer, is_doubtful, updated_at
        FROM student_answers
        WHERE session_id = $1
        "#,
    )
    .bind(session.id)
    .fetch_all(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil jawaban siswa",
        )
    })?;

    let answers_by_question: HashMap<Uuid, StudentAnswer> = answers
        .into_iter()
        .map(|answer| (answer.question_id, answer))
        .collect();

    let questions = questions
        .into_iter()
        .map(|question| {
            let answer = answers_by_question.get(&question.id);
            let mut options = shuffle::build_options([
                question.option_a.as_deref(),
                question.option_b.as_deref(),
                question.option_c.as_deref(),
                question.option_d.as_deref(),
                question.option_e.as_deref(),
            ]);
            if shuffle_options {
                shuffle::shuffle_options(session.id, question.id, &mut options);
            }
            QuestionResponse {
                options,
                id: question.id,
                question_number: question.question_number,
                question_type: question.question_type,
                content_html: question.content_html,
                image_url: question.image_url,
                option_a: question.option_a,
                option_b: question.option_b,
                option_c: question.option_c,
                option_d: question.option_d,
                option_e: question.option_e,
                selected_option: answer.and_then(|item| item.selected_option.clone()),
                essay_answer: answer.and_then(|item| item.essay_answer.clone()),
                is_doubtful: answer.map(|item| item.is_doubtful).unwrap_or(false),
            }
        })
        .collect();

    Ok(Json(SessionQuestionsResponse {
        session_id: session.id,
        end_time: session.end_time,
        server_time: Utc::now(),
        is_locked: session.is_locked,
        violation_count: session.violation_count,
        max_violations: anticheat::load_max_violations(&state.db).await,
        questions,
    }))
}

pub async fn save_answer(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<Uuid>,
    Json(payload): Json<SaveAnswerRequest>,
) -> Result<Json<SaveAnswerResponse>, ApiError> {
    let session = load_owned_session(&state.db, session_id, auth_user.id).await?;
    ensure_ongoing(&session)?;
    ensure_unlocked(&session)?;
    ensure_answer_time(&session)?;

    let question_exists = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM questions WHERE id = $1 AND exam_id = $2",
    )
    .bind(payload.question_id)
    .bind(session.exam_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal memvalidasi soal ujian",
        )
    })?;

    if question_exists.is_none() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Soal tidak termasuk dalam ujian ini",
        ));
    }

    if let Some(selected_option) = payload.selected_option.as_deref() {
        if selected_option.len() > 10 {
            return Err(api_error(
                StatusCode::BAD_REQUEST,
                "Pilihan jawaban tidak valid",
            ));
        }
    }

    let updated_at = sqlx::query_scalar::<_, DateTime<Utc>>(
        r#"
        INSERT INTO student_answers (
            id, session_id, question_id, selected_option, essay_answer, is_doubtful, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
        ON CONFLICT (session_id, question_id) DO UPDATE SET
            selected_option = EXCLUDED.selected_option,
            essay_answer = EXCLUDED.essay_answer,
            is_doubtful = EXCLUDED.is_doubtful,
            updated_at = NOW()
        RETURNING updated_at
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(session.id)
    .bind(payload.question_id)
    .bind(payload.selected_option)
    .bind(payload.essay_answer)
    .bind(payload.is_doubtful)
    .fetch_one(&state.db)
    .await
    .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "Gagal menyimpan jawaban"))?;

    Ok(Json(SaveAnswerResponse {
        status: "saved",
        updated_at,
    }))
}

pub async fn finish_exam(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<Uuid>,
) -> Result<Json<FinishExamResponse>, ApiError> {
    let session = load_owned_session(&state.db, session_id, auth_user.id).await?;
    if session.status == "finished" {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Anda sudah menyelesaikan ujian ini",
        ));
    }
    ensure_ongoing(&session)?;
    // Selesai manual ditolak saat terkunci; kumpul otomatis saat waktu habis tetap diterima.
    if Utc::now() + Duration::seconds(5) < session.end_time {
        ensure_unlocked(&session)?;
    }

    let score = session_scoring::compute_session_score(
        &state.db,
        session.id,
        session.exam_id,
    )
    .await
    .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "Gagal menghitung skor ujian"))?;

    let updated = sqlx::query(
        r#"
        UPDATE exam_sessions
        SET status = 'finished',
            finish_time = NOW(),
            score = $1
        WHERE id = $2
          AND user_id = $3
          AND status = 'ongoing'
        "#,
    )
    .bind(score)
    .bind(session.id)
    .bind(auth_user.id)
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyelesaikan ujian",
        )
    })?;

    if updated.rows_affected() == 0 {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Anda sudah menyelesaikan ujian ini",
        ));
    }

    Ok(Json(FinishExamResponse {
        status: "finished",
        message: "Ujian berhasil diselesaikan",
    }))
}
