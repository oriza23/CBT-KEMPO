use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, GenericImageView, ImageEncoder};
use sqlx::PgPool;
use std::env;
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
use uuid::Uuid;

const DEFAULT_UPLOAD_DIR: &str = "/var/www/cbt-uploads";
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_LOGO_BYTES: usize = 1_048_576;
const QUESTION_MAX_EDGE: u32 = 1600;
const LOGO_MAX_EDGE: u32 = 512;
const JPEG_QUALITY: u8 = 80;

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
    // Nginx (user www-data) harus bisa membaca folder ini lewat `location /uploads/`.
    set_unix_mode(&dir, 0o755);
    Ok(dir)
}

#[cfg(unix)]
fn set_unix_mode(path: &std::path::Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    // Best-effort: kegagalan chmod tidak boleh menggagalkan upload.
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(mode));
}

#[cfg(not(unix))]
fn set_unix_mode(_path: &std::path::Path, _mode: u32) {}

/// Cek apakah URL `/uploads/<file>` benar-benar ada di folder upload.
/// Dipakai untuk mendeteksi logo yang referensinya ada di database
/// tetapi file fisiknya hilang (mis. setelah pindah server tanpa folder upload).
pub fn upload_url_exists(url: &str) -> bool {
    if !is_safe_upload_url(url) {
        return false;
    }
    let filename = &url["/uploads/".len()..];
    upload_dir().join(filename).is_file()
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

fn resize_to_max_edge(img: DynamicImage, max_edge: u32) -> (DynamicImage, bool) {
    let (width, height) = img.dimensions();
    if width <= max_edge && height <= max_edge {
        (img, false)
    } else {
        (
            img.resize(max_edge, max_edge, image::imageops::FilterType::Triangle),
            true,
        )
    }
}

fn encode_png(img: &DynamicImage) -> Result<Vec<u8>, String> {
    let mut buffer = Vec::new();
    img.write_to(&mut Cursor::new(&mut buffer), image::ImageFormat::Png)
        .map_err(|err| format!("Gagal mengompres PNG: {err}"))?;
    Ok(buffer)
}

fn encode_jpeg(img: &DynamicImage) -> Result<Vec<u8>, String> {
    let rgb = img.to_rgb8();
    let mut buffer = Vec::new();
    let encoder = JpegEncoder::new_with_quality(&mut buffer, JPEG_QUALITY);
    encoder
        .write_image(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|err| format!("Gagal mengompres JPEG: {err}"))?;
    Ok(buffer)
}

fn compress_image_bytes(
    bytes: &[u8],
    mime_ext: &str,
    max_edge: u32,
) -> Result<(Vec<u8>, &'static str), String> {
    let decoded = image::load_from_memory(bytes)
        .map_err(|err| format!("Gagal membaca gambar: {err}"))?;
    let (resized, did_resize) = resize_to_max_edge(decoded, max_edge);
    let keep_png = resized.color().has_alpha();
    let (compressed, ext) = if keep_png {
        (encode_png(&resized)?, "png")
    } else {
        (encode_jpeg(&resized)?, "jpg")
    };

    if !did_resize && compressed.len() >= bytes.len() {
        Ok((bytes.to_vec(), detect_extension(bytes, mime_ext)))
    } else {
        Ok((compressed, ext))
    }
}

fn save_image_bytes(bytes: &[u8], mime_ext: &str, max_edge: u32) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Gambar Base64 kosong".to_string());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("Ukuran gambar soal melebihi 8 MB".to_string());
    }

    let (stored, ext) = compress_image_bytes(bytes, mime_ext, max_edge)?;
    let dir = ensure_upload_dir()?;
    let filename = format!("{}.{}", Uuid::new_v4(), ext);
    let path = dir.join(&filename);
    fs::write(&path, stored)
        .map_err(|err| format!("Gagal menulis file gambar {}: {err}", path.display()))?;
    set_unix_mode(&path, 0o644);
    Ok(format!("/uploads/{filename}"))
}

fn decode_data_uri(mime: &str, payload: &str) -> Result<String, String> {
    let mime_ext = extension_for_mime(mime)
        .ok_or_else(|| format!("Tipe gambar soal tidak didukung: {mime}"))?;
    let compact: String = payload.chars().filter(|ch| !ch.is_whitespace()).collect();
    let bytes = STANDARD
        .decode(compact.as_bytes())
        .map_err(|err| format!("Gagal decode gambar Base64: {err}"))?;
    save_image_bytes(&bytes, mime_ext, QUESTION_MAX_EDGE)
}

