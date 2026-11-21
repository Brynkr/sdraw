import { create } from 'zustand';
import type { DetectionResult } from '../io/plandetect';

export interface ConfirmOptions { title: string; message: string; confirmLabel?: string; danger?: boolean }
interface ConfirmState extends ConfirmOptions { resolve: (ok: boolean) => void }

export interface PdfImportState {
  name: string;
  data: ArrayBuffer;
  phase: 'scanning' | 'review' | 'empty' | 'building' | 'error';
  message: string;
  result: DetectionResult | null;
  error?: string;
}

interface DialogStore {
  pdfImport: PdfImportState | null;
  openPdfImport(name: string, data: ArrayBuffer): void;
  setPdfImport(patch: Partial<PdfImportState>): void;
  closePdfImport(): void;
  dxf: { text: string; fileName: string } | null;
  addLevel: boolean;
  confirm: ConfirmState | null;
  openDxf(text: string, fileName: string): void;
  closeDxf(): void;
  setAddLevel(v: boolean): void;
}

export const useDialogs = create<DialogStore>((set) => ({
  pdfImport: null,
  openPdfImport: (name, data) => set({ pdfImport: { name, data, phase: 'scanning', message: 'Scanning sheets...', result: null } }),
  setPdfImport: (patch) => set((s) => (s.pdfImport ? { pdfImport: { ...s.pdfImport, ...patch } } : s)),
  closePdfImport: () => set({ pdfImport: null }),
  dxf: null,
  addLevel: false,
  confirm: null,
  openDxf: (text, fileName) => set({ dxf: { text, fileName } }),
  closeDxf: () => set({ dxf: null }),
  setAddLevel: (v) => set({ addLevel: v }),
}));

/** In-app replacement for window.confirm (which is unavailable in some embedded browsers). */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    // a second confirm cancels a pending one
    useDialogs.getState().confirm?.resolve(false);
    useDialogs.setState({
      confirm: { ...opts, resolve: (ok) => { useDialogs.setState({ confirm: null }); resolve(ok); } },
    });
  });
}
