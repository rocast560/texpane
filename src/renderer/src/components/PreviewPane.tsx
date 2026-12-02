import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompileResult } from '@shared/api';
import { loadPdf, renderPages, type Loading, type PdfDoc, type ZoomSpec } from '../pdf/render';

interface Props {
  lastGood: CompileResult | null;
  latest: CompileResult | null;
  compiling: boolean;
  hasFolder: boolean;
}

const STEP = 1.2;

export function PreviewPane({ lastGood, latest, compiling, hasFolder }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const pagesEl = useRef<HTMLDivElement>(null);
  const shown = useRef<Loading | null>(null);
  const doc = useRef<PdfDoc | null>(null);
  const token = useRef(0);
  const scale = useRef(1);
  const [zoom, setZoom] = useState<ZoomSpec>({ fit: true });
  const [error, setError] = useState<string | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const paint = useCallback(async (d: PdfDoc) => {
    const my = ++token.current;
    const sc = scroller.current;
    const host = pagesEl.current;
    if (!sc || !host) return;
    try {
      const width = Math.max(200, sc.clientWidth - 32);
      const result = await renderPages(d, width, zoomRef.current, () => my !== token.current);
      if (!result) return;
      const oldScale = scale.current;
      const top = sc.scrollTop;
      host.replaceChildren(...result.pages);
      sc.scrollTop = top * (result.scale / oldScale);
      scale.current = result.scale;
      setError(null);
    } catch (e) {
      if (my === token.current) setError((e as Error).message);
    }
  }, []);

  // New PDF: load it, render off-screen, swap in.
  useEffect(() => {
    const bytes = lastGood?.pdf;
    if (!bytes) {
      token.current++;
      pagesEl.current?.replaceChildren();
      shown.current?.cancel();
      shown.current = null;
      doc.current = null;
      return;
    }
    const next = loadPdf(bytes);
    token.current++;
    let cancelled = false;
    let swapped = false;
    next.promise
      .then(async (d) => {
        if (cancelled) return;
        await paint(d);
        if (cancelled) return;
        shown.current?.cancel(); // the previous document is no longer on screen
        shown.current = next;
        doc.current = d;
        swapped = true;
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      });
    return () => {
      cancelled = true;
      if (!swapped) next.cancel();
    };
  }, [lastGood?.seq, lastGood?.pdf, paint]);

  // Zoom changes and pane resizes re-render the current document.
  useEffect(() => {
    if (doc.current) void paint(doc.current);
  }, [zoom, paint]);

  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    let t: number | undefined;
    let width = sc.clientWidth;
    const ro = new ResizeObserver(() => {
      if (!zoomRef.current.fit || Math.abs(sc.clientWidth - width) < 4) return;
      width = sc.clientWidth;
      window.clearTimeout(t);
      t = window.setTimeout(() => doc.current && void paint(doc.current), 150);
    });
    ro.observe(sc);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, [paint]);

  const stepZoom = (f: number) =>
    setZoom({ fit: false, scale: Math.min(5, Math.max(0.25, scale.current * f)) });

  const failed = latest && !latest.ok && !latest.cancelled;
  const errors = latest ? latest.diagnostics.filter((d) => d.severity === 'error').length : 0;
  const pct = Math.round(scale.current * 100);

  return (
    <div className="preview-pane">
      <div className="pane-header">
        <span className="pane-title">Preview</span>
        <span className={`dot ${compiling ? 'dot-busy' : ''}`} title={compiling ? 'Compiling' : ''} />
        <span className="spacer" />
        <button className="mini" onClick={() => stepZoom(1 / STEP)} title="Zoom out">
          −
        </button>
        <span className="zoom-label">{zoom.fit ? 'Fit' : `${pct}%`}</span>
        <button className="mini" onClick={() => stepZoom(STEP)} title="Zoom in">
          +
        </button>
        <button className={`mini ${zoom.fit ? 'on' : ''}`} onClick={() => setZoom({ fit: true })}>
          Fit width
        </button>
      </div>
      <div className="preview-body">
        <div className="preview-scroll" ref={scroller}>
          <div className="pdf-pages" ref={pagesEl} />
          {!lastGood && (
            <div className="empty">
              {!hasFolder ? 'Open a folder to see a preview' : compiling ? 'Compiling…' : failed ? 'No PDF yet' : 'Waiting for the first compile'}
            </div>
          )}
          {error && <div className="empty empty-error">Can't show the PDF: {error}</div>}
        </div>
        {failed && (
          <div className="badge badge-fail">
            Compile failed{errors > 0 ? ` · ${errors} error${errors === 1 ? '' : 's'}` : ''}
          </div>
        )}
      </div>
    </div>
  );
}
