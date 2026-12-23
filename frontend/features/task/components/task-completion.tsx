// Each segment is one task. At higher volumes use a continuous arc instead
// of drawing separators that are too close together to distinguish.
export function TaskCompletion({ completed, total, compact = false }: {
  completed: number; total: number; compact?: boolean;
}) {
  const percent = total ? (completed / total) * 100 : 0;
  const segments = !compact && total > 1 && total <= 24 ? total : 0;
  const ring = <svg viewBox="0 0 100 100" className={compact ? "size-4" : "size-full"} fill="none" aria-hidden>
    <g transform="rotate(-90 50 50)" strokeWidth={compact ? 14 : 9}>
      <circle cx="50" cy="50" r="42" stroke="var(--border)" />
      <circle cx="50" cy="50" r="42" stroke="var(--primary)" pathLength="100" strokeDasharray={percent + " 100"} />
      {Array.from({ length: segments }, (_, i) => (
        <path key={i} d="M 86 50 H 98" transform={"rotate(" + i * 360 / segments + " 50 50)"}
          stroke="var(--background)" strokeWidth="2" />
      ))}
    </g>
  </svg>;

  if (compact) return ring;
  const rounded = Math.round(percent);
  return <div className="relative grid size-36 place-items-center justify-self-center @xl:size-40"
    role="progressbar" aria-label="할 일 완료율" aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={rounded} aria-valuetext={total + "건 중 " + completed + "건 완료"}>
    {ring}
    <span className="absolute text-3xl font-semibold tracking-[-0.015em] tabular-nums">{rounded}%</span>
  </div>;
}
