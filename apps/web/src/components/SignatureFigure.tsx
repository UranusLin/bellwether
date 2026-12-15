import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EXPLORER_TX } from '../config';
import { groupDigits } from '../format';
import { drawMark, prefersReducedMotion } from '../motion';
import { ConfirmStamp } from './Mark';
import type { LatestSignatures, SeenSignature } from '../signatures';
import { SIZES } from '../sizes';
import { STEP_IDS } from '../ledger';
import type { SlabId, Slabs, SlabsData } from '../figure/slabs';

export type FigureMode = 'pending' | '3d' | 'fallback';

/** Whether this browser can give the page a WebGL context, tested on a throwaway canvas whose context is then released. */
function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/** The key data an account stores for one ML-DSA key, as read back from the chain. */
export interface StoredKey {
  /** "A" or "B". */
  readonly account: string;
  /** The session key it belongs to, e.g. "ML-DSA key A". */
  readonly key: string;
  readonly hex: string;
}

const SIZES_BY_SLAB: Record<SlabId, number> = {
  ed: SIZES.ed25519Signature,
  mlSig: SIZES.mlDsa65Signature,
  mlPk: SIZES.mlDsa65PublicKey,
  stored: SIZES.mlDsaKeyData,
};

const LABELS: Record<SlabId, string> = {
  ed: 'ed25519 signature',
  mlSig: 'ML-DSA-65 signature',
  mlPk: 'ML-DSA-65 public key, sent with each signature',
  stored: 'kept by the account',
};

function label(id: SlabId, stored: StoredKey | undefined): string {
  return id === 'stored' && stored !== undefined ? `kept by account ${stored.account}` : LABELS[id];
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
}

/**
 * The signatures as objects: one tile per byte. Drawn in 3D (three.js, loaded
 * on demand) when the browser offers WebGL; otherwise `fallback` (the 2D
 * to-scale figure) is shown in its place.
 */
