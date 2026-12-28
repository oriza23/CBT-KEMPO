use rust_decimal::prelude::FromPrimitive;
use rust_decimal::Decimal;
use sqlx::{Executor, Postgres};
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Debug, sqlx::FromRow)]
struct ScoreRow {
    total_questions: i64,
    correct_count: i64,
}

pub fn calculate_score(total_questions: i64, correct_count: i64) -> Decimal {
    let score = if total_questions > 0 {
        ((correct_count as f64 / total_questions as f64) * 100.0 * 100.0).round() / 100.0
    } else {
        0.0
    };

    match Decimal::from_f64(score) {
        Some(value) => value.round_dp(2),
        None => Decimal::ZERO,
    }
}

pub fn format_score(score: Decimal) -> String {
    let formatted = format!("{score:.2}");
    formatted
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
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
            COUNT(*) FILTER (
                WHERE q.question_type = 'multiple_choice'
                   OR (
                        q.question_type = 'essay'
                    AND q.correct_answer IS NOT NULL
                    AND BTRIM(q.correct_answer) <> ''
                   )
            ) AS total_questions,
            COUNT(*) FILTER (
                WHERE (
                        q.question_type = 'multiple_choice'
                    AND sa.selected_option IS NOT NULL
                    AND q.correct_answer IS NOT NULL
                    AND UPPER(BTRIM(sa.selected_option)) = UPPER(BTRIM(q.correct_answer))
                ) OR (
                        q.question_type = 'essay'
                    AND q.correct_answer IS NOT NULL
                    AND BTRIM(q.correct_answer) <> ''
                    AND sa.essay_answer IS NOT NULL
                    AND UPPER(BTRIM(sa.essay_answer)) = UPPER(BTRIM(q.correct_answer))
                )
            ) AS correct_count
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

    Ok(calculate_score(
        score_row.total_questions,
        score_row.correct_count,
    ))
}

#[derive(Debug, sqlx::FromRow)]
struct ExamScoreRow {
    session_id: Uuid,
    total_questions: i64,
    correct_count: i64,
}

pub async fn compute_exam_session_scores<'e, E>(
    executor: E,
    exam_id: Uuid,
) -> Result<HashMap<Uuid, Decimal>, sqlx::Error>
where
    E: Executor<'e, Database = Postgres>,
{
    let rows = sqlx::query_as::<_, ExamScoreRow>(
        r#"
        SELECT
            s.id AS session_id,
            COUNT(*) FILTER (
                WHERE q.question_type = 'multiple_choice'
                   OR (
                        q.question_type = 'essay'
                    AND q.correct_answer IS NOT NULL
                    AND BTRIM(q.correct_answer) <> ''
                   )
            ) AS total_questions,
            COUNT(*) FILTER (
                WHERE (
                        q.question_type = 'multiple_choice'
                    AND sa.selected_option IS NOT NULL
                    AND q.correct_answer IS NOT NULL
                    AND UPPER(BTRIM(sa.selected_option)) = UPPER(BTRIM(q.correct_answer))
                ) OR (
                        q.question_type = 'essay'
                    AND q.correct_answer IS NOT NULL
                    AND BTRIM(q.correct_answer) <> ''
                    AND sa.essay_answer IS NOT NULL
                    AND UPPER(BTRIM(sa.essay_answer)) = UPPER(BTRIM(q.correct_answer))
                )
            ) AS correct_count
        FROM exam_sessions s
        JOIN questions q ON q.exam_id = s.exam_id
        LEFT JOIN student_answers sa
            ON sa.question_id = q.id
           AND sa.session_id = s.id
        WHERE s.exam_id = $1
          AND s.status = 'finished'
        GROUP BY s.id
        "#,
    )
    .bind(exam_id)
    .fetch_all(executor)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| {
            (
                row.session_id,
                calculate_score(row.total_questions, row.correct_count),
            )
        })
        .collect())
}
