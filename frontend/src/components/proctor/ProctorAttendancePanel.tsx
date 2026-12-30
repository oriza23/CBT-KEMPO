"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CreditCard, Printer } from "lucide-react";

import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { apiFetch } from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import { useUrlState } from "@/src/lib/useUrlState";
import { fetchExamDetail } from "@/src/lib/examDetail";
import { formatExamMonitoringLabel } from "@/src/lib/examSummaries";
import type {
  ApiErrorResponse,
  ExamDetail,
  ExamSummary,
  MonitoringRow,
} from "@/src/types/cbt";

type AttendanceSection = "attendance" | "cards";
type CardOrientation = "portrait" | "landscape";
type CardFilterMode = "all" | "group" | "exam";

function getErrorMessage(payload: unknown, fallback: string): string {
  if (
    payload &&
    typeof payload === "object" &&
    "message" in payload &&
    typeof (payload as ApiErrorResponse).message === "string"
  ) {
    return (payload as ApiErrorResponse).message;
  }
  return fallback;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "PS";
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function formatExamSchedule(iso: string, timezone: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { day: "-", date: "-", time: "-" };
  }

  return {
    day: new Intl.DateTimeFormat("id-ID", {
      timeZone: timezone,
      weekday: "long",
    }).format(date),
    date: new Intl.DateTimeFormat("id-ID", {
      timeZone: timezone,
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date),
    time: new Intl.DateTimeFormat("id-ID", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(date),
  };
}

function chunkItems<T>(items: T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    pages.push(items.slice(index, index + size));
  }
  return pages;
}

function academicYearLabel(at: Date = new Date()): string {
  const year = at.getFullYear();
  return at.getMonth() >= 6 ? `${year}/${year + 1}` : `${year - 1}/${year}`;
}

function formatPrintDate(timezone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(at);
}

function cardPassword(row: MonitoringRow): string {
  const value = row.plain_password?.trim();
  return value ? value : "Belum tersedia (reset/import ulang)";
}

type ProctorAttendancePanelProps = {
  examSummaries: ExamSummary[];
};

export default function ProctorAttendancePanel({
  examSummaries,
}: ProctorAttendancePanelProps) {
  const { settings } = useAppSettings();
  // `?tab=kartu` membuka sub-tab kartu; pilihan berikutnya disimpan di `?view=`.
  const searchParams = useSearchParams();
  const [view, setView] = useUrlState(
    "view",
    searchParams.get("tab") === "kartu" ? "kartu" : "daftar",
  );
  const section: AttendanceSection = view === "kartu" ? "cards" : "attendance";
  const [examIdOverride, setExamId] = useUrlState("mapel");
  const [groupParam, setGroupFilter] = useUrlState("kelas", "all");
  const [roomName, setRoomName] = useState("");
  const [supervisorName, setSupervisorName] = useState("");
  const [supervisorNip, setSupervisorNip] = useState("");
  const [principalName, setPrincipalName] = useState("");
  const [principalNip, setPrincipalNip] = useState("");
  const [orientationParam, setCardOrientation] = useUrlState(
    "kertas",
    "landscape",
  );
  const cardOrientation: CardOrientation =
    orientationParam === "portrait" ? "portrait" : "landscape";
  const [filterParam, setCardFilterMode] = useUrlState("kartuFilter", "all");
  const cardFilterMode: CardFilterMode =
    filterParam === "group" || filterParam === "exam" ? filterParam : "all";
  const [cardExamIdOverride, setCardExamId] = useUrlState("kartuMapel");
  const [cardGroupParam, setCardGroupFilter] = useUrlState("kartuKelas", "all");
  const [rows, setRows] = useState<MonitoringRow[]>([]);
  const [allStudents, setAllStudents] = useState<MonitoringRow[]>([]);
  const [examDetail, setExamDetail] = useState<ExamDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const examId =
    examIdOverride && examSummaries.some((exam) => exam.id === examIdOverride)
      ? examIdOverride
      : (examSummaries[0]?.id ?? "");
  const cardExamId =
    cardExamIdOverride &&
    examSummaries.some((exam) => exam.id === cardExamIdOverride)
      ? cardExamIdOverride
      : (examSummaries[0]?.id ?? "");

  const selectedExam =
    examSummaries.find((exam) => exam.id === examId) ?? examSummaries[0] ?? null;
  const selectedCardExam =
    examSummaries.find((exam) => exam.id === cardExamId) ??
    examSummaries[0] ??
    null;

  const loadStudents = useCallback(async (selectedId?: string) => {
    const query = selectedId
      ? `/proctor/monitoring?exam_id=${encodeURIComponent(selectedId)}`
      : "/proctor/monitoring";
    const response = await apiFetch(query);
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(getErrorMessage(body, "Gagal memuat data peserta."));
    }
    return Array.isArray(body) ? (body as MonitoringRow[]) : [];
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const [examRows, studentRows, detail] = await Promise.all([
          examId ? loadStudents(examId) : Promise.resolve([]),
          loadStudents(),
          examId ? fetchExamDetail(examId) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setRows(examRows);
        setAllStudents(studentRows);
        setExamDetail(detail);
      } catch (caught) {
        if (!cancelled) {
          setError(
            caught instanceof Error && caught.message.trim()
              ? caught.message
              : "Tidak dapat memuat data absensi.",
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    const cancelSchedule = scheduleEffectTask(() => {
      void load();
    });
    return () => {
      cancelled = true;
      cancelSchedule();
    };
  }, [examId, loadStudents]);

  const groupOptions = useMemo(() => {
    const values = new Set<string>();
    for (const row of rows) {
      if (row.major?.trim()) values.add(row.major.trim());
      if (row.class_name?.trim()) values.add(row.class_name.trim());
    }
    return Array.from(values).sort((a, b) => a.localeCompare(b, "id"));
  }, [rows]);
  const groupFilter = groupOptions.includes(groupParam) ? groupParam : "all";

  const cardGroupOptions = useMemo(() => {
    const values = new Set<string>();
    for (const row of allStudents) {
      if (row.major?.trim()) values.add(row.major.trim());
      if (row.class_name?.trim()) values.add(row.class_name.trim());
    }
    return Array.from(values).sort((a, b) => a.localeCompare(b, "id"));
  }, [allStudents]);
  const cardGroupFilter = cardGroupOptions.includes(cardGroupParam)
    ? cardGroupParam
    : "all";

  const attendanceRows = useMemo(() => {
    return rows.filter((row) => {
      if (groupFilter === "all") return true;
      return row.major === groupFilter || row.class_name === groupFilter;
    });
  }, [groupFilter, rows]);

  const cardRows = useMemo(() => {
    if (cardFilterMode !== "group") {
      return allStudents;
    }
    return allStudents.filter(
      (row) =>
        cardGroupFilter === "all" ||
        row.major === cardGroupFilter ||
        row.class_name === cardGroupFilter,
    );
  }, [allStudents, cardFilterMode, cardGroupFilter]);

  const [cardExamRows, setCardExamRows] = useState<MonitoringRow[]>([]);

  useEffect(() => {
    if (cardFilterMode !== "exam" || !cardExamId) {
      return;
    }
    let cancelled = false;
    const cancelSchedule = scheduleEffectTask(() => {
      void loadStudents(cardExamId)
        .then((next) => {
          if (!cancelled) setCardExamRows(next);
        })
        .catch((caught) => {
          if (!cancelled) {
            setError(
              caught instanceof Error && caught.message.trim()
                ? caught.message
                : "Tidak dapat memuat peserta mapel.",
            );
          }
        });
    });
    return () => {
      cancelled = true;
      cancelSchedule();
    };
  }, [cardExamId, cardFilterMode, loadStudents]);

  const printableCards =
    cardFilterMode === "exam"
      ? cardExamId
        ? cardExamRows
        : []
      : cardRows;

  const schedule = formatExamSchedule(
    examDetail?.start_time ?? "",
    settings.app_timezone,
  );

  const cardsPerPage = cardOrientation === "landscape" ? 8 : 9;
  const cardPages = chunkItems(printableCards, cardsPerPage);

  function printSection(mode: AttendanceSection) {
    document.body.dataset.printMode = mode;
    const cleanup = () => {
      delete document.body.dataset.printMode;
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  }

  return (
    <div className="space-y-6">
      <section className="no-print cbt-card p-6">
        <h2 className="text-lg font-bold text-slate-900">Absensi & Kartu</h2>
        <p className="mt-1 text-sm text-slate-600">
          Siapkan daftar hadir per mapel dan kartu peserta ujian yang siap
          dicetak atau disimpan sebagai PDF dari browser.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setView("daftar")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              section === "attendance"
                ? "cbt-nav-active"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            Daftar Hadir
          </button>
          <button
            type="button"
            onClick={() => setView("kartu")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              section === "cards"
                ? "cbt-nav-active"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            Kartu Peserta Ujian
          </button>
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="no-print rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      {section === "attendance" ? (
        <>
          <section className="no-print cbt-card p-6">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700">
                Mata Pelajaran
                <select
                  value={selectedExam?.id ?? ""}
                  onChange={(event) => {
                    setExamId(event.target.value);
                    setGroupFilter("all");
                  }}
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                >
                  {examSummaries.map((exam) => (
                    <option key={exam.id} value={exam.id}>
                      {formatExamMonitoringLabel(exam)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Jurusan / Kelas
                <select
                  value={groupFilter}
                  onChange={(event) => setGroupFilter(event.target.value)}
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                >
                  <option value="all">
                    Semua Jurusan
                    {selectedExam?.target_major
                      ? ` (${selectedExam.target_major})`
                      : ""}
                  </option>
                  {groupOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Ruang Ujian
                <input
                  value={roomName}
                  onChange={(event) => setRoomName(event.target.value)}
                  placeholder="Opsional"
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Nama Pengawas
                <input
                  value={supervisorName}
                  onChange={(event) => setSupervisorName(event.target.value)}
                  placeholder="Opsional"
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                NIP Pengawas Ruang
                <input
                  value={supervisorNip}
                  onChange={(event) => setSupervisorNip(event.target.value)}
                  placeholder="Opsional"
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Nama Kepala Sekolah
                <input
                  value={principalName}
                  onChange={(event) => setPrincipalName(event.target.value)}
                  placeholder="Nama Kepala Sekolah"
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                NIP Kepala Sekolah
                <input
                  value={principalNip}
                  onChange={(event) => setPrincipalNip(event.target.value)}
                  placeholder="Opsional"
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => printSection("attendance")}
              disabled={!selectedExam || attendanceRows.length === 0}
              className="mt-5 inline-flex h-11 items-center gap-2 rounded-md cbt-btn-primary px-4 text-sm font-semibold disabled:!bg-slate-300"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Cetak Absensi (A4)
            </button>
          </section>

          <section className="print-sheet attendance-sheet cbt-card p-6">
            <div className="flex items-center gap-4 border-b-2 border-slate-800 pb-3">
              {settings.app_logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={settings.app_logo_url}
                  alt={`Logo ${settings.app_title}`}
                  className="attendance-logo"
                />
              ) : null}
              <div className="min-w-0 flex-1 text-center">
                <p className="text-xl font-black uppercase tracking-wide text-slate-900">
                  {settings.app_title}
                </p>
                <p className="mt-1 text-sm font-bold uppercase tracking-[0.2em] text-slate-700">
                  Daftar Hadir Peserta Ujian
                </p>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
              <div>
                <dt className="inline font-semibold">Mata Pelajaran: </dt>
                <dd className="inline">{selectedExam?.title ?? "-"}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Kode Mapel: </dt>
                <dd className="inline">{selectedExam?.exam_code || "-"}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Jurusan: </dt>
                <dd className="inline">
                  {groupFilter === "all"
                    ? selectedExam?.target_major || "Semua Jurusan"
                    : groupFilter}
                </dd>
              </div>
              <div>
                <dt className="inline font-semibold">Ruang: </dt>
                <dd className="inline">{roomName.trim() || "..............."}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Hari/Tanggal: </dt>
                <dd className="inline">
                  {schedule.day}, {schedule.date}
                </dd>
              </div>
              <div>
                <dt className="inline font-semibold">Jam: </dt>
                <dd className="inline">{schedule.time}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Pengawas: </dt>
                <dd className="inline">
                  {supervisorName.trim() || "..............."}
                </dd>
              </div>
            </dl>

            <div className="overflow-x-auto print:overflow-visible">
              <table className="mt-4 w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-400 px-2 py-2">No.</th>
                    <th className="border border-slate-400 px-2 py-2">
                      Username / No. Peserta
                    </th>
                    <th className="border border-slate-400 px-2 py-2">
                      Nama Lengkap
                    </th>
                    <th className="border border-slate-400 px-2 py-2">
                      Jurusan / Kelas
                    </th>
                    <th className="border border-slate-400 px-2 py-2" colSpan={2}>
                      Tanda Tangan
                    </th>
                    <th className="border border-slate-400 px-2 py-2">
                      Keterangan
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="border border-slate-400 px-2 py-6 text-center"
                      >
                        Memuat peserta...
                      </td>
                    </tr>
                  ) : attendanceRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="border border-slate-400 px-2 py-6 text-center"
                      >
                        Tidak ada peserta untuk filter ini.
                      </td>
                    </tr>
                  ) : (
                    attendanceRows.map((row, index) => {
                      const odd = (index + 1) % 2 === 1;
                      return (
                        <tr key={row.user_id}>
                          <td className="border border-slate-400 px-2 py-3 text-center">
                            {index + 1}
                          </td>
                          <td className="border border-slate-400 px-2 py-3 font-mono">
                            {row.username || row.nisn || "-"}
                          </td>
                          <td className="border border-slate-400 px-2 py-3">
                            {row.full_name}
                          </td>
                          <td className="border border-slate-400 px-2 py-3">
                            {[row.major, row.class_name].filter(Boolean).join(" / ") ||
                              "-"}
                          </td>
                          <td className="h-12 w-[18%] border border-slate-400 px-2 py-3 text-xs text-slate-500">
                            {odd ? `${index + 1}.` : ""}
                          </td>
                          <td className="h-12 w-[18%] border border-slate-400 px-2 py-3 text-right text-xs text-slate-500">
                            {odd ? "" : `${index + 1}.`}
                          </td>
                          <td className="border border-slate-400 px-2 py-3" />
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-6 text-sm">
              <p>Jumlah Peserta: {attendanceRows.length}</p>
              <p className="mt-1">Hadir: ........</p>
              <p className="mt-1">Tidak Hadir: ........</p>
            </div>

            <div className="mt-10 grid grid-cols-2 items-start gap-12 break-inside-avoid text-sm">
              <div className="text-center">
                <p>Mengetahui,</p>
                <p className="font-semibold">Kepala Sekolah,</p>
                <div className="h-20" />
                <p className="font-bold underline underline-offset-4">
                  {principalName.trim() || "________________________"}
                </p>
                {principalNip.trim() ? (
                  <p className="mt-1">NIP. {principalNip.trim()}</p>
                ) : null}
              </div>
              <div className="text-center">
                <p>{formatPrintDate(settings.app_timezone)},</p>
                <p className="font-semibold">Pengawas Ruang,</p>
                <div className="h-20" />
                <p className="font-bold underline underline-offset-4">
                  {supervisorName.trim() || "________________________"}
                </p>
                {supervisorNip.trim() ? (
                  <p className="mt-1">NIP. {supervisorNip.trim()}</p>
                ) : null}
              </div>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="no-print cbt-card p-6">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700">
                Orientasi Kartu
                <select
                  value={cardOrientation}
                  onChange={(event) =>
                    setCardOrientation(event.target.value as CardOrientation)
                  }
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                >
                  <option value="portrait">
                    Portrait (54mm × 85.6mm)
                  </option>
                  <option value="landscape">
                    Landscape (85.6mm × 54mm)
                  </option>
                </select>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Filter Peserta
                <select
                  value={cardFilterMode}
                  onChange={(event) =>
                    setCardFilterMode(event.target.value as CardFilterMode)
                  }
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                >
                  <option value="all">Semua Siswa</option>
                  <option value="group">Per Jurusan / Kelas</option>
                  <option value="exam">Per Mapel</option>
                </select>
              </label>
              {cardFilterMode === "group" ? (
                <label className="block text-sm font-semibold text-slate-700">
                  Jurusan / Kelas
                  <select
                    value={cardGroupFilter}
                    onChange={(event) => setCardGroupFilter(event.target.value)}
                    className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                  >
                    <option value="all">Semua</option>
                    {cardGroupOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {cardFilterMode === "exam" ? (
                <label className="block text-sm font-semibold text-slate-700">
                  Mapel
                  <select
                    value={selectedCardExam?.id ?? ""}
                    onChange={(event) => setCardExamId(event.target.value)}
                    className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"
                  >
                    {examSummaries.map((exam) => (
                      <option key={exam.id} value={exam.id}>
                        {formatExamMonitoringLabel(exam)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => printSection("cards")}
              disabled={printableCards.length === 0}
              className="mt-5 inline-flex h-11 items-center gap-2 rounded-md cbt-btn-primary px-4 text-sm font-semibold disabled:!bg-slate-300"
            >
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              Cetak Kartu Ujian (A4)
            </button>
          </section>

          <div className="space-y-6">
            {cardPages.length === 0 ? (
              <section className="cbt-card p-6 text-sm text-slate-600">
                Tidak ada peserta untuk filter kartu ini.
              </section>
            ) : (
              cardPages.map((page, pageIndex) => (
                <section
                  key={`card-page-${pageIndex}`}
                  className={`print-sheet card-sheet ${cardOrientation} cbt-card overflow-x-auto p-4 print:overflow-visible`}
                >
                  <div
                    className={`exam-card-grid ${cardOrientation}`}
                  >
                    {page.map((row) => (
                      <article
                        key={row.user_id}
                        className={`exam-card ${cardOrientation}`}
                      >
                        <div className="exam-card-header">
                          {settings.app_logo_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={settings.app_logo_url}
                              alt=""
                              className="exam-card-logo"
                            />
                          ) : (
                            <div className="exam-card-logo fallback">
                              {settings.app_title.slice(0, 1)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-black uppercase tracking-wide">
                              {settings.app_title}
                            </p>
                            <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-blue-100">
                              Kartu Peserta Ujian
                            </p>
                          </div>
                        </div>
                        <div className="exam-card-body">
                          <div className="exam-card-photo">
                            {initials(row.full_name)}
                          </div>
                          <div className="exam-card-info min-w-0 flex-1">
                            <p className="text-[11px] font-black leading-tight text-slate-900">
                              {row.full_name}
                            </p>
                            <p className="mt-0.5 text-[9px] text-slate-600">
                              {[row.major, row.class_name]
                                .filter(Boolean)
                                .join(" / ") || "-"}
                            </p>
                            <div className="exam-card-credentials">
                              <div>
                                <p className="exam-card-cred-label">Username</p>
                                <p className="exam-card-cred-value">
                                  {row.username || row.nisn || "-"}
                                </p>
                              </div>
                              <div>
                                <p className="exam-card-cred-label">Password</p>
                                <p className="exam-card-cred-value">
                                  {cardPassword(row)}
                                </p>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="exam-card-footer">
                          Tahun Ajaran {academicYearLabel()} ·{" "}
                          {cardFilterMode === "exam"
                            ? selectedCardExam?.title || "Ujian Sekolah"
                            : "Ujian Sekolah"}
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
