use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use std::env;
use std::time::Duration;

const DEFAULT_MAX_CONNECTIONS: u32 = 35;
const DEFAULT_MIN_CONNECTIONS: u32 = 5;

fn read_pool_size(name: &str, fallback: u32) -> u32 {
    env::var(name)
        .ok()
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(fallback)
}

/// Membuat connection pool PostgreSQL dari `DATABASE_URL`.
pub async fn create_pool(database_url: &str) -> Result<PgPool, sqlx::Error> {
    let max_connections = read_pool_size("DB_MAX_CONNECTIONS", DEFAULT_MAX_CONNECTIONS);
    let min_connections = read_pool_size("DB_MIN_CONNECTIONS", DEFAULT_MIN_CONNECTIONS)
        .min(max_connections);

    PgPoolOptions::new()
        .max_connections(max_connections)
        .min_connections(min_connections)
        .acquire_timeout(Duration::from_secs(10))
        .idle_timeout(Duration::from_secs(600))
        .max_lifetime(Duration::from_secs(1800))
        .after_connect(|conn, _meta| {
            Box::pin(async move {
                conn.execute("SET statement_timeout = '30s'").await?;
                conn.execute("SET idle_in_transaction_session_timeout = '15s'")
                    .await?;
                Ok(())
            })
        })
        .connect(database_url)
        .await
}
