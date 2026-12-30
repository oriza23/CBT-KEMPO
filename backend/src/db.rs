use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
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
        .connect(database_url)
        .await
}
