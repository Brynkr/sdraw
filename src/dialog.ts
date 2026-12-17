// Minimal modal dialogs (import dialogs etc.), built on the native <dialog> element.

export interface Modal {
  /** Content area: fill it with fields. */
  body: HTMLElement;
  /** Button row at the bottom. */
  actions: HTMLElement;
  close(): void;
  /** Add a button to the action row. */
  button(label: string, onClick: () => void, opts?: { primary?: boolean; danger?: boolean; disabled?: boolean }): HTMLButtonElement;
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
      b.className = [o.primary ? 'primary' : '', o.danger ? 'danger' : ''].filter(Boolean).join(' ');
      b.disabled = !!o.disabled;
      b.addEventListener('click', onClick);
      actions.append(b);
      // The main button takes the focus, so Enter picks it (and Esc cancels).
      if (o.primary) queueMicrotask(() => { if (!b.disabled) b.focus({ preventScroll: true }); });
      return b;
    },
  };
}

export interface Choice<T> { label: string; value: T; primary?: boolean; danger?: boolean }

/**
 * Ask a question with a few answers (buttons, left to right). Resolves with the chosen value,
 * or null if the dialog was dismissed with Esc.
 */
export function choose<T>(title: string, message: string, choices: Choice<T>[]): Promise<T | null> {
  return new Promise((resolve) => {
    let result: T | null = null;
    const m = openModal(title, { onClose: () => resolve(result) });
    for (const para of message.split('\n\n')) {
      const p = document.createElement('p');
      p.className = 'message';
      p.textContent = para;
      m.body.append(p);
    }
    for (const c of choices) m.button(c.label, () => { result = c.value; m.close(); }, c);
  });
}

/** OK/Cancel question. Resolves true only when the user picks the OK button. */
export async function confirmModal(title: string, message: string, ok: string, opts: { danger?: boolean } = {}): Promise<boolean> {
  return !!(await choose(title, message, [
    { label: 'Cancel', value: false },
    { label: ok, value: true, primary: true, danger: opts.danger },
  ]));
}

/** A message with an OK button (errors in the browser version, etc.). */
export async function alertModal(title: string, message: string): Promise<void> {
  await choose(title, message, [{ label: 'OK', value: true, primary: true }]);
}

/** A short message that fades out by itself (import results etc.). */
export function toast(message: string, ms = 5000) {
  // One at a time: a new message replaces the last.
  for (const old of document.querySelectorAll('.toast')) old.remove();
  const t = document.createElement('div');
  t.setAttribute('role', 'status');
  t.className = 'toast';
  t.textContent = message;
  document.body.append(t);
  setTimeout(() => t.classList.add('gone'), ms);
  setTimeout(() => t.remove(), ms + 600);
}
