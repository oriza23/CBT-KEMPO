use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{Duration, Utc};
use jsonwebtoken::{encode, EncodingKey, Header};
use serde::{Deserialize, Serialize};

use crate::middleware::{AuthUser, Claims};
use crate::models::{AppState, User};

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct LoginResponse {
    pub token: String,
    pub user: User,
}

#[derive(Debug, Serialize)]
pub struct MessageResponse {
    pub status: &'static str,
    pub message: &'static str,
}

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

const STUDENT_TOKEN_HOURS: i64 = 24;
const STAFF_TOKEN_HOURS: i64 = 24 * 7;

fn create_token(user: &User, jwt_secret: &str) -> Result<String, ApiError> {
    let lifetime_hours = if user.role == "student" {
        STUDENT_TOKEN_HOURS
    } else {
        STAFF_TOKEN_HOURS
    };
    let exp = (Utc::now() + Duration::hours(lifetime_hours)).timestamp();
    if exp < 0 {
        return Err(api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membuat token login",
        ));
    }

    let claims = Claims {
        sub: user.id.to_string(),
        role: user.role.clone(),
        exp: exp as usize,
        exam_id: None,
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(jwt_secret.as_bytes()),
    )
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal membuat token login",
        )
    })
}

pub async fn login(
    State(state): State<AppState>,
    Json(payload): Json<LoginRequest>,
) -> Result<Json<LoginResponse>, ApiError> {
    let username = payload.username.trim();
    if username.is_empty() || payload.password.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Username dan password wajib diisi",
        ));
    }

    let user = sqlx::query_as::<_, User>(
        r#"
        SELECT id, nisn, username, full_name, class_name, major, password_hash, role,
               is_logged_in, active_token, created_at
        FROM users
        WHERE username = $1
        "#,
    )
    .bind(username)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal mengambil data pengguna",
        )
    })?
    .ok_or_else(|| api_error(StatusCode::UNAUTHORIZED, "Username atau password salah"))?;

    let password = payload.password;
    let password_hash = user.password_hash.clone();
    // bcrypt::verify tetap di spawn_blocking agar gelombang login tidak menahan worker async.
    let password_valid = tokio::task::spawn_blocking(move || bcrypt::verify(&password, &password_hash))
        .await
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memverifikasi password",
            )
        })?
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal memverifikasi password",
            )
        })?;

    if !password_valid {
        return Err(api_error(
            StatusCode::UNAUTHORIZED,
            "Username atau password salah",
        ));
    }

    if user.role == "student" && (user.is_logged_in || user.active_token.is_some()) {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Akun sedang aktif di perangkat lain. Hubungi proktor untuk reset login.",
        ));
    }

    let token = create_token(&user, &state.jwt_secret)?;

    let updated = sqlx::query(
        r#"
        UPDATE users
        SET is_logged_in = TRUE,
            active_token = $1
        WHERE id = $2
          AND (role <> 'student' OR is_logged_in = FALSE)
        "#,
    )
    .bind(&token)
    .bind(user.id)
    .execute(&state.db)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gagal menyimpan sesi login",
        )
    })?;

    if updated.rows_affected() == 0 {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Akun sedang aktif di perangkat lain. Hubungi proktor untuk reset login.",
        ));
    }

    state.store_active_token(user.id, token.clone()).await;

    Ok(Json(LoginResponse { token, user }))
}

pub async fn logout(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<MessageResponse>, ApiError> {
    sqlx::query(
        r#"
        UPDATE users
        SET is_logged_in = FALSE,
            active_token = NULL
        WHERE id = $1
        "#,
    )
    .bind(auth_user.id)
    .execute(&state.db)
    .await
    .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "Gagal logout"))?;

    state.forget_active_token(auth_user.id).await;

    Ok(Json(MessageResponse {
        status: "ok",
        message: "Logout berhasil",
    }))
}
