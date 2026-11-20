import { useState } from 'react';
import { useStore } from '../core/store';
import { useDialogs, confirmDialog } from './dialogs';
import { NumField } from './fields';

export default function LevelsPanel() {
  const levels = useStore((s) => s.doc.project.levels);
  const activeId = useStore((s) => s.ui.activeLevelId);
  const { setActiveLevel, updateLevel, deleteLevel } = useStore.getState();
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const active = levels.find((l) => l.id === activeId) ?? levels[0];
  const finish = (id: string, ok: boolean) => {
    setEditing(null);
    const t = text.trim();
    if (ok && t) updateLevel(id, { name: t });
  };
  return (
    <section className="panel">
      <h3>Levels
        <button className="mini" title="Add level" aria-label="Add level" onClick={() => useDialogs.getState().setAddLevel(true)}>+ Add</button>
      </h3>
      <ul className="level-list">
        {[...levels].reverse().map((l) => (
          <li key={l.id} className={l.id === active.id ? 'active' : ''}>
            {editing === l.id ? (
              <input autoFocus value={text} aria-label="Level name" onChange={(e) => setText(e.target.value)} onBlur={() => finish(l.id, true)}
                onKeyDown={(e) => { if (e.key === 'Enter') finish(l.id, true); if (e.key === 'Escape') finish(l.id, false); }} />
            ) : (
              <button className="level-btn" aria-pressed={l.id === active.id} title="Click to activate, double-click to rename"
                onClick={() => setActiveLevel(l.id)} onDoubleClick={() => { setText(l.name); setEditing(l.id); }}>
                {l.name}<span className="dim"> {l.elevation.toFixed(1)} m</span>
              </button>
            )}
            <button className="icon-btn" title="Rename level" aria-label={`Rename ${l.name}`} onClick={() => { setText(l.name); setEditing(l.id); }}>✎</button>
            <button className="icon-btn" disabled={levels.length <= 1} title="Delete level" aria-label={`Delete ${l.name}`}
              onClick={() => void confirmDialog({ title: 'Delete level?', message: `Delete "${l.name}" with its walls, openings and rooms? You can undo this.`, confirmLabel: 'Delete', danger: true }).then((ok) => { if (ok) deleteLevel(l.id); })}>🗑</button>
          </li>
        ))}
      </ul>
      <NumField label="Elevation" value={active.elevation} min={-10} max={100} onCommit={(v) => updateLevel(active.id, { elevation: v })} />
      <NumField label="Height" value={active.height} min={1} max={10} onCommit={(v) => updateLevel(active.id, { height: v })} />
    </section>
  );
}
