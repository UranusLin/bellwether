/**
 * Reading host errors out of diagnostic events. When `__check_auth` fails,
 * the RPC's error text only says `Error(Auth, InvalidAction)`; the error the
 * account or verifier raised is in the diagnostic events.
 */
import type { xdr } from '@stellar/stellar-sdk';

/** Formats an `ScError` the way the host prints it, e.g. `Error(Contract, #3002)` or `Error(Crypto, InvalidInput)`. */
export function formatScError(e: xdr.ScError): string {
  const type = e.type.replace(/^sce/, '');
  if (e.type === 'sceContract') return `Error(${type}, #${e.contractCode})`;
  return `Error(${type}, ${e.code.name.replace(/^scec/, '')})`;
}

/** Every distinct `ScError` value in the events' topics and data, in order of appearance. */
export function errorsInEvents(events: readonly xdr.DiagnosticEvent[]): string[] {
  const found: string[] = [];
  const visit = (v: xdr.ScVal) => {
    if (v.type === 'scvError') {
      const s = formatScError(v.error);
      if (!found.includes(s)) found.push(s);
    } else if (v.type === 'scvVec' && v.vec !== null) {
      v.vec.forEach(visit);
    } else if (v.type === 'scvMap' && v.map !== null) {
      v.map.forEach((entry) => {
        visit(entry.key);
        visit(entry.val);
      });
    }
  };
  for (const d of events) {
    const body = d.event.body;
    if (body.type !== 'v0') continue;
    body.v0.topics.forEach(visit);
    visit(body.v0.data);
  }
  return found;
}
