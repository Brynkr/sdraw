// Keyboard shortcut reference (Help → Keyboard Shortcuts, or press ?).

import { openModal } from './dialog';
import { MOD, isMac } from './platform';

type Row = [keys: string, what: string];

const SHIFT = isMac ? '⇧' : 'Shift+';

function groups(): [string, Row[]][] {
  return [
    ['Tools', [
      ['V', 'Select'], ['H', 'Pan'], ['W', 'Wall'], ['O', 'Door'], ['N', 'Window'], ['M', 'Room'],
      ['L', 'Line'], ['P', 'Polyline'], ['R', 'Rectangle'], ['E', 'Ellipse'], ['D', 'Dimension'], ['T', 'Text'], ['B', 'Land boundary'],
    ]],
    ['While drawing', [
      ['3600 Enter', 'Exact length (also 3.6m, 12\'6", 2400+100)'],
      ['3600<90 Enter', 'Length at an angle (degrees, counter-clockwise from the right)'],
      ['3600, 2400 Enter', 'Rectangle or ellipse size'],
      ['Shift', 'Lock to 45° (square / circle for shapes)'],
      [isMac ? '⌥ Option' : 'Alt', 'No snapping'],
      ['Enter, double-click or right-click', 'Finish a wall run, polyline or room'],
      ['Backspace', 'Remove the last point (polyline, room, boundary)'],
      ['Tab', 'Door: flip the hinge · Dimension: aligned / horizontal / vertical'],
      ['Esc', 'Cancel what you are drawing; again to go back to Select'],
    ]],
    ['Selection', [
      ['Click, Shift-click', 'Select, add to the selection'],
      ['Drag left → right', 'Select shapes fully inside the box'],
      ['Drag right → left', 'Select anything the box touches'],
      ['Right-click', 'Menu of actions for the shape under the cursor'],
      ['Arrows (Shift ×10)', 'Nudge by the grid'],
      [isMac ? 'Delete' : 'Delete / Backspace', 'Delete'],
      [`${MOD}D`, 'Duplicate'],
      [`${MOD}C  ${MOD}X  ${MOD}V`, 'Copy, cut, paste'],
      [`${MOD}A`, 'Select all'],
      ['Esc', 'Deselect'],
      ['Double-click text', 'Edit it'],
      ['Double-click a room', 'Rename it'],
    ]],
    ['View', [
      ['Space + drag, middle-drag', 'Pan'],
      ['Scroll, pinch', 'Zoom'],
      [`${MOD}0`, 'Zoom to fit'],
      [`${MOD}2`, 'Zoom to the selection'],
      [`${MOD}1`, 'Actual printed size'],
      ['F3', 'Show or hide the 3D view'],
      [`${SHIFT}F3`, '3D view on its own'],
    ]],
    ['File and edit', [
      [`${MOD}N  ${MOD}O  ${MOD}S`, 'New, open, save'],
      [`${MOD}${SHIFT}S`, 'Save as (SDraw or HouseRotator)'],
      [`${MOD}Z`, 'Undo'],
      [isMac ? `${MOD}${SHIFT}Z` : `${MOD}Y`, 'Redo'],
      ['?', 'This list'],
    ]],
  ];
}

/** Words in a shortcut that are keys to press (drawn as key caps); the rest stays text. */
const KEY = /^(Enter|Esc|Tab|Shift|Alt|Backspace|Delete|Space|Option|⌥|F\d+|\?|[A-Z0-9]|(Ctrl\+|⌘|⇧|Shift\+)+\S+)$/;

function keyLabel(el: HTMLElement, text: string) {
  const words = text.split(/(\s+)/);
  for (const w of words) {
    if (KEY.test(w)) {
      const k = document.createElement('kbd');
      k.textContent = w;
      el.append(k);
    } else el.append(w.trim() ? w : ' ');
  }
}

let open: { close(): void } | null = null;

export function showShortcuts() {
  if (open) return open.close();
  const m = openModal('Keyboard shortcuts', { wide: true, onClose: () => { open = null; } });
  open = m;
  const grid = document.createElement('div');
  grid.className = 'shortcuts';
  for (const [title, rows] of groups()) {
    const sec = document.createElement('section');
    const h = document.createElement('h3');
    h.textContent = title;
    const dl = document.createElement('dl');
    if (title === 'Tools') dl.className = 'two';
    for (const [k, what] of rows) {
      const dt = document.createElement('dt');
      keyLabel(dt, k);
      const dd = document.createElement('dd');
      dd.textContent = what;
      dl.append(dt, dd);
    }
    sec.append(h, dl);
    grid.append(sec);
  }
  m.body.append(grid);
  m.button('Close', m.close, { primary: true });
}
