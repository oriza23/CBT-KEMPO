mod db;
mod handlers;
mod middleware;
mod models;
mod state;
mod uploads;

use axum::extract::State;
use axum::http::{header, Method, StatusCode};
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use models::AppState;
use serde::Serialize;
use std::env;
use std::net::{IpAddr, SocketAddr};
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
}

#[derive(Serialize)]
struct ErrorResponse {
    status: &'static str,
    message: &'static str,
}

async fn health(
    State(state): State<AppState>,
) -> Result<Json<HealthResponse>, (StatusCode, Json<ErrorResponse>)> {
    match ping_database(&state.db).await {
        Ok(_) => Ok(Json(HealthResponse { status: "ok" })),
        Err(_) => Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ErrorResponse {
                status: "error",
                message: "Database tidak tersedia",
            }),
        )),
    }
}

async fn ping_database(pool: &sqlx::PgPool) -> Result<(), sqlx::Error> {
    sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(pool)
        .await
        .map(|_| ())
}

fn load_port() -> Result<u16, String> {
    match env::var("PORT") {
        Ok(value) => value
            .parse::<u16>()
            .map_err(|err| format!("PORT tidak valid: {err}")),
        Err(_) => Ok(8080),
    }
}

fn load_bind_host() -> Result<IpAddr, String> {
    match env::var("BIND_HOST") {
        Ok(value) => value
            .parse::<IpAddr>()
            .map_err(|err| format!("BIND_HOST tidak valid: {err}")),
        Err(_) => Ok(IpAddr::from([127, 0, 0, 1])),
    }
}