export function SignatureFigure({
  latest,
  stored,
  onMode,
  fallback,
}: {
  latest: LatestSignatures;
  /** The key data read back from the chain for the ML-DSA key the figure shows, or the last one read back while that is pending. */
  stored: StoredKey | undefined;
  onMode: (mode: FigureMode) => void;
  fallback: ReactNode;
}) {
  const [mode, setMode] = useState<FigureMode>('pending');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const labelRefs = useRef<Partial<Record<SlabId, HTMLSpanElement | null>>>({});
  const slabs = useRef<Slabs | null>(null);

  // Keyed on which signature and which state, so a new phase message with the same data does not restart the animation.
  const ml0 = latest.mlDsa;
  const ed0 = latest.ed25519;
  const storedKeyData = stored?.hex;
  const data: SlabsData = useMemo(() => {
    const ml = ml0;
    const ed = ed0;
    const stored = storedKeyData === undefined ? undefined : hexToBytes(storedKeyData);
    return {
      ed: ed === undefined ? { state: 'fips' } : { bytes: ed.signature, state: ed.status },
      mlSig: ml === undefined ? { state: 'fips' } : { bytes: ml.signature, state: ml.status },
      mlPk: ml?.publicKey === undefined ? { state: 'fips' } : { bytes: ml.publicKey, state: ml.status },
      stored: stored === undefined || stored.length !== SIZES.mlDsaKeyData ? { state: 'fips' } : { bytes: stored, state: 'confirmed' },
    };
  }, [ml0?.txHash, ml0?.status, ed0?.txHash, ed0?.status, storedKeyData]);
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => onMode(mode), [mode, onMode]);

  // Load three.js after first paint; fall back to the 2D figure if WebGL is missing or fails.
  useEffect(() => {
    if (!webglAvailable()) {
      setMode('fallback');
      return;
    }
    let live = true;
    let cleanup = () => {};
    const start = () =>
      import('../figure/slabs')
        .then(({ Slabs }) => {
          const canvas = canvasRef.current;
          const box = boxRef.current;
          if (!live || canvas === null || box === null) return;
          const motion = !prefersReducedMotion();
          const s = new Slabs(canvas, {
            sizes: SIZES_BY_SLAB,
            motion,
            onFrame: (anchors) => {
              for (const id of Object.keys(anchors) as SlabId[]) {
                const el = labelRefs.current[id];
                const a = anchors[id];
                if (el) el.style.transform = `translate(${Math.round(a.x)}px, ${Math.round(a.y)}px)`;
              }
            },
          });
          slabs.current = s;
          s.set(dataRef.current);
          // If the GPU drops the context (driver reset, too many contexts), the
          // canvas goes blank: switch to the 2D figure for good rather than
          // leave labels and caption over nothing.
          const onLost = (e: Event) => {
            e.preventDefault();
            cleanup();
            if (live) setMode('fallback');
          };
          canvas.addEventListener('webglcontextlost', onLost);
          const ro = new ResizeObserver(() => s.resize(box.clientWidth, box.clientHeight));
          ro.observe(box);
          s.resize(box.clientWidth, box.clientHeight);
          let onScreen = true;
          const sync = () => s.setVisible(onScreen && document.visibilityState === 'visible');
          const io = new IntersectionObserver((entries) => {
            onScreen = entries.some((e) => e.isIntersecting);
            sync();
          });
          io.observe(box);
          document.addEventListener('visibilitychange', sync);
          const move = (e: PointerEvent) => {
            const r = box.getBoundingClientRect();
            s.setPointer(Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1)), Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1)));
          };
          if (motion) box.addEventListener('pointermove', move);
          let cleaned = false;
          cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            canvas.removeEventListener('webglcontextlost', onLost);
            ro.disconnect();
            io.disconnect();
            document.removeEventListener('visibilitychange', sync);
            box.removeEventListener('pointermove', move);
            s.dispose();
            slabs.current = null;
          };
          setMode('3d');
        })
        .catch(() => live && setMode('fallback'));
    const idle = requestAnimationFrame(() => void start());
    return () => {
      live = false;
      cancelAnimationFrame(idle);
      cleanup();
    };
  }, []);

  useEffect(() => {
    slabs.current?.set(data);
  }, [data, mode]);

  if (mode === 'fallback') return <>{fallback}</>;

  const ml = latest.mlDsa;
  const ed = latest.ed25519;
  return (
    <figure className="sigfig" data-mode={mode} data-ml={ml?.status ?? 'fips'} data-motion={prefersReducedMotion() ? 'static' : 'moving'} aria-labelledby="sigfig-title">
      <h2 id="sigfig-title" className="visually-hidden">
        Signatures, one tile per byte
      </h2>
      <div className="sigfig-stage" ref={boxRef} role="img" aria-label={altText(latest, stored)}>
        <canvas ref={canvasRef} className="sigfig-canvas" />
        <div className="sigfig-labels" aria-hidden="true">
          {(Object.keys(LABELS) as SlabId[]).map((id) => (
            <span key={id} className={`sigfig-label sigfig-label-${id}`} ref={(el) => void (labelRefs.current[id] = el)}>
              <span className="sigfig-label-inner">
                <b>{groupDigits(SIZES_BY_SLAB[id])} B</b> {label(id, stored)}
                {id === 'mlSig' && ml !== undefined && <SlabStatus key={`${ml.txHash}-${ml.status}`} status={ml.status} />}
              </span>
            </span>
          ))}
        </div>
      </div>
      <figcaption className="sigfig-caption">
        <p className="sigfig-key">
          <span className="sigfig-tile" aria-hidden="true" /> One tile is one byte, drawn to scale:{' '}
          <strong>{groupDigits(SIZES.ed25519Signature)}</strong> bytes for an ed25519 signature,{' '}
          <strong>{groupDigits(SIZES.mlDsa65Signature)}</strong> for ML-DSA-65. Behind them, the{' '}
          {groupDigits(SIZES.mlDsa65PublicKey)}-byte public key travels with every ML-DSA signature, while the account keeps only{' '}
          {SIZES.mlDsaKeyData} bytes: a tag and the key’s SHA-256.
        </p>
        <p className="sigfig-source" aria-live="polite">
          {ml === undefined ? (
            ed === undefined ? (
              <>Sizes from FIPS 204. Every tile is the same height until this session signs: then height and tone show each byte’s value.</>
            ) : (
              <>
                The ed25519 tiles now show the bytes of a real signature from this session: {sigRef(ed)}. Taller and darker means a larger byte
                value. The ML-DSA-65 tiles fill in at step 3.
              </>
            )
          ) : (
            <>
              These are the bytes of the ML-DSA-65 signature that {ml.signer} made in {sigRef(ml)}. Taller and darker means a larger byte value.
              {ed !== undefined &&
                (ed.txHash !== ml.txHash ? (
                  <> The ed25519 tiles come from {sigRef(ed)}.</>
                ) : (
                  <> The ed25519 tiles come from the same transaction, signed by {ed.signer}.</>
                ))}
            </>
          )}
          {(ml !== undefined || ed !== undefined || stored !== undefined) && (
            <>
              {' '}
              <StoredNote stored={stored} showing={ml?.signer} />
            </>
          )}
        </p>
      </figcaption>
    </figure>
  );
}

