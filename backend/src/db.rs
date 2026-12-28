use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;

/// Membuat connection pool PostgreSQL dari `DATABASE_URL`.
pub async fn create_pool(database_url: &str) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(5)
        .connect(database_url)
        .await
}
