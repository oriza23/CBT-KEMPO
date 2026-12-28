import * as XLSX from "xlsx";

export type ExcelBankExamRow = {
  kode_mapel: string;
  nama_mapel: string;
  kategori: string;
  target_jurusan: string;
  jumlah_soal: number;
  durasi_menit: number;
};

export type ExcelBankStudentRow = {
  nisn: string;
  username: string;
  password: string;
  nama_lengkap: string;
  kelas: string;
  jurusan: string;
};

export type ExcelBankAnswerKeyRow = {
  kode_mapel: string;
  nomor_soal: number;
  tipe_soal: string;
  kunci_jawaban: string;
};

export type ParsedExcelBank = {
  exams: ExcelBankExamRow[];
  students: ExcelBankStudentRow[];
  answer_keys: ExcelBankAnswerKeyRow[];
};

const MAPEL_HEADERS = [
  "kode_mapel",
  "nama_mapel",
  "kategori",
  "target_jurusan",
  "jumlah_soal",
  "durasi_menit",
] as const;

const PESERTA_HEADERS = [
  "nisn",
  "username",
  "password",
  "nama_lengkap",
  "kelas",
  "jurusan",
] as const;

const KUNCI_HEADERS = [
  "kode_mapel",
  "nomor_soal",
  "tipe_soal",
  "kunci_jawaban",
] as const;

const DEFAULT_DURASI_MENIT = 60;

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/^\uFEFF/, "");
}

function cellString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  return String(value).trim();
}

function parsePositiveInt(
  raw: string,
  fallback: number,
  allowFallback: boolean,
): number {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (allowFallback) return fallback;
    return NaN;
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
    return NaN;
  }
  return value;
}

function parseSheetRows<T extends Record<string, string>>(
  workbook: XLSX.WorkBook,
  sheetName: string,
  requiredHeaders: readonly string[],
): T[] {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error(`Sheet "${sheetName}" tidak ditemukan.`);
  }

  const matrix = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, {
    header: 1,
    defval: "",
  }) as (string | number)[][];

  if (matrix.length === 0) {
    return [];
  }

  const headers = matrix[0].map((cell) => normalizeKey(cellString(cell)));
  const missing = requiredHeaders.filter((header) => !headers.includes(header));
  if (missing.length > 0) {
    throw new Error(
      `Sheet ${sheetName}: kolom wajib kurang (${missing.join(", ")}).`,
    );
  }

  return matrix.slice(1).flatMap((row) => {
    const record = Object.fromEntries(
      headers.map((header, index) => [header, cellString(row[index])]),
    ) as Record<string, string>;

    const hasData = requiredHeaders.some((header) => record[header]);
    if (!hasData) {
      return [];
    }

    const mapped = Object.fromEntries(
      requiredHeaders.map((header) => [header, record[header] ?? ""]),
    ) as T;

    return [mapped];
  });
}

/** Bandingkan jumlah_soal di MAPEL dengan jumlah baris kunci per kode_mapel. */
export function getExcelBankWarnings(parsed: ParsedExcelBank): string[] {
  const warnings: string[] = [];

  for (const exam of parsed.exams) {
    const code = exam.kode_mapel.trim();
    if (!code || exam.jumlah_soal <= 0) {
      continue;
    }

    const keysForExam = parsed.answer_keys.filter(
      (row) => row.kode_mapel.trim() === code,
    );
    const uniqueNumbers = new Set(keysForExam.map((row) => row.nomor_soal)).size;

    if (uniqueNumbers !== exam.jumlah_soal) {
      warnings.push(
        `Mapel ${code}: ada ${uniqueNumbers} kunci jawaban di sheet KUNCI_JAWABAN, sedangkan jumlah_soal = ${exam.jumlah_soal}.`,
      );
    }
  }

  return warnings;
}

export function parseExcelBankFile(buffer: ArrayBuffer): ParsedExcelBank {
  const workbook = XLSX.read(buffer, { type: "array" });

  const mapelRows = parseSheetRows<Record<(typeof MAPEL_HEADERS)[number], string>>(
    workbook,
    "MAPEL",
    MAPEL_HEADERS,
  );
  const pesertaRows = parseSheetRows<
    Record<(typeof PESERTA_HEADERS)[number], string>
  >(workbook, "PESERTA", PESERTA_HEADERS);
  const kunciRows = parseSheetRows<
    Record<(typeof KUNCI_HEADERS)[number], string>
  >(workbook, "KUNCI_JAWABAN", KUNCI_HEADERS);

  const exams: ExcelBankExamRow[] = mapelRows.map((row) => {
    const durasi = parsePositiveInt(row.durasi_menit, DEFAULT_DURASI_MENIT, true);
    if (Number.isNaN(durasi)) {
      throw new Error(
        `Durasi menit tidak valid untuk kode mapel ${row.kode_mapel || "(kosong)"}.`,
      );
    }

    const jumlah = parsePositiveInt(row.jumlah_soal, 0, true);
    if (Number.isNaN(jumlah)) {
      throw new Error(
        `Jumlah soal tidak valid untuk kode mapel ${row.kode_mapel || "(kosong)"}.`,
      );
    }

    return {
      kode_mapel: row.kode_mapel,
      nama_mapel: row.nama_mapel,
      kategori: row.kategori || "normatif",
      target_jurusan: row.target_jurusan,
      jumlah_soal: jumlah,
      durasi_menit: durasi,
    };
  });

  const students: ExcelBankStudentRow[] = pesertaRows.map((row) => ({
    nisn: row.nisn,
    username: row.username,
    password: row.password,
    nama_lengkap: row.nama_lengkap,
    kelas: row.kelas,
    jurusan: row.jurusan,
  }));

  const answer_keys: ExcelBankAnswerKeyRow[] = kunciRows.map((row) => {
    const nomor = Number(row.nomor_soal);
    if (!Number.isInteger(nomor) || nomor <= 0) {
      throw new Error(
        `Nomor soal tidak valid pada kunci mapel ${row.kode_mapel || "(kosong)"}.`,
      );
    }
    return {
      kode_mapel: row.kode_mapel,
      nomor_soal: nomor,
      tipe_soal: row.tipe_soal || "multiple_choice",
      kunci_jawaban: row.kunci_jawaban,
    };
  });

  return { exams, students, answer_keys };
}

export function downloadExcelBankTemplate(): void {
  const workbook = XLSX.utils.book_new();

  const mapelSheet = XLSX.utils.aoa_to_sheet([
    [...MAPEL_HEADERS],
    ["MAT-X", "Matematika Wajib", "normatif", "", 40, 90],
    ["RPL-PROD", "Produk Web", "produktif", "RPL", 30, 120],
  ]);
  XLSX.utils.book_append_sheet(workbook, mapelSheet, "MAPEL");

  const pesertaSheet = XLSX.utils.aoa_to_sheet([
    [...PESERTA_HEADERS],
    [
      "1234567890",
      "siswa1",
      "siswa123",
      "Budi Santoso",
      "XII RPL 1",
      "RPL",
    ],
  ]);
  XLSX.utils.book_append_sheet(workbook, pesertaSheet, "PESERTA");

  const kunciSheet = XLSX.utils.aoa_to_sheet([
    [...KUNCI_HEADERS],
    ["MAT-X", 1, "multiple_choice", "C"],
    ["MAT-X", 2, "multiple_choice", "B"],
    ["MAT-X", 3, "essay", "Jelaskan konsep limit"],
  ]);
  XLSX.utils.book_append_sheet(workbook, kunciSheet, "KUNCI_JAWABAN");

  XLSX.writeFile(workbook, "template-bank-soal-cbt.xlsx");
}