import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from "docx";

function bodyLine(text: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text })],
  });
}

/** Generate dan unduh `template-soal-cbt.docx` (format selaras dengan parser mammoth). */
export async function downloadWordBankTemplate(): Promise<void> {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: "Template Bank Soal CBT",
            heading: HeadingLevel.HEADING_2,
          }),
          new Paragraph({
            children: [
              new TextRun({ text: "KODE: ", bold: true }),
              new TextRun({ text: "MAT-X", bold: true }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: "[CATATAN: Untuk soal Pilihan Ganda tulis opsi A. sampai E. | Untuk soal Essay tulis penanda [ESSAY] tepat setelah nomor soal tanpa opsi A-E | Hapus baris catatan ini atau biarkan saja.]",
                italics: true,
                color: "666666",
                size: 20,
              }),
            ],
          }),
          new Paragraph({ children: [new TextRun({ text: "" })] }),
          bodyLine("1. Berapakah hasil dari 25 + 15 × 2?"),
          bodyLine("A. 80"),
          bodyLine("B. 55"),
          bodyLine("C. 50"),
          bodyLine("D. 60"),
          bodyLine("E. 45"),
          new Paragraph({ children: [new TextRun({ text: "" })] }),
          bodyLine(
            "2. Perhatikan rumus/gambar berikut ini. [Tempelkan screenshot rumus di sini]",
          ),
          bodyLine("A. Opsi A"),
          bodyLine("B. Opsi B"),
          bodyLine("C. Opsi C"),
          bodyLine("D. Opsi D"),
          bodyLine("E. Opsi E"),
          new Paragraph({ children: [new TextRun({ text: "" })] }),
          bodyLine(
            "3. [ESSAY] Jelaskan secara singkat fungsi router dalam jaringan komputer!",
          ),
          new Paragraph({ children: [new TextRun({ text: "" })] }),
          bodyLine(
            "4. [ESSAY] Tentukan langkah penyelesaian dari persamaan pada gambar berikut! [Tempelkan gambar di sini]",
          ),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "template-soal-cbt.docx";
  link.click();
  URL.revokeObjectURL(url);
}