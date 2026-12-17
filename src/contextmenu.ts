// Right-click menu on the canvas: the common actions for the shape under the cursor
// (or for the drawing, on an empty spot).

import {
  app, select, selectedShapes, editSelection, deleteSelection, duplicate, copySelection, cutSelection, paste, hasClipboard,
  arrange, moveSelectionToLayer, moveSelectionToLevel, addRoom, undo, redo, canUndo, canRedo,
} from './app';
import { shapeLabel, TYPE_LABEL, type Shape } from './model';
import { setTool, shapeAt, editText } from './tools';
import { run } from './commands';
import { MOD, isMac } from './platform';
import type { PEvent } from './tools';
import type { Pt } from './geom';

export type MenuItem =
  | { label: string; action?: () => void; keys?: string; disabled?: boolean; danger?: boolean; checked?: boolean; submenu?: MenuItem[] }
  | 'sep';

let current: { close(): void } | null = null;

export function closeMenu() {
  current?.close();
}

/** Show a menu at a screen position. Arrow keys move, Enter picks, Esc or a click elsewhere closes. */
export function showMenu(at: Pt, items: MenuItem[]) {
  closeMenu();
  const menus: HTMLElement[] = [];
  /** The item that opened each submenu (menus[i + 1] was opened by openers[i]). */
  const openers: HTMLElement[] = [];
  const close = () => {
    for (const m of menus) m.remove();
    menus.length = 0;
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
    window.removeEventListener('wheel', close, true);
    if (current === handle) current = null;
    document.getElementById('canvas')?.focus();
  };
  const handle = { close };
  current = handle;

  /** Build one menu level; depth 0 is the main menu. */
  const build = (list: MenuItem[], pos: Pt, depth: number, alignRight?: number) => {
    while (menus.length > depth) menus.pop()!.remove();
    const el = document.createElement('div');
    el.className = 'ctx-menu';
    el.setAttribute('role', 'menu');
    for (const it of list) {
      if (it === 'sep') {
        const s = document.createElement('div');
        s.className = 'sep';
        el.append(s);
        continue;
      }
      const b = document.createElement('button');
      b.setAttribute('role', 'menuitem');
      b.className = [it.danger ? 'danger' : '', it.submenu ? 'has-sub' : '', it.checked ? 'checked' : ''].filter(Boolean).join(' ');
      b.disabled = !!it.disabled;
      const label = document.createElement('span');
      label.textContent = it.label;
      b.append(label);
      if (it.keys || it.submenu) {
        const k = document.createElement('kbd');
        k.textContent = it.submenu ? '▸' : it.keys!;
        b.append(k);
      }
      const openSub = () => {
        if (!it.submenu) { while (menus.length > depth + 1) menus.pop()!.remove(); return; }
        const r = b.getBoundingClientRect();
        openers[depth] = b;
        build(it.submenu, { x: r.right - 2, y: r.top - 4 }, depth + 1, r.left + 2);
      };
      b.addEventListener('mouseenter', () => { b.focus(); openSub(); });
      b.addEventListener('focus', () => { if (!it.submenu) while (menus.length > depth + 1) menus.pop()!.remove(); });
      b.addEventListener('click', () => {
        if (it.submenu) { openSub(); (menus[depth + 1]?.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus(); return; }
        close();
        it.action?.();
      });
      el.append(b);
    }
    document.body.append(el);
    menus.push(el);
    // Keep it on screen: flip left of the parent (submenus) or shift up/left.
    const r = el.getBoundingClientRect();
    let x = pos.x, y = pos.y;
    if (x + r.width > innerWidth - 4) x = alignRight !== undefined ? alignRight - r.width : innerWidth - r.width - 4;
    if (y + r.height > innerHeight - 4) y = Math.max(4, innerHeight - r.height - 4);
    el.style.left = `${Math.max(4, x)}px`;
    el.style.top = `${y}px`;
    return el;
  };

  const outside = (e: PointerEvent) => {
    if (!menus.some((m) => m.contains(e.target as Node))) close();
  };
  const onKey = (e: KeyboardEvent) => {
    const level = menus.findIndex((m) => m.contains(document.activeElement));
    const menu = menus[level] ?? menus[0];
    const btns = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || (e.key === 'ArrowLeft' && level > 0)) {
      if (level > 0) { menus.pop()!.remove(); openers[level - 1]?.focus(); }
      else close();
    } else if (e.key === 'ArrowDown') btns[(i + 1) % btns.length]?.focus();
    else if (e.key === 'ArrowUp') btns[(i - 1 + btns.length) % btns.length]?.focus();
    else if (e.key === 'ArrowRight' && document.activeElement?.classList.contains('has-sub')) (document.activeElement as HTMLElement).click();
    else if (e.key === 'Enter' || e.key === ' ') { if (i >= 0) btns[i].click(); }
    else if (e.key !== 'Tab') {
      // Any other key (a tool shortcut, say) closes the menu and does its usual job.
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) close();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  build(items, at, 0);
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  window.addEventListener('wheel', close, true);
}

const DEL = isMac ? '⌫' : 'Del';

/** The canvas menu: for the shape under the cursor (selecting it first), or for the drawing. */
export function openCanvasMenu(e: PEvent, client: Pt) {
  const hit = shapeAt(e.p);
  if (hit) {
    if (app.tool !== 'select') setTool('select');
    if (!app.sel.has(hit.id)) select([hit.id]);
    showMenu(client, shapeItems(hit));
  } else {
    showMenu(client, drawingItems());
  }
}

function shapeItems(hit: Shape): MenuItem[] {
  const shapes = selectedShapes();
  const one = shapes.length === 1 ? shapes[0] : null;
  const items: MenuItem[] = [];
  if (one?.type === 'opening' && one.kind === 'door') {
    items.push(
      { label: 'Flip swing side', action: () => editSelection((x) => { if (x.type === 'opening') x.side = x.side === 1 ? -1 : 1; }) },
      { label: 'Flip hinge', action: () => editSelection((x) => { if (x.type === 'opening') x.hinge = x.hinge === 'start' ? 'end' : 'start'; }) },
      'sep');
  }
  if (one?.type === 'text') items.push({ label: 'Edit text', action: () => editText(one, { x: one.x, y: one.y }) }, 'sep');
  if (one?.type === 'room') items.push({ label: 'Rename room…', action: () => focusField('roomname') }, 'sep');
  if (one && (one.type === 'rect' || (one.type === 'poly' && one.closed))) {
    const pts = one.type === 'rect'
      ? [{ x: one.x, y: one.y }, { x: one.x + one.w, y: one.y }, { x: one.x + one.w, y: one.y + one.h }, { x: one.x, y: one.y + one.h }]
      : one.pts;
    items.push({ label: 'Make room from shape', action: () => addRoom(pts, 'Room') }, 'sep');
  }
  items.push(
    { label: 'Cut', keys: `${MOD}X`, action: cutSelection },
    { label: 'Copy', keys: `${MOD}C`, action: copySelection },
    { label: 'Paste', keys: `${MOD}V`, action: paste, disabled: !hasClipboard() },
    { label: 'Duplicate', keys: `${MOD}D`, action: duplicate },
    'sep',
    { label: 'Bring to front', action: () => arrange('front') },
    { label: 'Send to back', action: () => arrange('back') },
  );
  const layerIds = new Set(shapes.map((s) => s.layer));
  items.push({
    label: 'Move to layer',
    submenu: app.doc.layers.slice().reverse().map((l) => ({
      label: l.name, checked: layerIds.size === 1 && layerIds.has(l.id), action: () => moveSelectionToLayer(l.id),
    })),
  });
  if (app.doc.levels.length > 1) {
    items.push({
      label: 'Move to storey',
      submenu: app.doc.levels.slice().reverse().map((l) => ({
        label: l.name, checked: l.id === app.doc.activeLevel, disabled: l.id === app.doc.activeLevel, action: () => moveSelectionToLevel(l.id),
      })),
    });
  }
  const what = shapes.length === 1 ? shapeLabel(hit).toLowerCase() : `${shapes.length} ${new Set(shapes.map((s) => s.type)).size === 1 ? `${TYPE_LABEL[hit.type].toLowerCase()}s` : 'shapes'}`;
  items.push(
    'sep',
    { label: 'Zoom to selection', keys: `${MOD}2`, action: () => run('zoomSelection') },
    'sep',
    { label: `Delete ${what}`, keys: DEL, danger: true, action: deleteSelection },
  );
  return items;
}

function drawingItems(): MenuItem[] {
  if (app.sel.size) select([]);
  return [
    { label: 'Undo', keys: `${MOD}Z`, action: undo, disabled: !canUndo() },
    { label: 'Redo', keys: isMac ? `${MOD}⇧Z` : `${MOD}Y`, action: redo, disabled: !canRedo() },
    'sep',
    { label: 'Paste', keys: `${MOD}V`, action: paste, disabled: !hasClipboard() },
    { label: 'Select all', keys: `${MOD}A`, action: () => run('selectAll'), disabled: !app.doc.shapes.length },
    'sep',
    { label: 'Zoom to fit', keys: `${MOD}0`, action: () => run('zoomFit') },
    { label: app.view3d === 'off' ? 'Show 3D view' : 'Hide 3D view', keys: 'F3', action: () => run('view3d') },
    { label: app.showGrid ? 'Hide grid' : 'Show grid', action: () => run('toggleGrid') },
    'sep',
    { label: 'Keyboard shortcuts', keys: '?', action: () => run('shortcuts') },
  ];
}

/** Focus a field in the properties panel (after it has been rebuilt for the new selection). */
function focusField(key: string) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.querySelector<HTMLInputElement>(`#props [data-key="${key}"]`);
    if (el) { el.focus(); el.select(); }
  }));
}
