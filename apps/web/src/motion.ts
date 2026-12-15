/**
 * The page's small animations, played with anime.js. React always renders
 * the final state; these only animate *towards* it, so with reduced motion,
 * before anime.js has loaded, or if it fails to load, the final state is
 * simply there.
 *
 * anime.js is imported on demand, into its own chunk.
 */
type Anime = typeof import('./motion-lib');

let lib: Promise<Anime> | undefined;

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Starts loading anime.js (after first paint) unless motion is reduced. */
export function preloadMotion(): void {
  if (!prefersReducedMotion()) void load();
}

function load(): Promise<Anime | undefined> {
  if (prefersReducedMotion()) return Promise.resolve(undefined);
  lib ??= import('./motion-lib');
  return lib.catch(() => undefined);
}

/**
 * Counts a number up from zero in place. Returns a function that cancels the
 * count, including one whose anime.js has not loaded yet, so an older count
 * can never write over a newer value. The element's text is set to the final
 * value first, and the count always ends on it.
 */
export function countUp(el: HTMLElement | null, value: number, format: (n: number) => string, delay = 0): () => void {
  if (el === null) return () => {};
  const text = el.firstChild;
  if (text instanceof Text) text.nodeValue = format(value);
  if (!(value > 0)) return () => {};
  let cancelled = false;
  let cancel: (() => void) | undefined;
  void load().then((m) => {
    if (!cancelled) cancel = m?.countUp(el, value, format, delay);
  });
  return () => {
    cancelled = true;
    cancel?.();
  };
}

/** Draws the strokes of an SVG mark, in order. */
export function drawMark(svg: SVGElement | null, delay = 0): void {
  if (svg === null) return;
  void load().then((m) => m?.drawMark(svg, delay));
}

/** A refusal: the mark is drawn fast with a short sideways jolt. */
export function refuseMark(svg: SVGElement | null, delay = 0): void {
  if (svg === null) return;
  void load().then((m) => m?.refuseMark(svg, delay));
}

/** Grows an element in from nothing along one axis. */
export function growIn(el: HTMLElement | null, axis: 'x' | 'y', delay = 0): void {
  if (el === null) return;
  void load().then((m) => m?.growIn(el, axis, delay));
}

/** Draws a strike line across a retired rule. */
export function strike(el: HTMLElement | null): void {
  if (el === null) return;
  void load().then((m) => m?.strike(el));
}
