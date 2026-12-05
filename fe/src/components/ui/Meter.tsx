import { cn } from '@/lib/utils';

interface MeterProps {
  /** 0 to 100 */
  value: number;
  label?: string;
  className?: string;
}

/** A 2px track with an azure fill. Moves by transform, never by width. */
export default function Meter({ value, label, className }: MeterProps) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cn('progress-bar', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
      aria-label={label}
    >
      <div className="progress-bar-fill" style={{ transform: `scaleX(${v / 100})` }} />
    </div>
  );
}
