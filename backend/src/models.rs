use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use uuid::Uuid;

/// Soal ujian yang aman dikirim ke siswa (tanpa `correct_answer`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedExamQuestion {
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
}

pub type ExamQuestionsCache = Arc<RwLock<HashMap<Uuid, Vec<CachedExamQuestion>>>>;

/// State bersama yang dibagikan ke seluruh handler Axum.
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub jwt_secret: String,
    pub exam_questions_cache: ExamQuestionsCache,
}

impl AppState {
    pub fn new(db: PgPool, jwt_secret: String) -> Self {
        Self {
            db,
            jwt_secret,
            exam_questions_cache: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn invalidate_exam_questions(&self, exam_id: Uuid) {
        self.exam_questions_cache.write().await.remove(&exam_id);
    }

    pub async fn invalidate_exam_questions_many(&self, exam_ids: impl IntoIterator<Item = Uuid>) {
        let mut cache = self.exam_questions_cache.write().await;
        for exam_id in exam_ids {
            cache.remove(&exam_id);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct User {
    pub id: Uuid,
    pub nisn: Option<String>,
    pub username: String,
    pub full_name: String,
    pub class_name: Option<String>,
    pub major: Option<String>,
    #[serde(skip_serializing)]
    pub password_hash: String,
    pub role: String,
    pub is_logged_in: bool,
    #[serde(skip_serializing)]
    pub active_token: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Exam {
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
    pub is_active: bool,
    pub category: String,
    pub target_major: Option<String>,
    pub supervisor_code: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Question {
    pub id: Uuid,
    pub exam_id: Uuid,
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
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct ExamSession {
    pub id: Uuid,
    pub user_id: Uuid,
    pub exam_id: Uuid,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub finish_time: Option<DateTime<Utc>>,
    pub status: String,
    pub score: Option<Decimal>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct StudentAnswer {
    pub id: Uuid,
    pub session_id: Uuid,
    pub question_id: Uuid,
    pub selected_option: Option<String>,
    pub essay_answer: Option<String>,
    pub is_doubtful: bool,
    pub updated_at: DateTime<Utc>,
}
