/** The anime.js side of motion.ts, loaded on demand. */
import { animate } from 'animejs/animation';
import { createDrawable } from 'animejs/svg';

const EASE = 'outQuart';

/**
 * Counts up to `value`. Returns a cancel function, which stops the count
 * without writing (the caller writes the current value). Ends on the final
 * text in every case: on completion, and at once if the tab is or becomes
 * hidden, where animation frames stop.
 */
export function countUp(el: HTMLElement, value: number, format: (n: number) => string, delay: number): () => void {
  const text = el.firstChild;
  if (!(text instanceof Text) || document.visibilityState === 'hidden') return () => {};
  const final = format(value);
  const state = { v: 0 };
  let over = false;
  const stop = () => {
    over = true;
    animation.cancel();
    document.removeEventListener('visibilitychange', onHidden);
  };
  const finish = () => {
    if (over) return;
    stop();
    text.nodeValue = final;
  };
  const onHidden = () => {
    if (document.visibilityState === 'hidden') finish();
  };
  const animation = animate(state, {
    v: value,
    duration: 1100,
    delay,
    ease: 'outExpo',
    onUpdate: () => {
      if (!over && text.isConnected) text.nodeValue = format(Math.round(state.v));
    },
    onComplete: finish,
  });
  document.addEventListener('visibilitychange', onHidden);
  text.nodeValue = format(0);
  return () => {
    if (!over) stop();
  };
}

function strokes(svg: SVGElement): SVGGeometryElement[] {
  return [...svg.querySelectorAll<SVGGeometryElement>('[data-draw]')];
}

export function drawMark(svg: SVGElement, delay: number): void {
  const parts = strokes(svg);
  if (parts.length === 0) return;
  for (const [i, d] of createDrawable(parts).entries()) {
    animate(d, { draw: { from: '0 0', to: '0 1' }, duration: 520, delay: delay + i * 180, ease: EASE });
  }
  const fills = svg.querySelectorAll<SVGElement>('[data-fill]');
  if (fills.length > 0) animate(fills, { opacity: { from: 0, to: 1 }, duration: 300, delay: delay + parts.length * 180 + 200, ease: EASE });
}

export function refuseMark(svg: SVGElement, delay: number): void {
  const parts = strokes(svg);
  for (const [i, d] of createDrawable(parts).entries()) {
    animate(d, { draw: { from: '0 0', to: '0 1' }, duration: 260, delay: delay + i * 120, ease: 'outCubic' });
  }
  animate(svg, { x: [{ to: -3, duration: 60 }, { to: 3, duration: 80 }, { to: 0, duration: 90 }], delay: delay + parts.length * 120 + 60, ease: 'linear' });
}

export function growIn(el: HTMLElement, axis: 'x' | 'y', delay: number): void {
  const scale = axis === 'x' ? 'scaleX' : 'scaleY';
  animate(el, { [scale]: { from: 0, to: 1 }, opacity: { from: 0, to: 1 }, duration: 700, delay, ease: EASE });
}

export function strike(el: HTMLElement): void {
  animate(el, { scaleX: { from: 0, to: 1 }, duration: 600, ease: EASE });
}
