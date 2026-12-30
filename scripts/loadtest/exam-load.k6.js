/**
 * Load test CBT-KEMPO — HANYA untuk staging / lokal.
 *
 * Jangan jalankan ke produksi saat ujian sungguhan.
 * Setiap VU harus memakai akun siswa unik, karena login siswa mengunci sesi.
 *
 * Contoh:
 *   k6 run -e BASE_URL=http://127.0.0.1 -e EXAM_ID=<uuid> -e EXAM_TOKEN=ABC123 \
 *     -e STUDENTS_CSV=./students.csv scripts/loadtest/exam-load.k6.js
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Rate, Trend } from "k6/metrics";

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1").replace(/\/$/, "");
const API = `${BASE_URL}/api`;
const EXAM_ID = __ENV.EXAM_ID || "";
const EXAM_TOKEN = __ENV.EXAM_TOKEN || "";
const ANSWER_COUNT = Number(__ENV.ANSWER_COUNT || 8);
const THINK_SECONDS = Number(__ENV.THINK_SECONDS || 3);

const errorRate = new Rate("cbt_errors");
const loginTrend = new Trend("cbt_login_ms");
const questionsTrend = new Trend("cbt_questions_ms");
const answerTrend = new Trend("cbt_answer_ms");

const students = new SharedArray("students", () => {
  const path = __ENV.STUDENTS_CSV || "./students.csv";
  const raw = open(path);
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("username"))
    .map((line) => {
      const [username, password] = line.split(",");
      return { username: username.trim(), password: (password || "").trim() };
    });
});

export const options = {
  scenarios: {
    exam_ramp: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: Number(__ENV.TARGET_VUS || 20) },
        { duration: "2m", target: Number(__ENV.TARGET_VUS || 20) },
        { duration: "20s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.02"],
    http_req_duration: ["p(95)<800"],
    cbt_errors: ["rate<0.02"],
    cbt_login_ms: ["p(95)<1500"],
    cbt_questions_ms: ["p(95)<1000"],
    cbt_answer_ms: ["p(95)<500"],
  },
};

function apiHeaders(token) {
  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function mark(ok) {
  errorRate.add(!ok);
  return ok;
}

export default function examLoad() {
  if (!EXAM_ID || !EXAM_TOKEN) {
    throw new Error("Set EXAM_ID and EXAM_TOKEN");
  }
  if (students.length === 0) {
    throw new Error("STUDENTS_CSV is empty");
  }

  const student = students[(__VU - 1) % students.length];
  if (__VU > students.length) {
    throw new Error(
      `VU ${__VU} exceeds unique students (${students.length}). Add more CSV rows.`,
    );
  }

  const loginRes = http.post(
    `${API}/auth/login`,
    JSON.stringify({
      username: student.username,
      password: student.password,
    }),
    { headers: apiHeaders(), tags: { name: "login" } },
  );
  loginTrend.add(loginRes.timings.duration);
  const loginOk = check(loginRes, {
    "login 200": (res) => res.status === 200,
  });
  mark(loginOk);
  if (!loginOk) {
    sleep(1);
    return;
  }

  const token = loginRes.json("token");

  const startRes = http.post(
    `${API}/exams/start`,
    JSON.stringify({ exam_id: EXAM_ID, token: EXAM_TOKEN }),
    { headers: apiHeaders(token), tags: { name: "start" } },
  );
  const startOk = check(startRes, {
    "start 200": (res) => res.status === 200,
  });
  mark(startOk);
  if (!startOk) {
    http.post(`${API}/auth/logout`, null, { headers: apiHeaders(token) });
    sleep(1);
    return;
  }

  const sessionId = startRes.json("session_id");
  const questionsRes = http.get(`${API}/exams/sessions/${sessionId}/questions`, {
    headers: apiHeaders(token),
    tags: { name: "questions" },
  });
  questionsTrend.add(questionsRes.timings.duration);
  const questionsOk = check(questionsRes, {
    "questions 200": (res) => res.status === 200,
  });
  mark(questionsOk);
  if (!questionsOk) {
    http.post(`${API}/auth/logout`, null, { headers: apiHeaders(token) });
    sleep(1);
    return;
  }

  const questions = questionsRes.json("questions") || [];
  const limit = Math.min(ANSWER_COUNT, questions.length);

  for (let i = 0; i < limit; i += 1) {
    const question = questions[i];
    const payload = {
      question_id: question.id,
      selected_option: question.question_type === "essay" ? null : "A",
      essay_answer: question.question_type === "essay" ? "jawaban uji" : null,
      is_doubtful: false,
    };
    const answerRes = http.post(
      `${API}/exams/sessions/${sessionId}/answer`,
      JSON.stringify(payload),
      { headers: apiHeaders(token), tags: { name: "answer" } },
    );
    answerTrend.add(answerRes.timings.duration);
    mark(
      check(answerRes, {
        "answer 200": (res) => res.status === 200,
      }),
    );
    sleep(THINK_SECONDS);
  }

  http.post(`${API}/auth/logout`, null, {
    headers: apiHeaders(token),
    tags: { name: "logout" },
  });
}
