/** Formatting for numbers, fees and addresses. No dependencies. */

/** 1234567 → "1,234,567". */
export function groupDigits(n: bigint | number): string {
  const s = typeof n === 'bigint' ? n.toString() : Math.trunc(n).toString();
  const neg = s.startsWith('-');
  const digits = neg ? s.slice(1) : s;
  return `${neg ? '-' : ''}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** Stroops as XLM with all seven decimals: 23158n → "0.0023158". */
export function stroopsToXlm(stroops: bigint): string {
  const neg = stroops < 0n;
  const a = neg ? -stroops : stroops;
  return `${neg ? '-' : ''}${a / 10_000_000n}.${(a % 10_000_000n).toString().padStart(7, '0')}`;
}

/** Stroops as a short XLM amount without trailing zeros: 50000000n → "5". */
export function xlm(stroops: bigint): string {
  return stroopsToXlm(stroops).replace(/\.?0+$/, '');
}

export function bytes(n: number): string {
  return `${groupDigits(n)} B`;
}

/** "CAAVTMCB…HKN4": keeps the first 8 and last 4 characters. */
export function shorten(id: string, head = 8, tail = 4): string {
  return id.length <= head + tail + 1 ? id : `${id.slice(0, head)}…${id.slice(-tail)}`;
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}
