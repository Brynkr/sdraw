// Minimal modal dialogs (import dialogs etc.), built on the native <dialog> element.

export interface Modal {
  /** Content area: fill it with fields. */
  body: HTMLElement;
  /** Button row at the bottom. */
  actions: HTMLElement;
  close(): void;
  /** Add a button to the action row. */
  button(label: string, onClick: () => void, opts?: { primary?: boolean; disabled?: boolean }): HTMLButtonElement;
}

/** Open a modal with a title. Esc and the Cancel buttons call close(); onClose runs once. */
export function openModal(title: string, opts: { subtitle?: string; wide?: boolean; onClose?: () => void } = {}): Modal {
  const dlg = document.createElement('dialog');
  dlg.className = `modal${opts.wide ? ' wide' : ''}`;
  const h = document.createElement('h2');
  h.textContent = title;
  dlg.append(h);
  if (opts.subtitle) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = opts.subtitle;
    dlg.append(p);
  }
  const body = document.createElement('div');
  body.className = 'modal-body';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  dlg.append(body, actions);
  // Keys typed in a dialog must not reach the drawing's shortcuts.
  dlg.addEventListener('keydown', (e) => e.stopPropagation());
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    dlg.close();
    dlg.remove();
    opts.onClose?.();
  };
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.body.append(dlg);
  dlg.showModal();
  return {
    body, actions, close,
    button(label, onClick, o = {}) {
      const b = document.createElement('button');
      b.textContent = label;
      if (o.primary) b.className = 'primary';
      b.disabled = !!o.disabled;
      b.addEventListener('click', onClick);
      actions.append(b);
      return b;
    },
  };
}

/** A short message that fades out by itself (import results etc.). */
export function toast(message: string, ms = 5000) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = message;
  document.body.append(t);
  setTimeout(() => t.classList.add('gone'), ms);
  setTimeout(() => t.remove(), ms + 600);
}
