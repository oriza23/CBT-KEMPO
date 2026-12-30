type ViolationBadgeProps = {
  hasSession: boolean;
  count: number;
  max: number;
  isLocked: boolean;
  reason: string | null;
  total: number;
  unlockCount: number;
};

/** Hijau 0, kuning 1..max-1, merah saat mencapai batas/terkunci. Alasan terakhir ada di tooltip. */
export default function ViolationBadge({
  hasSession,
  count,
  max,
  isLocked,
  reason,
  total,
  unlockCount,
}: ViolationBadgeProps) {
  if (!hasSession) return <span className="text-slate-400">—</span>;

  const tooltip = reason ? `Alasan terakhir: ${reason}` : "Belum ada pelanggaran";
  const tone = isLocked || count >= max
    ? "bg-red-600 text-white"
    : count > 0
      ? "bg-amber-100 text-amber-900"
      : "bg-green-100 text-green-800";
  const text = isLocked
    ? `Terkunci (${count}/${max})`
    : count > 0
      ? `${count}/${max}`
      : "0";

  return (
    <div className="flex flex-col items-start gap-1">
      <span
        title={tooltip}
        className={`inline-flex cursor-help whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${tone}`}
      >
        {text}
      </span>
      {total > 0 ? (
        <span className="whitespace-nowrap text-[11px] font-medium text-slate-600">
          Total {total}× · dibuka {unlockCount}×
        </span>
      ) : null}
    </div>
  );
}
