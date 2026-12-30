//! Pengacakan soal dan opsi yang deterministik per sesi ujian.
//!
//! Urutan dihitung ulang dari `session_id` pada setiap request, jadi tidak berubah saat
//! halaman di-refresh atau server di-restart. Setiap opsi tetap membawa huruf aslinya
//! (`key`); huruf itulah yang disimpan sebagai jawaban dan dicocokkan saat penilaian.

use serde::Serialize;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct QuestionOption {
    pub key: &'static str,
    pub text: String,
}

/// FNV-1a lalu finalizer SplitMix64. Sengaja tidak memakai `DefaultHasher`, karena
/// hasilnya boleh berubah antar versi Rust.
fn rank(parts: &[&[u8]]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in parts.iter().flat_map(|part| part.iter()) {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash = (hash ^ (hash >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    hash = (hash ^ (hash >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    hash ^ (hash >> 31)
}

pub fn shuffle_questions<T>(session_id: Uuid, items: &mut [T], id_of: impl Fn(&T) -> Uuid) {
    items.sort_by_cached_key(|item| rank(&[session_id.as_bytes(), id_of(item).as_bytes()]));
}

/// Opsi A–E yang terisi, dalam urutan asli.
pub fn build_options(columns: [Option<&str>; 5]) -> Vec<QuestionOption> {
    ["A", "B", "C", "D", "E"]
        .into_iter()
        .zip(columns)
        .filter_map(|(key, text)| {
            let text = text?;
            (!text.trim().is_empty()).then(|| QuestionOption {
                key,
                text: text.to_string(),
            })
        })
        .collect()
}

/// Mengacak opsi satu soal, kecuali ada opsi yang maknanya bergantung pada urutan.
pub fn shuffle_options(session_id: Uuid, question_id: Uuid, options: &mut [QuestionOption]) {
    if options.iter().any(|option| depends_on_order(&option.text)) {
        return;
    }
    options.sort_by_cached_key(|option| {
        rank(&[
            session_id.as_bytes(),
            question_id.as_bytes(),
            option.key.as_bytes(),
        ])
    });
}

/// Mengenali opsi seperti "Semua jawaban benar" atau "A dan B benar".
fn depends_on_order(text: &str) -> bool {
    const PHRASES: [&str; 13] = [
        "semua jawaban",
        "semua benar",
        "semua salah",
        "benar semua",
        "salah semua",
        "jawaban di atas",
        "di atas benar",
        "di atas salah",
        "tidak ada jawaban",
        "semua pilihan",
        "semua opsi",
        "all of the above",
        "none of the above",
    ];
    const FILLERS: [&str; 9] = [
        "dan", "atau", "saja", "benar", "salah", "jawaban", "opsi", "pilihan", "serta",
    ];

    let words: Vec<String> = text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_string)
        .collect();
    let joined = words.join(" ");
    if PHRASES.iter().any(|phrase| joined.contains(phrase)) {
        return true;
    }

    // Seluruh opsi hanya berisi huruf pilihan lain, mis. "A dan B benar" atau "B, C, D".
    // Teks biasa seperti "Himpunan A dan B" tidak ikut terkunci.
    let is_letter = |word: &str| matches!(word, "a" | "b" | "c" | "d" | "e");
    words.iter().filter(|word| is_letter(word)).count() >= 2
        && words
            .iter()
            .all(|word| is_letter(word) || FILLERS.contains(&word.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Vec<QuestionOption> {
        build_options([
            Some("Satu"),
            Some("Dua"),
            Some("Tiga"),
            Some("Empat"),
            Some("Lima"),
        ])
    }

    fn keys(options: &[QuestionOption]) -> String {
        options.iter().map(|option| option.key).collect()
    }

    #[test]
    fn same_seed_gives_same_order_and_keeps_text_with_its_key() {
        let (session, question) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let mut first = sample();
        let mut second = sample();
        shuffle_options(session, question, &mut first);
        shuffle_options(session, question, &mut second);
        assert_eq!(first, second);
        for option in sample() {
            assert!(first.contains(&option));
        }
    }

    #[test]
    fn sessions_get_varied_orders() {
        let question = Uuid::from_u128(9);
        let orders: std::collections::HashSet<String> = (0..200u128)
            .map(|n| {
                let mut options = sample();
                shuffle_options(Uuid::from_u128(n), question, &mut options);
                keys(&options)
            })
            .collect();
        // 5 opsi = 120 kemungkinan urutan; 200 sesi harus mencakup sebagian besarnya.
        assert!(orders.len() > 80, "hanya {} urutan", orders.len());

        let ids: Vec<Uuid> = (0..20u128).map(Uuid::from_u128).collect();
        let mut first = ids.clone();
        let mut second = ids.clone();
        shuffle_questions(Uuid::from_u128(100), &mut first, |id| *id);
        shuffle_questions(Uuid::from_u128(101), &mut second, |id| *id);
        assert_ne!(first, second);
    }

    #[test]
    fn order_dependent_options_stay_in_place() {
        for text in [
            "Semua jawaban benar",
            "SEMUA BENAR",
            "Jawaban A dan C benar",
            "A dan B",
            "B, C, dan D benar",
            "Tidak ada jawaban yang benar",
            "Semua pilihan benar",
            "All of the above",
            "A & C",
        ] {
            assert!(depends_on_order(text), "{text}");
        }
        for text in [
            "Himpunan A dan B",
            "Vitamin A",
            "1, 2, dan 3",
            "Semua siswa hadir",
            "a",
        ] {
            assert!(!depends_on_order(text), "{text}");
        }

        let mut options = build_options([Some("x"), Some("y"), Some("A dan B benar"), None, None]);
        shuffle_options(Uuid::from_u128(5), Uuid::from_u128(6), &mut options);
        assert_eq!(keys(&options), "ABC");
    }

    #[test]
    fn empty_options_are_skipped() {
        let options = build_options([Some("x"), Some("  "), None, Some("y"), None]);
        assert_eq!(keys(&options), "AD");
    }
}