fn is_safe_upload_url(value: &str) -> bool {
    let Some(filename) = value.strip_prefix("/uploads/") else {
        return false;
    };
    !filename.is_empty()
        && !filename.contains('/')
        && !filename.contains('\\')
        && !filename.contains("..")
        && filename
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_')
}

/// Simpan logo sebagai file terkompresi. Menerima data URL atau URL `/uploads/...`.
pub fn persist_logo_value(logo_url: &str) -> Result<String, String> {
    let trimmed = logo_url.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if is_safe_upload_url(trimmed) {
        return Ok(trimmed.to_string());
    }

    let Some((header_raw, encoded)) = trimmed.split_once(',') else {
        return Err("Format logo harus data URL base64 atau URL /uploads/".to_string());
    };
    let header = header_raw.to_ascii_lowercase();
    if !header.starts_with("data:image/png;base64")
        && !header.starts_with("data:image/jpeg;base64")
        && !header.starts_with("data:image/jpg;base64")
        && !header.starts_with("data:image/webp;base64")
    {
        return Err("Logo harus berformat PNG, JPG, atau WEBP".to_string());
    }

    let compact: String = encoded.chars().filter(|ch| !ch.is_whitespace()).collect();
    let bytes = STANDARD
        .decode(compact.as_bytes())
        .map_err(|err| format!("Gagal decode logo Base64: {err}"))?;
    if bytes.len() > MAX_LOGO_BYTES {
        return Err("Ukuran logo melebihi 1 MB".to_string());
    }

    let mime_ext = if header.contains("png") {
        "png"
    } else if header.contains("webp") {
        "webp"
    } else {
        "jpg"
    };
    save_image_bytes(&bytes, mime_ext, LOGO_MAX_EDGE)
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

/// Laporkan (tanpa menggagalkan startup) jika logo atau gambar soal di database
/// menunjuk ke file yang tidak ada di folder upload server ini.
pub async fn report_missing_upload_files(pool: &PgPool) -> Result<(), String> {
    let logo = sqlx::query_scalar::<_, String>(
        "SELECT value FROM app_settings WHERE key = 'app_logo_url'",
    )
    .fetch_optional(pool)
    .await
    .map_err(|err| format!("Gagal membaca logo aplikasi: {err}"))?
    .unwrap_or_default();
    if logo.starts_with("/uploads/") && !upload_url_exists(&logo) {
        eprintln!(
            "PERINGATAN: logo {logo} tidak ada di {}. Logo tidak akan ditampilkan; upload ulang logo di Panel Proktor > Pengaturan.",
            upload_dir().display()
        );
    }

    let question_images = sqlx::query_scalar::<_, String>(
        "SELECT DISTINCT image_url FROM questions WHERE image_url LIKE '/uploads/%'",
    )
    .fetch_all(pool)
    .await
    .map_err(|err| format!("Gagal membaca gambar soal: {err}"))?;
    let missing: Vec<&String> = question_images
        .iter()
        .filter(|url| !upload_url_exists(url))
        .collect();
    if !missing.is_empty() {
        eprintln!(
            "PERINGATAN: {} gambar soal tidak ada di {} (contoh: {}). Upload ulang gambar soal tersebut.",
            missing.len(),
            upload_dir().display(),
            missing[0]
        );
    }
    Ok(())
}

pub async fn migrate_logo_data_url(pool: &PgPool) -> Result<bool, String> {
    let current = sqlx::query_scalar::<_, String>(
        "SELECT value FROM app_settings WHERE key = 'app_logo_url'",
    )
    .fetch_optional(pool)
    .await
    .map_err(|err| format!("Gagal membaca logo aplikasi: {err}"))?
    .unwrap_or_default();

    if !current.trim().to_ascii_lowercase().starts_with("data:image/") {
        return Ok(false);
    }

    let stored = tokio::task::spawn_blocking(move || persist_logo_value(&current))
        .await
        .map_err(|err| format!("Gagal menjalankan kompresi logo: {err}"))??;

    sqlx::query(
        r#"
        UPDATE app_settings
        SET value = $1, updated_at = NOW()
        WHERE key = 'app_logo_url'
        "#,
    )
    .bind(&stored)
    .execute(pool)
    .await
    .map_err(|err| format!("Gagal menyimpan logo terkompresi: {err}"))?;

    println!("Logo aplikasi dipindah ke file terkompresi: {stored}");
    Ok(true)
}
