use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use sqlx::PgPool;
use std::env;
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

const DEFAULT_UPLOAD_DIR: &str = "/var/www/cbt-uploads";
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

pub fn upload_dir() -> PathBuf {
    env::var("CBT_UPLOAD_DIR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_UPLOAD_DIR))
}

pub fn ensure_upload_dir() -> Result<PathBuf, String> {
    let dir = upload_dir();
    fs::create_dir_all(&dir)
        .map_err(|err| format!("Gagal membuat direktori upload {}: {err}", dir.display()))?;
    Ok(dir)
}

fn extension_for_mime(mime: &str) -> Option<&'static str> {
    match mime {
        "png" => Some("png"),
        "jpeg" | "jpg" => Some("jpg"),
        "webp" => Some("webp"),
        "gif" => Some("gif"),
        _ => None,
    }
}

fn detect_extension(bytes: &[u8], mime_ext: &str) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "jpg"
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        "webp"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if mime_ext == "jpg" {
        "jpg"
    } else if mime_ext == "webp" {
        "webp"
    } else if mime_ext == "gif" {
        "gif"
    } else {
        "png"
    }
}

fn save_image_bytes(bytes: &[u8], mime_ext: &str) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Gambar Base64 kosong".to_string());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("Ukuran gambar soal melebihi 8 MB".to_string());
    }

    let dir = ensure_upload_dir()?;
    let ext = detect_extension(bytes, mime_ext);
    let filename = format!("{}.{}", Uuid::new_v4(), ext);
    let path = dir.join(&filename);
    fs::write(&path, bytes)
        .map_err(|err| format!("Gagal menulis file gambar {}: {err}", path.display()))?;
    Ok(format!("/uploads/{filename}"))
}

fn decode_data_uri(mime: &str, payload: &str) -> Result<String, String> {
    let mime_ext = extension_for_mime(mime)
        .ok_or_else(|| format!("Tipe gambar soal tidak didukung: {mime}"))?;
    let compact: String = payload.chars().filter(|ch| !ch.is_whitespace()).collect();
    let bytes = STANDARD
        .decode(compact.as_bytes())
        .map_err(|err| format!("Gagal decode gambar Base64: {err}"))?;
    save_image_bytes(&bytes, mime_ext)
}

/// Ganti setiap `data:image/...;base64,...` menjadi URL `/uploads/<file>`.
pub fn rewrite_embedded_images(input: &str) -> Result<String, String> {
    if !input.to_ascii_lowercase().contains("data:image/") {
        return Ok(input.to_string());
    }

    ensure_upload_dir()?;

    let lower = input.to_ascii_lowercase();
    let mut output = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while let Some(relative) = lower[cursor..].find("data:image/") {
        let start = cursor + relative;
        output.push_str(&input[cursor..start]);

        let rest = &input[start..];
        let rest_lower = &lower[start..];
        let after_prefix = "data:image/".len();
        let Some(semi_rel) = rest_lower[after_prefix..].find(';') else {
            output.push_str(rest);
            break;
        };
        let mime = rest_lower[after_prefix..after_prefix + semi_rel].trim();
        let after_semi = after_prefix + semi_rel + 1;
        if !rest_lower[after_semi..].starts_with("base64,") {
            output.push_str(&rest[..after_prefix]);
            cursor = start + after_prefix;
            continue;
        }

        let payload_start = after_semi + "base64,".len();
        let payload_rel_end = rest[payload_start..]
            .find(|ch: char| matches!(ch, '"' | '\'' | ')' | '<' | '>' | ' ' | '\n' | '\r' | '\t'))
            .unwrap_or(rest.len() - payload_start);
        let payload_end = payload_start + payload_rel_end;
        let payload = &rest[payload_start..payload_end];
        let public_url = decode_data_uri(mime, payload)?;
        output.push_str(&public_url);
        cursor = start + payload_end;
    }

    if cursor < input.len() {
        output.push_str(&input[cursor..]);
    }

    Ok(output)
}

pub fn rewrite_optional_images(value: Option<String>) -> Result<Option<String>, String> {
    match value {
        Some(text) => Ok(Some(rewrite_embedded_images(&text)?)),
        None => Ok(None),
    }
}

pub async fn migrate_embedded_question_images(pool: &PgPool) -> Result<u64, String> {
    ensure_upload_dir()?;

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
        ),
    >(
        r#"
        SELECT id, content_html, image_url, option_a, option_b, option_c, option_d, option_e
        FROM questions
        WHERE content_html ILIKE '%data:image%'
           OR COALESCE(image_url, '') ILIKE '%data:image%'
           OR COALESCE(option_a, '') ILIKE '%data:image%'
           OR COALESCE(option_b, '') ILIKE '%data:image%'
           OR COALESCE(option_c, '') ILIKE '%data:image%'
           OR COALESCE(option_d, '') ILIKE '%data:image%'
           OR COALESCE(option_e, '') ILIKE '%data:image%'
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|err| format!("Gagal membaca soal bergambar Base64: {err}"))?;

    let mut converted = 0u64;
    for (id, content_html, image_url, option_a, option_b, option_c, option_d, option_e) in rows {
        let rewritten = tokio::task::spawn_blocking(move || {
            Ok::<_, String>((
                rewrite_embedded_images(&content_html)?,
                rewrite_optional_images(image_url)?,
                rewrite_optional_images(option_a)?,
                rewrite_optional_images(option_b)?,
                rewrite_optional_images(option_c)?,
                rewrite_optional_images(option_d)?,
                rewrite_optional_images(option_e)?,
            ))
        })
        .await
        .map_err(|err| format!("Gagal menjalankan konversi gambar: {err}"))?;

        let (content_html, image_url, option_a, option_b, option_c, option_d, option_e) =
            match rewritten {
                Ok(values) => values,
                Err(err) => {
                    eprintln!("Lewati konversi gambar soal {id}: {err}");
                    continue;
                }
            };

        sqlx::query(
            r#"
            UPDATE questions
            SET content_html = $2,
                image_url = $3,
                option_a = $4,
                option_b = $5,
                option_c = $6,
                option_d = $7,
                option_e = $8
            WHERE id = $1
            "#,
        )
        .bind(id)
        .bind(&content_html)
        .bind(&image_url)
        .bind(&option_a)
        .bind(&option_b)
        .bind(&option_c)
        .bind(&option_d)
        .bind(&option_e)
        .execute(pool)
        .await
        .map_err(|err| format!("Gagal menyimpan soal {id} setelah konversi gambar: {err}"))?;

        converted += 1;
    }

    if converted > 0 {
        println!("Konversi gambar Base64 selesai: {converted} soal.");
    }

    Ok(converted)
}
