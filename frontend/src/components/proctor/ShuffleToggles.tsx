"use client";

export type ShuffleSettings = {
  shuffle_questions: boolean;
  shuffle_options: boolean;
};

const ITEMS = [
  ["shuffle_questions", "Acak Urutan Soal"],
  ["shuffle_options", "Acak Urutan Jawaban (A–E)"],
] as const;

export default function ShuffleToggles({
  value,
  onChange,
  disabled = false,
  className = "flex flex-wrap gap-x-6 gap-y-2",
}: {
  value: ShuffleSettings;
  onChange: (patch: Partial<ShuffleSettings>) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      {ITEMS.map(([key, label]) => (
        <label
          key={key}
          className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap text-sm font-medium normal-case text-slate-700"
        >
          <input
            type="checkbox"
            checked={value[key]}
            disabled={disabled}
            onChange={(event) => onChange({ [key]: event.target.checked })}
            className="h-4 w-4 accent-[#007bff] disabled:opacity-60"
          />
          {label}
        </label>
      ))}
    </div>
  );
}
