import { useEffect, useRef } from 'react';
import { countUp, growIn } from '../motion';

/** A number that counts up once when it first appears. The DOM always holds the final text. */
export function CountUp({ value, format, delay = 0, className }: { value: number; format: (n: number) => string; delay?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => countUp(ref.current, value, format, delay), [value, format, delay]);
  return (
    <span ref={ref} className={className} data-value={value}>
      {format(value)}
    </span>
  );
}

/** A to-scale bar: `bytes` out of `max`, grown once when it first appears. */
export function SizeBar({ bytes, max, label, delay = 0 }: { bytes: number; max: number; label: string; delay?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => growIn(ref.current, 'x', delay), [delay]);
  const pct = Math.max(0.4, (bytes / max) * 100);
  return (
    <span className="sizebar" role="img" aria-label={label}>
      <span ref={ref} className="sizebar-fill" style={{ width: `${pct}%` }} />
    </span>
  );
}
