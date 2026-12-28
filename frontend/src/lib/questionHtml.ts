import type { QuestionType } from "@/src/types/cbt";

/** Awal baris opsi PG: A–E dengan `.` atau `)`, toleran spasi / &nbsp; di depan. */
const MC_OPTION_LINE =
  /^[\s\u00a0]*(?:&nbsp;)*(?:&#160;)*[A-E][.)](?:\s|\u00a0|&nbsp;|&#160;)*/i;

const MC_OPTION_PLAIN =
  /^[A-E][.)](?:\s|\u00a0)*\S*/i;

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&#160;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\u00a0/g, " ");
}

function normalizePlainLine(plain: string): string {
  return decodeHtmlEntities(plain).replace(/\s+/g, " ").trim();
}

function plainTextFromHtmlFragment(inner: string): string {
  return normalizePlainLine(inner.replace(/<[^>]+>/g, " "));
}

export function isMcOptionPlainText(plain: string): boolean {
  const normalized = normalizePlainLine(plain);
  if (!normalized) return false;
  return MC_OPTION_LINE.test(normalized) || MC_OPTION_PLAIN.test(normalized);
}

function removeEmptyTags(html: string): string {
  let result = html;
  const emptyBlock =
    /<(?:p|div|li|span)[^>]*>\s*(?:&nbsp;|&#160;|\u00a0|<br\s*\/?>|\s)*<\/(?:p|div|li|span)>/gi;
  let previous = "";
  while (previous !== result) {
    previous = result;
    result = result.replace(emptyBlock, "");
  }
  return result.replace(/\s+$/g, "").trim();
}

function stripOptionsInParagraphInner(inner: string): string | null {
  if (!/<br\s*\/?>/i.test(inner)) {
    const plain = plainTextFromHtmlFragment(inner);
    if (isMcOptionPlainText(plain)) return null;
    return inner;
  }

  const segments = inner.split(/<br\s*\/?>/i);
  const kept = segments.filter((segment) => {
    const plain = plainTextFromHtmlFragment(segment);
    if (!plain) return false;
    return !isMcOptionPlainText(plain);
  });

  if (kept.length === 0) return null;
  return kept.join("<br />");
}

function stripWithRegex(html: string): string {
  let result = html;

  result = result.replace(
    /<p([^>]*)>([\s\S]*?)<\/p>/gi,
    (match, attrs: string, inner: string) => {
      const cleaned = stripOptionsInParagraphInner(inner);
      if (cleaned === null) return "";
      if (cleaned === inner) return match;
      return `<p${attrs}>${cleaned}</p>`;
    },
  );

  result = result.replace(
    /<li([^>]*)>([\s\S]*?)<\/li>/gi,
    (match, attrs: string, inner: string) => {
      const cleaned = stripOptionsInParagraphInner(inner);
      if (cleaned === null) return "";
      if (cleaned === inner) return match;
      return `<li${attrs}>${cleaned}</li>`;
    },
  );

  result = result.replace(
    /<div([^>]*)>([\s\S]*?)<\/div>/gi,
    (match, attrs: string, inner: string) => {
      if (/<(?:p|div|li|table|ul|ol|img)\b/i.test(inner)) {
        return match;
      }
      const plain = plainTextFromHtmlFragment(inner);
      if (isMcOptionPlainText(plain)) return "";
      return match;
    },
  );

  // Opsi tanpa <p> (sering pada baris terakhir, mis. E. 45)
  result = result.replace(
    /<\/p>\s*([A-E][.)]\s*[^\n<]+)(?=\s*(?:<|$))/gi,
    "</p>",
  );
  result = result.replace(
    /(?:^|>)\s*([A-E][.)]\s*[^\n<]+)\s*(?=<|$)/gim,
    (match, optionText: string) => {
      return isMcOptionPlainText(normalizePlainLine(optionText)) ? "" : match;
    },
  );

  return removeEmptyTags(result);
}

function stripWithDom(html: string): string {
  const doc = new DOMParser().parseFromString(
    `<div id="cbt-root">${html}</div>`,
    "text/html",
  );
  const root = doc.getElementById("cbt-root");
  if (!root) {
    return stripWithRegex(html);
  }

  const candidates = [
    ...root.querySelectorAll("p"),
    ...root.querySelectorAll("li"),
  ];

  for (const el of candidates) {
    const cleaned = stripOptionsInParagraphInner(el.innerHTML);
    if (cleaned === null) {
      el.remove();
      continue;
    }
    if (cleaned !== el.innerHTML) {
      el.innerHTML = cleaned;
    }
  }

  root.querySelectorAll("div").forEach((el) => {
    if (el.querySelector("p, li, img, table, ul, ol")) {
      return;
    }
    const plain = plainTextFromHtmlFragment(el.innerHTML);
    if (isMcOptionPlainText(plain)) {
      el.remove();
    }
  });

  let serialized = root.innerHTML;
  serialized = stripWithRegex(serialized);
  return removeEmptyTags(serialized);
}

/** Hapus paragraf/list opsi A–E dari HTML soal pilihan ganda. */
export function stripMcOptionsFromHtml(html: string): string {
  if (!html.trim()) {
    return html;
  }

  let result =
    typeof DOMParser !== "undefined"
      ? stripWithDom(html)
      : stripWithRegex(html);

  // Pass akhir agar E (atau opsi lain) di baris terakhir tidak terlewat
  result = stripWithRegex(result);

  return removeEmptyTags(result);
}

/** Bersihkan `content_html` sebelum ditampilkan ke siswa / preview proktor. */
export function cleanQuestionHtml(
  html: string,
  questionType: QuestionType | string,
): string {
  if (questionType !== "multiple_choice") {
    return html;
  }
  return stripMcOptionsFromHtml(html);
}