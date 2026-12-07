import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultSelection, orderViewList, type DetectedView } from '../io/plandetect';
import { PdfRenderer } from '../io/plandetect/browser';
import { createFromDetection, pdfUnderlayInstead } from './actions';
import { useDialogs, type PdfImportState } from './dialogs';
import { NumField } from './fields';

/** Page picker used by the "tracing underlay" fallback. */
function PagePicker({ state, page, setPage }: { state: PdfImportState; page: number; setPage: (p: number) => void }) {
  const sheets = state.result?.sheets ?? [];
  const count = state.result?.pageCount ?? 1;
  return (
    <label className="field">
      <span className="field-label">Underlay page</span>
      <select value={page} onChange={(e) => setPage(Number(e.target.value))} aria-label="PDF page for the tracing underlay">
        {Array.from({ length: count }, (_, i) => i + 1).map((p) => {
          const t = sheets.find((s) => s.page === p)?.title;
          return <option key={p} value={p}>{`Page ${p}${t ? ` - ${t}` : ''}`}</option>;
        })}
      </select>
    </label>
  );
}

function Thumb({ src }: { src?: string }) {
  return src ? <img className="pdf-thumb" src={src} alt="" /> : <div className="pdf-thumb pdf-thumb-empty" aria-hidden="true" />;
}

