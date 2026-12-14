import { useEffect, useRef, useState } from 'react';
import { SENT, STORED } from '../bars';
import { bytes, groupDigits } from '../format';
import { ratio, scaleBars, ticks, total, type Bar } from '../scale';
import { ML_DSA_65_SIG_DATA, SIZES } from '../sizes';

const MAX = Math.max(...[...STORED, ...SENT].map(total));

/**
 * The page's figure: what each kind of key puts on chain, every bar on one
 * shared byte scale. The bars draw once, when the figure first scrolls into
 * view (not at all with reduced motion).
 */
export function ByteScale() {
  const ref = useRef<HTMLElement>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (el === null || typeof IntersectionObserver === 'undefined') {
      setRevealed(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setRevealed(true);
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const capAt = (SIZES.accountKeyDataCap / MAX) * 100;

  return (
    <figure className={`scale${revealed ? ' is-revealed' : ''}`} ref={ref} aria-labelledby="scale-title">
      <h2 id="scale-title" className="section-title">
        What gets written on chain, <em>to scale</em>
      </h2>
      <p className="scale-lede">
        Each bar’s length is its size in bytes, on one shared scale. A post-quantum signature is about {ratio(SIZES.mlDsa65Signature, SIZES.ed25519Signature)}{' '}
        times an ed25519 one, and its public key is too large for the account to keep, so the account stores a 33-byte fingerprint and every
        signature brings the key along.
      </p>

      <div className="ruler" aria-hidden="true">
        {ticks(MAX, 1000).map((t) => (
          <span key={t.bytes} className="tick" style={{ left: `${t.at}%` }}>
            <span className="tick-label">{t.bytes === 0 ? '0' : `${t.bytes / 1000}k`}</span>
          </span>
        ))}
        <span className="tick tick-end" style={{ left: '100%' }}>
          <span className="tick-label">{groupDigits(MAX)} B</span>
        </span>
      </div>

      <BarGroup title="Stored in the account" bars={STORED} capAt={capAt} />
      <BarGroup title="Sent with every authorization" bars={SENT} />

      <figcaption className="scale-caption">
        Sizes from FIPS 204 and the account code. The account keeps a signer’s key data, at most {SIZES.accountKeyDataCap} bytes; an ML-DSA-65
        authorization carries {groupDigits(ML_DSA_65_SIG_DATA)} bytes. Bars shorter than a hairline are drawn as one.
      </figcaption>
    </figure>
  );
}

function BarGroup({ title, bars, capAt }: { title: string; bars: readonly Bar[]; capAt?: number }) {
  const scaled = scaleBars(bars, MAX);
  return (
    <div className="bar-group">
      <h3 className="bar-group-title">{title}</h3>
      <ul className="bars">
        {scaled.map((bar, i) => (
          <li key={bar.id} className={`bar-row${bar.ghost ? ' is-ghost' : ''}`} style={{ ['--i' as string]: i }}>
            <span className="bar-label">
              {bar.label}
              <span className="bar-bytes">{bytes(bar.total)}</span>
            </span>
            <span className="bar-track" role="img" aria-label={`${bar.label}: ${bytes(bar.total)}`}>
              <span className="bar-fill" style={{ width: `${bar.width}%` }}>
                {bar.scaled.map((s, j) => (
                  <span
                    key={s.label}
                    className={`bar-seg seg-${bar.id}-${j}`}
                    style={{ width: `${(s.bytes / bar.total) * 100}%` }}
                    title={`${s.label}: ${bytes(s.bytes)}`}
                  />
                ))}
              </span>
              {bar.ghost === true && capAt !== undefined && (
                <span className="cap" style={{ left: `${capAt}%` }} aria-hidden="true">
                  <span className="cap-label">{SIZES.accountKeyDataCap} B: the most the account keeps</span>
                </span>
              )}
            </span>
            {bar.scaled.length > 1 && (
              <span className="bar-legend" aria-hidden="true">
                {bar.scaled.map((s) => (
                  <span key={s.label} style={{ left: `${s.start}%` }}>
                    {s.label} {bytes(s.bytes)}
                  </span>
                ))}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