fn cors_layer() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::mirror_request())
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let _ = dotenvy::dotenv();

    let database_url = env::var("DATABASE_URL").map_err(|_| {
        "DATABASE_URL belum diatur. Salin backend/.env.example menjadi backend/.env.".to_string()
    })?;

    let jwt_secret = env::var("JWT_SECRET").map_err(|_| {
        "JWT_SECRET belum diatur. Salin backend/.env.example menjadi backend/.env.".to_string()
    })?;
    if jwt_secret.trim().is_empty() {
        return Err("JWT_SECRET tidak boleh kosong.".into());
    }

    let pool = db::create_pool(&database_url)
        .await
        .map_err(|err| format!("Gagal terhubung ke PostgreSQL: {err}"))?;

    ping_database(&pool)
        .await
        .map_err(|err| format!("Tes koneksi database gagal: {err}"))?;
    handlers::proctor::ensure_exam_shuffle_columns(&pool)
        .await
        .map_err(|err| format!("Gagal menambah kolom pengacakan ujian: {err}"))?;
    handlers::anticheat::ensure_anti_cheat_schema(&pool)
        .await
        .map_err(|err| format!("Gagal menambah kolom anti-cheat: {err}"))?;
    handlers::proctor::backfill_supervisor_codes(&pool)
        .await
        .map_err(|err| format!("Gagal mengisi ID pengawas ujian lama: {err}"))?;
    handlers::proctor::ensure_app_branding_defaults(&pool)
        .await
        .map_err(|err| format!("Gagal menyiapkan pengaturan identitas aplikasi: {err}"))?;
    handlers::proctor::ensure_cache_mode_default(&pool)
        .await
        .map_err(|err| format!("Gagal menyiapkan mode cache: {err}"))?;
    uploads::ensure_upload_dir()
        .map_err(|err| format!("Gagal menyiapkan folder upload gambar: {err}"))?;
    uploads::migrate_embedded_question_images(&pool)
        .await
        .map_err(|err| format!("Gagal mengonversi gambar Base64 soal lama: {err}"))?;
    uploads::migrate_logo_data_url(&pool)
        .await
        .map_err(|err| format!("Gagal memindahkan logo aplikasi ke file: {err}"))?;
    uploads::report_missing_upload_files(&pool)
        .await
        .map_err(|err| format!("Gagal memeriksa file upload: {err}"))?;
    println!("Koneksi database berhasil. Server siap menerima request.");

    let token_rotation_pool = pool.clone();
    tokio::spawn(async move {
        handlers::proctor::run_global_token_rotation_loop(token_rotation_pool).await;
    });

    let cache_mode = state::load_cache_mode(&pool).await;
    let redis = state::connect_redis_from_env().await;
    let state = AppState::new(pool, jwt_secret, cache_mode, redis);

    let auto_finish_state = state.clone();
    tokio::spawn(async move {
        handlers::proctor::run_exam_auto_finish_loop(auto_finish_state).await;
    });
    let port = load_port()?;
    let cors = cors_layer();

    let api_router = Router::new()
        .route("/health", get(health))
        .route("/settings", get(handlers::proctor::get_public_settings))
        .route("/auth/login", post(handlers::auth::login))
        .route("/auth/logout", post(handlers::auth::logout))
        .route("/exams/active", get(handlers::exam::list_active))
        .route("/exams/start", post(handlers::exam::start_exam))
        .route(
            "/exams/sessions/{session_id}/questions",
            get(handlers::exam::get_session_questions),
        )
        .route(
            "/exams/sessions/{session_id}/answer",
            post(handlers::exam::save_answer),
        )
        .route(
            "/exams/sessions/{session_id}/finish",
            post(handlers::exam::finish_exam),
        )
        .route(
            "/student/exam/{session_id}/violation",
            post(handlers::anticheat::record_violation),
        )
        .route(
            "/student/exam/{session_id}/status",
            get(handlers::anticheat::violation_status),
        )
        .nest(
            "/proctor",
            Router::new()
                .route(
                    "/sessions/{session_id}/unlock",
                    post(handlers::anticheat::proctor_unlock),
                )
                .route(
                    "/exams/summary",
                    get(handlers::proctor::list_exams_summary),
                )
                .route(
                    "/exams",
                    get(handlers::proctor::list_exams).post(handlers::proctor::create_exam),
                )
                .route(
                    "/exams/{exam_id}/detail",
                    get(handlers::proctor::get_exam_detail),
                )
                .route(
                    "/exams/{exam_id}/questions/{question_id}",
                    put(handlers::proctor::update_exam_question),
                )
                .route(
                    "/exams/{exam_id}",
                    put(handlers::proctor::update_exam).delete(handlers::proctor::delete_exam),
                )
                .route(
                    "/exams/{exam_id}/shuffle",
                    patch(handlers::proctor::update_exam_shuffle),
                )
                .route("/token", get(handlers::proctor::get_global_token))
                .route(
                    "/token/regenerate",
                    post(handlers::proctor::regenerate_global_token),
                )
                .route(
                    "/token/rotation",
                    put(handlers::proctor::update_token_rotation),
                )
                .route("/time-status", get(handlers::proctor::get_time_status))
                .route(
                    "/sync-timezone",
                    post(handlers::proctor::sync_timezone),
                )
                .route(
                    "/exams/{exam_id}/toggle",
                    patch(handlers::proctor::toggle_exam),
                )
                .route(
                    "/exams/{exam_id}/force-finish-all",
                    post(handlers::proctor::force_finish_all_sessions),
                )
                .route(
                    "/exams/{exam_id}/sessions/{session_id}/force-finish",
                    post(handlers::proctor::force_finish_session),
                )
                .route(
                    "/exams/{exam_id}/questions/bulk",
                    post(handlers::proctor::bulk_import_questions),
                )
                .route(
                    "/exams/{exam_id}/export-scores",
                    get(handlers::proctor::export_scores),
                )
                .route("/monitoring", get(handlers::proctor::monitoring))
                .route(
                    "/users/{user_id}/reset-login",
                    post(handlers::proctor::reset_login),
                )
                .route("/students", post(handlers::proctor::create_student))
                .route(
                    "/students/{user_id}/password",
                    put(handlers::proctor::update_student_password),
                )
                .route(
                    "/sessions/{session_id}/reset",
                    post(handlers::proctor::reset_session),
                )
                .route(
                    "/settings",
                    get(handlers::proctor::get_proctor_settings)
                        .put(handlers::proctor::update_app_settings),
                )
                .route(
                    "/cache/clear",
                    post(handlers::proctor::clear_runtime_cache),
                )
                .route(
                    "/settings/logo",
                    post(handlers::proctor::upload_app_logo),
                )
                .route(
                    "/staff",
                    get(handlers::proctor::list_staff).post(handlers::proctor::create_staff),
                )
                .route(
                    "/staff/{user_id}/password",
                    put(handlers::proctor::update_staff_password),
                )
                .route(
                    "/staff/{user_id}",
                    delete(handlers::proctor::delete_staff),
                )
                .route(
                    "/import/excel-data",
                    post(handlers::proctor::import_excel_data),
                )
                .route(
                    "/import/word-questions",
                    post(handlers::proctor::import_word_questions),
                )
                .route(
                    "/system/version",
                    get(handlers::system::get_system_version),
                )
                .route(
                    "/system/update",
                    post(handlers::system::start_system_update),
                )
                .route(
                    "/system/update-status",
                    get(handlers::system::get_system_update_status),
                ),
        )
        .nest(
            "/supervisor",
            Router::new()
                .route("/login", post(handlers::supervisor::login))
                .route("/dashboard", get(handlers::supervisor::dashboard))
                .route(
                    "/sessions/{session_id}/unlock",
                    post(handlers::anticheat::supervisor_unlock),
                )
                .route(
                    "/users/{user_id}/reset-login",
                    post(handlers::supervisor::reset_login),
                ),
        );

    let app = Router::new()
        .nest("/api", api_router)
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from((load_bind_host()?, port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|err| format!("Gagal bind ke {addr}: {err}"))?;

    println!("Backend CBT SMK berjalan di http://{addr}");
    axum::serve(listener, app)
        .await
        .map_err(|err| format!("Server berhenti karena error: {err}"))?;

    Ok(())
}
