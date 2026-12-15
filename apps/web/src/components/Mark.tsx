/** Small inline marks, drawn for this page. Decorative unless labelled. */

export function BellMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="mark-bell">
      <path
        d="M16 3.5c-.9 0-1.6.7-1.6 1.6v1.1C10.2 7 7.6 10.6 7.6 14.8v5.6L5 24.2h22l-2.6-3.8v-5.6c0-4.2-2.6-7.8-6.8-8.6V5.1c0-.9-.7-1.6-1.6-1.6Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M5 24.2h22" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="16" cy="27" r="1.9" fill="currentColor" />
    </svg>
  );
}

/** A struck-through circle: a refusal. */
export function RefusedMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="mark-refused">
      <circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M3 11 11 3" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

/** A filled diamond: a confirmed transaction. */
export function ConfirmedMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="mark-confirmed">
      <path d="M6 1 11 6 6 11 1 6Z" fill="currentColor" />
    </svg>
  );
}

/**
 * The stamp put on a ledger entry for each confirmed transaction: a diamond
 * outline drawn, then filled. Strokes marked data-draw are drawn in order.
 */
export function ConfirmStamp({ svgRef }: { svgRef?: (el: SVGSVGElement | null) => void }) {
  return (
    <svg ref={svgRef} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="stamp stamp-confirmed">
      <path data-fill d="M9 3.2 14.8 9 9 14.8 3.2 9Z" fill="currentColor" />
      <path data-draw d="M9 1 17 9 9 17 1 9Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/** The stamp for a refusal: a circle drawn, then struck through. */
export function RefuseStamp({ svgRef }: { svgRef?: (el: SVGSVGElement | null) => void }) {
  return (
    <svg ref={svgRef} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="stamp stamp-refused">
      <circle data-draw cx="9" cy="9" r="7.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path data-draw d="M3.6 14.4 14.4 3.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