export default function PdfImportDialog({ state }: { state: PdfImportState }) {
  const close = useDialogs((s) => s.closePdfImport);
  const result = state.result;
  const [order, setOrder] = useState<string[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [height, setHeight] = useState(2.4);
  const [page, setPage] = useState(1);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const busy = state.phase === 'building';

  // initial order/selection when the result arrives
  useEffect(() => {
    if (!result) return;
    setOrder(orderViewList(result.views).map((v) => v.id));
    setChecked(new Set(defaultSelection(result)));
    setPage(result.views[0]?.page ?? result.sheets.find((s) => !s.excluded)?.page ?? 1);
  }, [result]);

  // thumbnails
  const renderer = useRef<PdfRenderer | null>(null);
  useEffect(() => {
    if (!result || !result.views.length) return;
    let alive = true;
    const r = new PdfRenderer(state.data);
    renderer.current = r;
    (async () => {
      for (const v of result.views) {
        try {
          const url = await r.thumbnail(v, 260);
          if (!alive) return;
          setThumbs((t) => ({ ...t, [v.id]: url }));
        } catch { /* thumbnails are optional */ }
      }
    })();
    return () => { alive = false; renderer.current = null; r.destroy(); };
  }, [result, state.data]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy && !useDialogs.getState().confirm) { e.preventDefault(); close(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, close]);

  const rows = useMemo(() => order.map((id) => result?.views.find((v) => v.id === id)).filter((v): v is DetectedView => !!v), [order, result]);
  const selected = rows.filter((v) => checked.has(v.id));
  const move = (id: string, dir: -1 | 1) => setOrder((o) => {
    const i = o.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= o.length) return o;
    const n = [...o];
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });
  const toggle = (id: string) => setChecked((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const backdropClose = (e: React.PointerEvent) => { if (e.target === e.currentTarget && !busy && state.phase !== 'scanning') close(); };

  return (
    <div className="modal-backdrop top-modal" onPointerDown={backdropClose}>
      <div className="modal dialog pdf-dialog" role="dialog" aria-label="Import plans from PDF">
        <h2>Import plans from PDF</h2>
        <p className="dim">{state.name}</p>

        {state.phase === 'scanning' && (
          <>
            <p role="status">{state.message}</p>
            <div className="pdf-progress" aria-hidden="true"><div className="pdf-progress-bar" /></div>
            <div className="dialog-actions"><button onClick={close}>Cancel</button></div>
          </>
        )}

        {state.phase === 'error' && (
          <>
            <p className="error-text">{state.error}</p>
            <div className="dialog-actions"><button className="primary" onClick={close}>Close</button></div>
          </>
        )}

        {state.phase === 'empty' && result && (
          <>
            <p>No floor plans could be detected in this PDF ({result.pageCount} sheet{result.pageCount === 1 ? '' : 's'} scanned). Automatic detection needs vector (CAD-exported) drawings with a floor-plan sheet; scanned or photographed plans cannot be read this way.</p>
            <p className="dim">You can still use a page as a tracing underlay: set the scale by clicking two points of known distance, then draw the walls over it.</p>
            <PagePicker state={state} page={page} setPage={setPage} />
            <div className="dialog-actions">
              <button onClick={close}>Cancel</button>
              <button className="primary" onClick={() => void pdfUnderlayInstead(state.name, state.data, page)}>Use as tracing underlay</button>
            </div>
          </>
        )}

        {(state.phase === 'review' || busy) && result && (
          <>
            <p className="dim">Scanned {result.pageCount} sheets and found {result.views.length} plan view{result.views.length === 1 ? '' : 's'}. Choose the floors to build, lowest first.</p>
            {result.warnings.map((w) => <p key={w} className="dim">{w}</p>)}
            <ul className="pdf-views">
              {rows.map((v, i) => {
                const on = checked.has(v.id);
                const levelNo = on ? selected.indexOf(v) + 1 : 0;
                return (
                  <li key={v.id} className={on ? 'pdf-view on' : 'pdf-view'}>
                    <input type="checkbox" checked={on} disabled={busy} onChange={() => toggle(v.id)} aria-label={`Include ${v.viewTitle ?? 'plan'} from page ${v.page}`} />
                    <Thumb src={thumbs[v.id]} />
                    <div className="pdf-view-info">
                      <strong>{v.viewTitle ?? 'Untitled plan'}</strong>
                      <span className="dim">Sheet {v.page}: {v.sheetTitle || 'untitled'} | scale {v.scale ? `1:${v.scale}` : '?'}{v.scaleAssumed ? ' (assumed)' : ''}</span>
                      <span className="dim">{v.size.w.toFixed(1)} x {v.size.h.toFixed(1)} m | {v.counts.walls} walls, {v.counts.doors} doors, {v.counts.windows} windows, {v.counts.rooms} rooms</span>
                      {v.warnings.map((w) => <span key={w} className="dim pdf-warn">{w}</span>)}
                    </div>
                    <div className="pdf-view-order">
                      <span className="dim">{on ? `Level ${levelNo}` : 'Skipped'}</span>
                      <button className="icon-btn" disabled={busy || i === 0} title="Move down a level" aria-label={`Move ${v.viewTitle ?? 'plan'} earlier`} onClick={() => move(v.id, -1)}>▲</button>
                      <button className="icon-btn" disabled={busy || i === rows.length - 1} title="Move up a level" aria-label={`Move ${v.viewTitle ?? 'plan'} later`} onClick={() => move(v.id, 1)}>▼</button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="dim">
              Roof: {result.roof?.hip ? 'hip' : 'gable'}{result.roof?.pitchDeg != null ? `, ${result.roof.pitchDeg}° pitch (from the drawings)` : ''}
              {result.views.some((v) => checked.has(v.id) && v.roofOutline) ? '. Eave outline read from the plan.' : ''}
            </p>
            <NumField label="Default wall height" value={height} min={1.8} max={6} onCommit={setHeight} disabled={busy} />
            <p className="dim">Each level keeps the matching PDF region as a tracing underlay. Detection can miss or mislabel walls, so check the result.</p>
            <div className="pdf-footer">
              <PagePicker state={state} page={page} setPage={setPage} />
              <button disabled={busy} onClick={() => void pdfUnderlayInstead(state.name, state.data, page)}>Use as tracing underlay instead</button>
            </div>
            <div className="dialog-actions">
              <button disabled={busy} onClick={close}>Cancel</button>
              <button className="primary" disabled={busy || !selected.length} onClick={() => void createFromDetection(selected, height)}>{busy ? 'Building...' : `Create 3D model${selected.length ? ` (${selected.length} level${selected.length === 1 ? '' : 's'})` : ''}`}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
