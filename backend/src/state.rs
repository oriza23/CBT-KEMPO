use redis::aio::ConnectionManager;
use redis::AsyncCommands;
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::models::{CachedExamQuestion, ExamQuestionsCache};

pub const CACHE_MODE_PURE: &str = "pure";
pub const CACHE_MODE_MEMORY: &str = "memory";
pub const CACHE_MODE_REDIS: &str = "redis";
const REDIS_TOKEN_PREFIX: &str = "cbt:active_token:";
const REDIS_QUESTIONS_PREFIX: &str = "cbt:exam_questions:";

pub fn normalize_cache_mode(value: &str) -> Option<&'static str> {
    match value.trim().to_ascii_lowercase().as_str() {
        CACHE_MODE_PURE => Some(CACHE_MODE_PURE),
        CACHE_MODE_MEMORY => Some(CACHE_MODE_MEMORY),
        CACHE_MODE_REDIS => Some(CACHE_MODE_REDIS),
        _ => None,
    }
}

pub async fn connect_redis_from_env() -> Option<ConnectionManager> {
    let url = std::env::var("REDIS_URL").ok()?;
    let url = url.trim();
    if url.is_empty() {
        return None;
    }

    match redis::Client::open(url) {
        Ok(client) => match ConnectionManager::new(client).await {
            Ok(manager) => {
                println!("Redis terhubung untuk mode cache eksternal.");
                Some(manager)
            }
            Err(err) => {
                eprintln!("Redis gagal terhubung, fallback ke cache memori: {err}");
                None
            }
        },
        Err(err) => {
            eprintln!("REDIS_URL tidak valid, fallback ke cache memori: {err}");
            None
        }
    }
}

pub async fn load_cache_mode(pool: &PgPool) -> String {
    let value = sqlx::query_scalar::<_, String>(
        "SELECT value FROM app_settings WHERE key = 'cache_mode'",
    )
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    value
        .as_deref()
        .and_then(normalize_cache_mode)
        .unwrap_or(CACHE_MODE_MEMORY)
        .to_string()
}

/// State bersama yang dibagikan ke seluruh handler Axum.
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub jwt_secret: String,
    pub exam_questions_cache: ExamQuestionsCache,
    pub cache_mode: Arc<RwLock<String>>,
    pub active_token_cache: Arc<RwLock<HashMap<Uuid, String>>>,
    pub redis: Option<ConnectionManager>,
}

impl AppState {
    pub fn new(
        db: PgPool,
        jwt_secret: String,
        cache_mode: String,
        redis: Option<ConnectionManager>,
    ) -> Self {
        Self {
            db,
            jwt_secret,
            exam_questions_cache: Arc::new(RwLock::new(HashMap::new())),
            cache_mode: Arc::new(RwLock::new(cache_mode)),
            active_token_cache: Arc::new(RwLock::new(HashMap::new())),
            redis,
        }
    }

    pub async fn configured_cache_mode(&self) -> String {
        self.cache_mode.read().await.clone()
    }

    pub fn redis_available(&self) -> bool {
        self.redis.is_some()
    }

    pub async fn effective_cache_mode(&self) -> String {
        let configured = self.configured_cache_mode().await;
        if configured == CACHE_MODE_REDIS && self.redis.is_none() {
            CACHE_MODE_MEMORY.to_string()
        } else {
            configured
        }
    }

    pub async fn cache_enabled(&self) -> bool {
        self.effective_cache_mode().await != CACHE_MODE_PURE
    }

    pub async fn set_cache_mode(&self, mode: &str) {
        *self.cache_mode.write().await = mode.to_string();
    }

    pub async fn clear_all_caches(&self) {
        self.exam_questions_cache.write().await.clear();
        self.active_token_cache.write().await.clear();

        if let Some(manager) = &self.redis {
            let mut conn = manager.clone();
            if let Err(err) = clear_redis_prefix(&mut conn, REDIS_TOKEN_PREFIX).await {
                eprintln!("Gagal membersihkan cache token Redis: {err}");
            }
            if let Err(err) = clear_redis_prefix(&mut conn, REDIS_QUESTIONS_PREFIX).await {
                eprintln!("Gagal membersihkan cache soal Redis: {err}");
            }
        }
    }

