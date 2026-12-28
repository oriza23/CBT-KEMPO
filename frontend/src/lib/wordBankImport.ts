import mammoth from "mammoth";

import { stripMcOptionsFromHtml } from "@/src/lib/questionHtml";
import type { QuestionType } from "@/src/types/cbt";

export type ParsedWordQuestion = {
  question_number: number;
  question_type: QuestionType;
  content_html: string;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  option_e: string | null;
};

export type ParsedWordBank = {
  exam_code: string;
  questions: ParsedWordQuestion[];
  rawHtml: string;
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\u00a0/g, " ");
}

function isCatatanLine(line: string): boolean {
  return /^\[CATATAN:/i.test(line.trim());
}

function stripEssayMarker(text: string): { text: string; isEssay: boolean } {
  const match = text.match(/^\[ESSAY\]\s*/i);
  if (match) {
    return { text: text.slice(match[0].length).trim(), isEssay: true };
  }
  return { text: text.trim(), isEssay: false };
}

function htmlToPlainLines(html: string): string[] {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/tr>/gi, "\n");
  const plain = decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, " "));
  return plain
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter((line) => !isCatatanLine(line));
}

function extractExamCode(html: string, lines: string[]): string {
  const codeMatch =
    html.match(/KODE\s*:\s*([A-Za-z0-9_-]+)/i) ||
    lines.join(" ").match(/KODE\s*:\s*([A-Za-z0-9_-]+)/i);
  if (!codeMatch?.[1]) {
    throw new Error(
      'Baris "KODE: ..." tidak ditemukan di awal dokumen Word.',
    );
  }
  return codeMatch[1].trim();
}

function splitHtmlByQuestions(html: string): { number: number; html: string }[] {
  const pattern = /(?:^|(?:<\/p>\s*)?<p[^>]*>|\n)\s*(\d+)\.\s+/gi;
  const matches = [...html.matchAll(pattern)];
  if (matches.length === 0) {
    return [];
  }

  const blocks: { number: number; html: string }[] = [];
  for (let index = 0; index < matches.length; index += 1) {
    const current = matches[index];
    const next = matches[index + 1];
    const number = Number(current[1]);
    const start = current.index ?? 0;
    const end = next?.index ?? html.length;
    const chunk = html.slice(start, end).trim();
    if (!Number.isInteger(number) || number <= 0) continue;
    blocks.push({ number, html: chunk });
  }
  return blocks;
}

function parseOptionsFromLines(lines: string[]): {
  stemLines: string[];
  options: Record<"A" | "B" | "C" | "D" | "E", string | null>;
  isEssay: boolean;
} {
  const options: Record<"A" | "B" | "C" | "D" | "E", string | null> = {
    A: null,
    B: null,
    C: null,
    D: null,
    E: null,
  };
  const stemLines: string[] = [];
  let isEssay = false;

  for (const line of lines) {
    if (isCatatanLine(line) || /^KODE\s*:/i.test(line)) {
      continue;
    }

    const optionMatch = line.match(/^([A-E])[.)]\s*(.*)$/i);
    if (optionMatch) {
      const key = optionMatch[1].toUpperCase() as "A" | "B" | "C" | "D" | "E";
      options[key] = optionMatch[2].trim();
      continue;
    }

    const withoutNumber = line.replace(/^\d+\.\s*/, "");
    const stemParsed = stripEssayMarker(withoutNumber);
    if (stemParsed.isEssay) {
      isEssay = true;
    }
    if (stemParsed.text) {
      stemLines.push(stemParsed.text);
    }
  }

  if (!isEssay && stemLines.length > 0) {
    const recheck = stripEssayMarker(stemLines.join(" "));
    if (recheck.isEssay) {
      isEssay = true;
      stemLines.length = 0;
      stemLines.push(recheck.text);
    }
  }

  return { stemLines, options, isEssay };
}

function buildQuestionHtml(
  stemLines: string[],
  sourceHtml: string,
  isEssay: boolean,
): string {
  const htmlWithoutEssayMarker = sourceHtml.replace(/\[ESSAY\]\s*/gi, "");
  const imgTags = [
    ...htmlWithoutEssayMarker.matchAll(/<img\b[^>]*>/gi),
  ].map((match) => match[0]);
  const stem = stemLines.join(" ").trim();

  if (!isEssay) {
    const stripped = stripMcOptionsFromHtml(htmlWithoutEssayMarker);
    const imgsFromStripped = [
      ...stripped.matchAll(/<img\b[^>]*>/gi),
    ].map((match) => match[0]);
    const allImgs = [...new Set([...imgTags, ...imgsFromStripped])];
    const stemPart = stem ? `<p>${stem}</p>` : "";
    const combined = [stemPart, ...allImgs].filter(Boolean).join("\n");
    if (combined) {
      return combined;
    }
    const fallback = stripped.trim();
    return fallback || `<p></p>`;
  }

  const html = htmlWithoutEssayMarker;
  const trimmed = html.trim();
  if (trimmed && /<[a-z][\s\S]*>/i.test(trimmed)) {
    return trimmed;
  }

  const stemPart = stem ? `<p>${stem}</p>` : "";
  const combined = [stemPart, ...imgTags].filter(Boolean).join("\n");
  return combined || `<p>Soal essay</p>`;
}

export async function parseWordBankFile(file: File): Promise<ParsedWordBank> {
  const buffer = await file.arrayBuffer();
  const result = await mammoth.convertToHtml(
    { arrayBuffer: buffer },
    {
      convertImage: mammoth.images.imgElement((image) =>
        image.read("base64").then((imageBuffer) => ({
          src: `data:${image.contentType};base64,${imageBuffer}`,
        })),
      ),
    },
  );

  const rawHtml = result.value.trim();
  if (!rawHtml) {
    throw new Error("Dokumen Word kosong atau tidak dapat dibaca.");
  }

  const lines = htmlToPlainLines(rawHtml);
  const exam_code = extractExamCode(rawHtml, lines);
  const blocks = splitHtmlByQuestions(rawHtml);

  if (blocks.length === 0) {
    throw new Error(
      "Tidak ada soal terdeteksi. Gunakan penomoran 1., 2., dst.",
    );
  }

  const questions: ParsedWordQuestion[] = blocks.map((block) => {
    const blockLines = htmlToPlainLines(block.html);
    const { stemLines, options, isEssay } = parseOptionsFromLines(blockLines);
    const question_type: QuestionType = isEssay ? "essay" : "multiple_choice";

    return {
      question_number: block.number,
      question_type,
      content_html: buildQuestionHtml(stemLines, block.html, isEssay),
      option_a: isEssay ? null : options.A,
      option_b: isEssay ? null : options.B,
      option_c: isEssay ? null : options.C,
      option_d: isEssay ? null : options.D,
      option_e: isEssay ? null : options.E,
    };
  });

  return { exam_code, questions, rawHtml };
}