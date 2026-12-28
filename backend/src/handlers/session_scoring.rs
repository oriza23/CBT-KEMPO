use rust_decimal::Decimal;
use sqlx::{Executor, Postgres};
use uuid::Uuid;

#[derive(Debug, sqlx::FromRow)]
struct ScoreRow {
    total_pg: i64,
    jumlah_benar: i64,
}

pub fn calculate_score(total_pg: i64, jumlah_benar: i64) -> Decimal {
    if total_pg <= 0 {
        return Decimal::ZERO;
    }

    let total = Decimal::from(total_pg);
    let correct = Decimal::from(jumlah_benar);
    (correct / total * Decimal::from(100)).round_dp(2)
}

pub async fn compute_session_score<'e, E>(
    executor: E,
    session_id: Uuid,
    exam_id: Uuid,
) -> Result<Decimal, sqlx::Error>
where
    E: Executor<'e, Database = Postgres>,
{
    let score_row = sqlx::query_as::<_, ScoreRow>(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE q.question_type = 'multiple_choice') AS total_pg,
            COUNT(*) FILTER (
                WHERE q.question_type = 'multiple_choice'
                  AND sa.selected_option IS NOT NULL
                  AND q.correct_answer IS NOT NULL
                  AND UPPER(BTRIM(sa.selected_option)) = UPPER(BTRIM(q.correct_answer))
            ) AS jumlah_benar
        FROM questions q
        LEFT JOIN student_answers sa
            ON sa.question_id = q.id
           AND sa.session_id = $1
        WHERE q.exam_id = $2
        "#,
    )
    .bind(session_id)
    .bind(exam_id)
    .fetch_one(executor)
    .await?;

    Ok(calculate_score(score_row.total_pg, score_row.jumlah_benar))
}