    pub async fn invalidate_exam_questions(&self, exam_id: Uuid) {
        self.exam_questions_cache.write().await.remove(&exam_id);
        if self.effective_cache_mode().await == CACHE_MODE_REDIS {
            if let Some(manager) = &self.redis {
                let mut conn = manager.clone();
                let key = format!("{REDIS_QUESTIONS_PREFIX}{exam_id}");
                let _: Result<(), _> = conn.del(key).await;
            }
        }
    }

    pub async fn invalidate_exam_questions_many(&self, exam_ids: impl IntoIterator<Item = Uuid>) {
        for exam_id in exam_ids {
            self.invalidate_exam_questions(exam_id).await;
        }
    }

    pub async fn get_cached_exam_questions(
        &self,
        exam_id: Uuid,
    ) -> Option<Vec<CachedExamQuestion>> {
        if !self.cache_enabled().await {
            return None;
        }

        if self.effective_cache_mode().await == CACHE_MODE_REDIS {
            if let Some(manager) = &self.redis {
                let mut conn = manager.clone();
                let key = format!("{REDIS_QUESTIONS_PREFIX}{exam_id}");
                match conn.get::<_, Option<String>>(key).await {
                    Ok(Some(payload)) => {
                        if let Ok(questions) =
                            serde_json::from_str::<Vec<CachedExamQuestion>>(&payload)
                        {
                            return Some(questions);
                        }
                    }
                    Ok(None) => {}
                    Err(err) => {
                        eprintln!("Gagal membaca cache soal Redis: {err}");
                    }
                }
            }
        }

        self.exam_questions_cache
            .read()
            .await
            .get(&exam_id)
            .cloned()
    }

    pub async fn store_exam_questions(&self, exam_id: Uuid, questions: Vec<CachedExamQuestion>) {
        if !self.cache_enabled().await {
            return;
        }

        if self.effective_cache_mode().await == CACHE_MODE_REDIS {
            if let Some(manager) = &self.redis {
                if let Ok(payload) = serde_json::to_string(&questions) {
                    let mut conn = manager.clone();
                    let key = format!("{REDIS_QUESTIONS_PREFIX}{exam_id}");
                    if let Err(err) = conn.set::<_, _, ()>(key, payload).await {
                        eprintln!("Gagal menulis cache soal Redis: {err}");
                    }
                }
            }
        }

        self.exam_questions_cache
            .write()
            .await
            .insert(exam_id, questions);
    }

    pub async fn get_cached_active_token(&self, user_id: Uuid) -> Option<String> {
        if !self.cache_enabled().await {
            return None;
        }

        if self.effective_cache_mode().await == CACHE_MODE_REDIS {
            if let Some(manager) = &self.redis {
                let mut conn = manager.clone();
                let key = format!("{REDIS_TOKEN_PREFIX}{user_id}");
                match conn.get::<_, Option<String>>(key).await {
                    Ok(Some(token)) => return Some(token),
                    Ok(None) => {}
                    Err(err) => {
                        eprintln!("Gagal membaca cache token Redis: {err}");
                    }
                }
            }
        }

        self.active_token_cache.read().await.get(&user_id).cloned()
    }

    pub async fn store_active_token(&self, user_id: Uuid, token: String) {
        if !self.cache_enabled().await {
            return;
        }

        if self.effective_cache_mode().await == CACHE_MODE_REDIS {
            if let Some(manager) = &self.redis {
                let mut conn = manager.clone();
                let key = format!("{REDIS_TOKEN_PREFIX}{user_id}");
                if let Err(err) = conn.set::<_, _, ()>(key, token.clone()).await {
                    eprintln!("Gagal menulis cache token Redis: {err}");
                }
            }
        }

        self.active_token_cache.write().await.insert(user_id, token);
    }

    pub async fn forget_active_token(&self, user_id: Uuid) {
        self.active_token_cache.write().await.remove(&user_id);
        if let Some(manager) = &self.redis {
            let mut conn = manager.clone();
            let key = format!("{REDIS_TOKEN_PREFIX}{user_id}");
            let _: Result<(), _> = conn.del(key).await;
        }
    }
}

async fn clear_redis_prefix(
    conn: &mut ConnectionManager,
    prefix: &str,
) -> Result<(), redis::RedisError> {
    let mut cursor = 0u64;
    loop {
        let (next, keys): (u64, Vec<String>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("MATCH")
            .arg(format!("{prefix}*"))
            .arg("COUNT")
            .arg(100)
            .query_async(conn)
            .await?;
        if !keys.is_empty() {
            let _: () = conn.del(keys).await?;
        }
        if next == 0 {
            break;
        }
        cursor = next;
    }
    Ok(())
}
