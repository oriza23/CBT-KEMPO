use sqlx::postgres::PgPoolOptions;
use std::env;

struct SeedUser {
    nisn: Option<&'static str>,
    username: &'static str,
    password: &'static str,
    full_name: &'static str,
    class_name: Option<&'static str>,
    major: Option<&'static str>,
    role: &'static str,
}

const SEED_USERS: &[SeedUser] = &[
    SeedUser {
        nisn: None,
        username: "admin",
        password: "admin123",
        full_name: "Proktor Utama",
        class_name: None,
        major: None,
        role: "admin",
    },
    SeedUser {
        nisn: Some("0012345678"),
        username: "siswa1",
        password: "siswa123",
        full_name: "Budi Santoso",
        class_name: Some("XII TKJ 1"),
        major: Some("TKJ"),
        role: "student",
    },
];

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let _ = dotenvy::dotenv();

    let database_url = env::var("DATABASE_URL").map_err(|_| {
        "DATABASE_URL belum diatur. Salin backend/.env.example menjadi backend/.env."
    })?;

    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect(&database_url)
        .await
        .map_err(|err| format!("Gagal terhubung ke PostgreSQL: {err}"))?;

    for user in SEED_USERS {
        let cost = if user.role == "student" {
            4
        } else {
            bcrypt::DEFAULT_COST
        };
        let password_hash = bcrypt::hash(user.password, cost)
            .map_err(|err| format!("Gagal membuat hash password {}: {err}", user.username))?;

        let result = sqlx::query(
            r#"
            INSERT INTO users (nisn, username, full_name, class_name, major, password_hash, plain_password, role)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (username) DO NOTHING
            "#,
        )
        .bind(user.nisn)
        .bind(user.username)
        .bind(user.full_name)
        .bind(user.class_name)
        .bind(user.major)
        .bind(&password_hash)
        .bind(if user.role == "student" {
            Some(user.password)
        } else {
            None
        })
        .bind(user.role)
        .execute(&pool)
        .await
        .map_err(|err| format!("Gagal menyimpan user {}: {err}", user.username))?;

        if result.rows_affected() == 0 {
            println!("Lewati {} karena username sudah ada.", user.username);
        } else {
            println!(
                "Menambahkan {} ({}) dengan role {}.",
                user.username, user.full_name, user.role
            );
        }
    }

    sqlx::query("UPDATE users SET major = 'TKJ' WHERE username = 'siswa1' AND major IS NULL")
        .execute(&pool)
        .await
        .map_err(|err| format!("Gagal memperbarui jurusan siswa1: {err}"))?;

    println!("Seed data awal selesai.");
    Ok(())
}