/** Under the ML-DSA slab: whether its signature is on chain yet. */
function SlabStatus({ status }: { status: SeenSignature['status'] }) {
  const ref = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    if (status === 'confirmed') drawMark(ref.current, 300);
  }, [status]);
  return status === 'confirmed' ? (
    <span className="slab-status is-cast">
      <ConfirmStamp svgRef={(el) => void (ref.current = el)} /> cast into the ledger
    </span>
  ) : (
    <span className="slab-status">signed, waiting for the ledger</span>
  );
}

function sigRef(s: SeenSignature) {
  const step = STEP_IDS.indexOf(s.step);
  return (
    <>
      transaction{' '}
      <a href={`${EXPLORER_TX}${s.txHash}`} target="_blank" rel="noreferrer" className="sigfig-hash">
        {s.txHash.slice(0, 8)}…
        <span className="visually-hidden"> (full hash {s.txHash}; opens stellar.expert in a new tab)</span>
      </a>{' '}
      of step {step}, {s.status === 'confirmed' ? 'confirmed on testnet' : 'submitted and waiting for the ledger to close'}
    </>
  );
}

/** Says whose key data the 33 tiles show, and whether it belongs to the key whose signature is shown. */
function StoredNote({ stored, showing }: { stored: StoredKey | undefined; showing: string | undefined }) {
  if (stored === undefined) return <>The {SIZES.mlDsaKeyData} key-data tiles stay flat until an account’s ML-DSA rule is read back from the chain.</>;
  const own = `The ${SIZES.mlDsaKeyData} key-data tiles are what account ${stored.account} stores for ${stored.key}, read back from the chain`;
  if (showing === undefined || showing === stored.key) return <>{own}.</>;
  return (
    <>
      {own}; what is stored for {showing} has not been read back from the chain yet.
    </>
  );
}

function altText(latest: LatestSignatures, stored: StoredKey | undefined): string {
  const base = `Four slabs of tiles, one tile per byte: an ed25519 signature, ${SIZES.ed25519Signature} tiles; an ML-DSA-65 signature, ${groupDigits(SIZES.mlDsa65Signature)} tiles; the ML-DSA-65 public key sent with it, ${groupDigits(SIZES.mlDsa65PublicKey)} tiles; and the ${SIZES.mlDsaKeyData} bytes an account stores for an ML-DSA key.`;
  const ml = latest.mlDsa;
  const keyData =
    stored === undefined
      ? 'The stored key data has not been read back from the chain yet.'
      : `The stored key data shows the real bytes account ${stored.account} stores for ${stored.key}, read back from the chain${ml !== undefined && ml.signer !== stored.key ? `; the data stored for ${ml.signer} has not been read back yet` : ''}.`;
  if (ml === undefined) return `${base} ${keyData}${latest.ed25519 === undefined ? ' The signature tiles are all the same height: sizes only.' : ''}`;
  return `${base} Tile heights show the bytes of the session's real ML-DSA-65 signature from ${ml.signer}, ${ml.status} in transaction ${ml.txHash}. ${keyData}`;
}
