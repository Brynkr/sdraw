import { useEffect, useRef, useState } from 'react';
import type { Material } from '../core/model';
import { useStore } from '../core/store';

const fmt = (v: number, decimals: number) => String(Number(v.toFixed(decimals)));

interface NumFieldProps {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  unit?: string;
  disabled?: boolean;
  readOnly?: boolean;
}

/** Number input that commits on blur / Enter (one undo step), clamps to range, reverts on Esc or junk. */
export function NumField({ label, value, onCommit, min = -Infinity, max = Infinity, step = 0.05, decimals = 2, unit = 'm', disabled, readOnly }: NumFieldProps) {
  const [text, setText] = useState(fmt(value, decimals));
  const [focused, setFocused] = useState(false);
  const [bad, setBad] = useState(false);
  useEffect(() => { if (!focused) { setText(fmt(value, decimals)); setBad(false); } }, [value, focused, decimals]);

  const commit = () => {
    const n = Number(text.replace(',', '.'));
    if (!isFinite(n) || text.trim() === '') { setText(fmt(value, decimals)); setBad(false); return; }
    const c = Math.min(max, Math.max(min, n));
    setText(fmt(c, decimals));
    setBad(false);
    if (Math.abs(c - value) > 1e-9) onCommit(c);
  };
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input
          type="text"
          inputMode="decimal"
          className={bad ? 'invalid' : undefined}
          value={text}
          disabled={disabled}
          readOnly={readOnly}
          aria-label={label}
          title={isFinite(min) && isFinite(max) ? `${label} (${min} to ${max} ${unit})` : label}
          onFocus={(e) => { setFocused(true); e.currentTarget.select(); }}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value.replace(',', '.'));
            setBad(!isFinite(n) || n < min || n > max);
          }}
          onBlur={() => { setFocused(false); commit(); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
            else if (e.key === 'Escape') { setText(fmt(value, decimals)); setBad(false); (e.target as HTMLInputElement).blur(); e.stopPropagation(); }
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const n = Number(text.replace(',', '.'));
              const base = isFinite(n) ? n : value;
              const c = Math.min(max, Math.max(min, base + (e.key === 'ArrowUp' ? step : -step)));
              setText(fmt(c, decimals));
            }
          }}
        />
        {unit && <span className="unit">{unit}</span>}
      </span>
    </label>
  );
}

interface TextFieldProps { label: string; value: string; onCommit: (v: string) => void; disabled?: boolean }
export function TextField({ label, value, onCommit, disabled }: TextFieldProps) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(value); }, [value, focused]);
  const commit = () => {
    const t = text.trim();
    if (!t) { setText(value); return; }
    if (t !== value) onCommit(t);
  };
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input
          type="text"
          value={text}
          disabled={disabled}
          aria-label={label}
          onFocus={() => setFocused(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { setFocused(false); commit(); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            else if (e.key === 'Escape') { setText(value); (e.target as HTMLInputElement).blur(); e.stopPropagation(); }
          }}
        />
      </span>
    </label>
  );
}

/** Colour input that edits live as one undo step (transaction closed when the picker closes). */
export function ColorField({ material, label }: { material: Material; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  const matRef = useRef(material);
  matRef.current = material;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const end = () => {
      if (active.current) { active.current = false; useStore.getState().commitTransaction(); }
    };
    el.addEventListener('change', end);
    el.addEventListener('blur', end);
    return () => { el.removeEventListener('change', end); el.removeEventListener('blur', end); end(); };
  }, []);
  return (
    <input
      ref={ref}
      type="color"
      className="color-input"
      value={material.color}
      aria-label={label ?? `Colour of ${material.name}`}
      title={label ?? `Colour of ${material.name}`}
      onChange={(e) => {
        const s = useStore.getState();
        if (!active.current) { active.current = true; s.beginTransaction(); }
        s.upsertMaterial({ ...matRef.current, color: e.target.value });
      }}
    />
  );
}

/** Row of colour swatches to pick a material. */
export function MaterialPicker({ value, onChange, kinds, label }: { value: string; onChange: (id: string) => void; kinds: Material['kind'][]; label: string }) {
  const materials = useStore((s) => s.doc.project.materials);
  const list = Object.values(materials).filter((m) => kinds.includes(m.kind) || m.id === value);
  const current = materials[value];
  return (
    <div className="field field-wide">
      <span className="field-label">{label}</span>
      <div className="swatches" role="radiogroup" aria-label={label}>
        {list.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={m.id === value}
            className={'swatch' + (m.id === value ? ' active' : '')}
            style={{ background: m.color }}
            title={m.name}
            aria-label={m.name}
            onClick={() => onChange(m.id)}
          />
        ))}
      </div>
      <span className="swatch-name">{current?.name ?? value}</span>
    </div>
  );
}
