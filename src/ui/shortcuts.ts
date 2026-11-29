import { useEffect } from 'react';
import { useStore } from '../core/store';
import { getViewer } from '../core/bridge';
import { openProject, saveProject } from './actions';

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'color', 'range'].includes(type);
  }
  return false;
}

/** Global keyboard shortcuts (SPEC section 4.5). Call once from App. */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const typing = isTyping(e.target);

      if (mod && !e.altKey) {
        if (key === 's') { e.preventDefault(); void saveProject(e.shiftKey); return; }
        if (typing) return; // let inputs keep native undo/redo etc.
        if (key === 'o') { e.preventDefault(); void openProject(); return; }
        if (key === 'z') { e.preventDefault(); if (e.shiftKey) s.redo(); else s.undo(); return; }
        if (key === 'y') { e.preventDefault(); s.redo(); return; }
        return;
      }
      if (typing || e.altKey || s.ui.walkMode || s.ui.welcomeOpen) return;
      if (document.querySelector('.modal-backdrop')) return;

      switch (key) {
        case 'v': s.setTool('select'); break;
        case 'w': s.setTool('wall'); break;
        case 'd': s.setTool('door'); break;
        case 'n': s.setTool('window'); break;
        case 'r': s.setTool('room'); break;
        case 'b': s.setTool('boundary'); break;
        case '1': s.setViewMode('2d'); break;
        case '2': s.setViewMode('3d'); break;
        case '3': s.setViewMode('split'); break;
        case 'f': getViewer()?.fit(); window.dispatchEvent(new Event('hr:fit-plan')); break;
        case 't': getViewer()?.setPreset('top'); break;
        case 'i': getViewer()?.setPreset('iso'); break;
        case 'delete':
        case 'backspace':
          if (s.ui.selection.id) { e.preventDefault(); s.deleteSelection(); }
          break;
        default: return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
