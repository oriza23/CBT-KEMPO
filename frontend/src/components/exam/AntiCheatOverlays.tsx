import { Lock, Maximize, TriangleAlert } from "lucide-react";

/** Watermark diagonal tipis agar hasil screenshot/foto soal tetap terlacak. */
export function ExamWatermark({ text }: { text: string }) {
  if (!text) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="exam-watermark"
      className="pointer-events-none absolute inset-0 z-10 select-none overflow-hidden opacity-[0.04]"
    >
      <div
        className="absolute -inset-1/2 flex flex-wrap content-start justify-center gap-x-12 gap-y-16"
        style={{ transform: "rotate(-30deg)" }}
      >
        {Array.from({ length: 240 }, (_, index) => (
          <span key={index} className="whitespace-nowrap text-lg font-bold text-black">
            {text}
          </span>
        ))}
      </div>
    </div>
  );
}

export function FullscreenGate({
  isReturning,
  onEnter,
}: {
  isReturning: boolean;
  onEnter: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900 px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fullscreen-title"
    >
      <div className="w-full max-w-md cbt-card p-6 text-center">
        <Maximize className="mx-auto h-10 w-10 text-blue-600" aria-hidden="true" />
        <h2 id="fullscreen-title" className="mt-3 text-lg font-bold text-slate-900">
          {isReturning ? "Anda keluar dari layar penuh" : "Ujian dikerjakan dalam layar penuh"}
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Keluar dari layar penuh, pindah tab, atau membuka aplikasi lain dicatat sebagai
          pelanggaran.
        </p>
        <button
          type="button"
          onClick={onEnter}
          className="mt-6 h-11 rounded-full bg-[#007bff] px-6 text-sm font-bold text-white hover:bg-[#0069d9]"
        >
          {isReturning ? "Kembali ke Layar Penuh" : "Mulai dalam Layar Penuh"}
        </button>
      </div>
    </div>
  );
}

export function ViolationWarning({
  count,
  max,
  reason,
  onClose,
}: {
  count: number;
  max: number;
  reason: string;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-red-950/80 px-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="violation-title"
    >
      <div className="w-full max-w-md rounded-2xl border-4 border-red-600 bg-white p-6 text-center shadow-2xl">
        <TriangleAlert className="mx-auto h-12 w-12 text-red-600" aria-hidden="true" />
        <h2 id="violation-title" className="mt-3 text-lg font-black text-red-700">
          Peringatan {count}/{max}: Dilarang meninggalkan halaman ujian!
        </h2>
        <p className="mt-2 text-sm text-slate-700">Terdeteksi: {reason}.</p>
        <p className="mt-1 text-sm text-slate-600">
          Jika mencapai {max} pelanggaran, ujian akan dikunci.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-6 h-11 rounded-full bg-red-600 px-6 text-sm font-bold text-white hover:bg-red-700"
        >
          Saya Mengerti
        </button>
      </div>
    </div>
  );
}

export function LockedScreen({
  count,
  max,
  remaining,
  isChecking,
  onCheck,
}: {
  count: number;
  max: number;
  remaining: string;
  isChecking: boolean;
  onCheck: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900 px-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="locked-title"
    >
      <div className="w-full max-w-lg cbt-card p-8 text-center">
        <Lock className="mx-auto h-14 w-14 text-red-600" aria-hidden="true" />
        <h2 id="locked-title" className="mt-4 text-xl font-black text-slate-900">
          Ujian Terkunci Sementara
        </h2>
        <p className="mt-2 text-base font-semibold text-slate-700">
          Silakan hubungi Pengawas/Proktor untuk membuka kunci.
        </p>
        <p className="mt-3 text-sm text-slate-600">
          Pelanggaran {count}/{max}. Jawaban yang sudah tersimpan tetap aman. Waktu ujian terus
          berjalan.
        </p>
        <p className="mt-4 font-mono text-2xl font-bold tabular-nums text-slate-900">{remaining}</p>
        <button
          type="button"
          onClick={onCheck}
          disabled={isChecking}
          className="mt-6 h-11 rounded-full bg-[#007bff] px-6 text-sm font-bold text-white hover:bg-[#0069d9] disabled:opacity-60"
        >
          {isChecking ? "Memeriksa..." : "Periksa Status Kunci"}
        </button>
      </div>
    </div>
  );
}
