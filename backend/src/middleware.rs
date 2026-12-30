use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::Json;
use jsonwebtoken::{decode, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::models::AppState;

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct AuthUser {
    pub id: Uuid,
    pub role: String,
    pub token: String,
}

#[derive(Debug, Clone)]
pub struct AuthSupervisor {
    pub exam_id: Uuid,
    #[allow(dead_code)]
    pub token: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub role: String,
    pub exp: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exam_id: Option<String>,
}

#[derive(Serialize)]
pub struct AuthErrorResponse {
    status: &'static str,
    message: &'static str,
}

fn unauthorized(message: &'static str) -> (StatusCode, Json<AuthErrorResponse>) {
    (
        StatusCode::UNAUTHORIZED,
        Json(AuthErrorResponse {
            status: "error",
            message,
        }),
    )
}

fn extract_bearer_token(parts: &Parts) -> Result<String, (StatusCode, Json<AuthErrorResponse>)> {
    let header = parts
        .headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| unauthorized("Header Authorization wajib diisi"))?;

    let token = header
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| unauthorized("Format token harus Bearer <token>"))?;

    Ok(token.to_string())
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = (StatusCode, Json<AuthErrorResponse>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer_token(parts)?;

        let token_data = decode::<Claims>(
            &token,
            &DecodingKey::from_secret(state.jwt_secret.as_bytes()),
            &Validation::default(),
        )
        .map_err(|_| unauthorized("Token tidak valid atau sudah kedaluwarsa"))?;

        let user_id = Uuid::parse_str(&token_data.claims.sub)
            .map_err(|_| unauthorized("Token tidak valid atau sudah kedaluwarsa"))?;

        if let Some(cached_token) = state.get_cached_active_token(user_id).await {
            if cached_token == token {
                return Ok(AuthUser {
                    id: user_id,
                    role: token_data.claims.role,
                    token,
                });
            }
            return Err(unauthorized(
                "Sesi login tidak valid. Silakan login kembali.",
            ));
        }

        let active_token = sqlx::query_scalar::<_, Option<String>>(
            "SELECT active_token FROM users WHERE id = $1",
        )
        .bind(user_id)
        .fetch_optional(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AuthErrorResponse {
                    status: "error",
                    message: "Gagal memverifikasi sesi login",
                }),
            )
        })?;

        match active_token {
            Some(Some(stored_token)) if stored_token == token => {
                state
                    .store_active_token(user_id, stored_token)
                    .await;
                Ok(AuthUser {
                    id: user_id,
                    role: token_data.claims.role,
                    token,
                })
            }
            _ => Err(unauthorized(
                "Sesi login tidak valid. Silakan login kembali.",
            )),
        }
    }
}

impl FromRequestParts<AppState> for AuthSupervisor {
    type Rejection = (StatusCode, Json<AuthErrorResponse>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer_token(parts)?;

        let token_data = decode::<Claims>(
            &token,
            &DecodingKey::from_secret(state.jwt_secret.as_bytes()),
            &Validation::default(),
        )
        .map_err(|_| unauthorized("Token tidak valid atau sudah kedaluwarsa"))?;

        if token_data.claims.role != "supervisor" {
            return Err(unauthorized("Akses pengawas tidak valid"));
        }

        let exam_id = token_data
            .claims
            .exam_id
            .as_deref()
            .or(Some(token_data.claims.sub.as_str()))
            .and_then(|value| Uuid::parse_str(value).ok())
            .ok_or_else(|| unauthorized("Token tidak valid atau sudah kedaluwarsa"))?;

        Ok(AuthSupervisor { exam_id, token })
    }
}
