import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface MenuItem { label: string; hint?: string; onSelect: () => void; disabled?: boolean; divider?: boolean }

export function Menu({ label, icon, items, title }: { label: string; icon?: ReactNode; items: MenuItem[]; title: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', down); window.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className="tb-btn" title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {icon}<span>{label}</span><span className="caret">▾</span>
      </button>
      {open && (
        <div className="menu-list" role="menu">
          {items.map((it, i) => it.divider ? <hr key={i} /> : (
            <button key={i} role="menuitem" className="menu-item" disabled={it.disabled} onClick={() => { setOpen(false); it.onSelect(); }}>
              <span>{it.label}</span>{it.hint && <kbd>{it.hint}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
