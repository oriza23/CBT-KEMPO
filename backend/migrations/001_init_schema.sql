-- Skema inti CBT SMK (Mirip TKA)
-- UUID memakai gen_random_uuid() yang tersedia di PostgreSQL 13+.

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nisn VARCHAR UNIQUE,
    username VARCHAR NOT NULL UNIQUE,
    full_name VARCHAR NOT NULL,
    class_name VARCHAR,
    password_hash TEXT NOT NULL,
    role VARCHAR NOT NULL,
    is_logged_in BOOLEAN NOT NULL DEFAULT FALSE,
    active_token TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT users_role_check CHECK (role IN ('student', 'proctor', 'admin'))
);

CREATE TABLE exams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR NOT NULL,
    subject VARCHAR NOT NULL,
    description TEXT,
    duration_minutes INT NOT NULL,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL,
    exam_token VARCHAR(10) NOT NULL,
    is_random_questions BOOLEAN NOT NULL DEFAULT TRUE,
    is_random_options BOOLEAN NOT NULL DEFAULT TRUE,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT exams_duration_minutes_check CHECK (duration_minutes > 0),
    CONSTRAINT exams_time_range_check CHECK (end_time > start_time)
);

CREATE TABLE questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
    question_number INT NOT NULL,
    question_type VARCHAR NOT NULL,
    content_html TEXT NOT NULL,
    image_url TEXT,
    option_a TEXT,
    option_b TEXT,
    option_c TEXT,
    option_d TEXT,
    option_e TEXT,
    correct_answer VARCHAR(10),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT questions_type_check CHECK (question_type IN ('multiple_choice', 'essay')),
    CONSTRAINT questions_number_check CHECK (question_number > 0),
    CONSTRAINT questions_exam_number_unique UNIQUE (exam_id, question_number)
);

CREATE TABLE exam_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    exam_id UUID NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL,
    finish_time TIMESTAMPTZ,
    status VARCHAR NOT NULL DEFAULT 'ongoing',
    score DECIMAL(5, 2),
    CONSTRAINT exam_sessions_status_check CHECK (status IN ('ongoing', 'finished')),
    CONSTRAINT exam_sessions_time_range_check CHECK (end_time > start_time),
    CONSTRAINT exam_sessions_user_exam_unique UNIQUE (user_id, exam_id)
);

CREATE TABLE student_answers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES exam_sessions (id) ON DELETE CASCADE,
    question_id UUID NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
    selected_option VARCHAR(10),
    essay_answer TEXT,
    is_doubtful BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT student_answers_session_question_unique UNIQUE (session_id, question_id)
);

-- Index untuk login, daftar ujian, dan beban ratusan siswa bersamaan.
CREATE INDEX idx_users_role ON users (role);
CREATE INDEX idx_users_class_name ON users (class_name);
CREATE INDEX idx_users_is_logged_in ON users (is_logged_in);

CREATE INDEX idx_exams_is_active ON exams (is_active);
CREATE INDEX idx_exams_start_time ON exams (start_time);
CREATE INDEX idx_exams_end_time ON exams (end_time);
CREATE INDEX idx_exams_exam_token ON exams (exam_token);

CREATE INDEX idx_questions_exam_id ON questions (exam_id);
CREATE INDEX idx_questions_exam_id_type ON questions (exam_id, question_type);

CREATE INDEX idx_exam_sessions_user_id ON exam_sessions (user_id);
CREATE INDEX idx_exam_sessions_exam_id ON exam_sessions (exam_id);
CREATE INDEX idx_exam_sessions_status ON exam_sessions (status);
CREATE INDEX idx_exam_sessions_exam_id_status ON exam_sessions (exam_id, status);

CREATE INDEX idx_student_answers_session_id ON student_answers (session_id);
CREATE INDEX idx_student_answers_question_id ON student_answers (question_id);
CREATE INDEX idx_student_answers_session_doubtful ON student_answers (session_id, is_doubtful);
