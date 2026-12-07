'use client';
import { ReactNode } from 'react';

export type ToastKind = 'info' | 'good' | 'error' | 'model';
export interface Toast {
  id: number;
  text: string;
  kind: ToastKind;
}
export type Notify = (text: string, kind?: ToastKind) => void;

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Modal({ title, children, onClose, actions }: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div>{children}</div>
        <div className="actions">{actions}</div>
      </div>
    </div>
  );
}

export function Kpi({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'bad' | 'warn' | 'model' }) {
  return (
    <div className="kpi">
      <div className="label">{label}</div>
      <div className={`value ${tone ?? ''}`}>{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function Progress({ value, max }: { value: number; max: number }) {
  const p = Math.max(0, Math.min(1, max > 0 ? value / max : 1));
  return (
    <div className={`progress ${p >= 1 ? 'done' : ''}`}>
      <div style={{ width: `${p * 100}%` }} />
    </div>
  );
}
