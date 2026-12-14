/**
 * The to-scale byte comparison: every bar is drawn on one shared scale, so
 * its length is proportional to its byte count.
 */

export interface Segment {
  readonly label: string;
  readonly bytes: number;
}

export interface Bar {
  readonly id: string;
  readonly label: string;
  readonly segments: readonly Segment[];
  /** Drawn as an outline: something that is not written on chain. */
  readonly ghost?: boolean;
}

export interface ScaledSegment extends Segment {
  /** Start and width as a percentage of the scale. */
  readonly start: number;
  readonly width: number;
}

export interface ScaledBar extends Bar {
  readonly total: number;
  readonly width: number;
  readonly scaled: readonly ScaledSegment[];
}

export function total(bar: Bar): number {
  return bar.segments.reduce((n, s) => n + s.bytes, 0);
}

/** Scales bars against `max` bytes (default: the largest bar). */
export function scaleBars(bars: readonly Bar[], max = Math.max(...bars.map(total))): ScaledBar[] {
  if (!(max > 0)) throw new Error('scale maximum must be positive');
  return bars.map((bar) => {
    let offset = 0;
    const scaled = bar.segments.map((s) => {
      if (!Number.isInteger(s.bytes) || s.bytes < 0) throw new Error(`invalid byte count ${s.bytes}`);
      const seg = { ...s, start: (offset / max) * 100, width: (s.bytes / max) * 100 };
      offset += s.bytes;
      return seg;
    });
    return { ...bar, total: offset, width: (offset / max) * 100, scaled };
  });
}

/** Ruler ticks every `step` bytes from 0 up to `max`, as positions in percent. */
export function ticks(max: number, step: number): { bytes: number; at: number }[] {
  if (!(step > 0) || !(max > 0)) throw new Error('step and max must be positive');
  const out: { bytes: number; at: number }[] = [];
  for (let b = 0; b <= max; b += step) out.push({ bytes: b, at: (b / max) * 100 });
  return out;
}

/** How many times larger `a` is than `b`, rounded: ratio(5261, 64) → 82. */
export function ratio(a: number, b: number): number {
  return Math.round(a / b);
}
