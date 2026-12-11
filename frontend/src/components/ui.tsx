import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { ApiError } from '../api/errors';
import type { RunStatus } from '../api/types';

export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <span className="error" id={`${id}-error`} role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/** aria props that connect an input to its Field hint/error. */
export function describe(id: string, error?: string, hasHint = false) {
  return {
    id,
    name: id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-error` : hasHint ? `${id}-hint` : undefined,
  };
}

type Tone = 'error' | 'warn' | 'info' | 'success';
const ICON = { error: XCircle, warn: AlertTriangle, info: Info, success: CheckCircle2 };

export function Notice({ tone, title, children }: { tone: Tone; title?: string; children?: ReactNode }) {
  const Icon = ICON[tone];
  return (
    <div className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden />
      <div className="body">
        {title && <strong>{title}</strong>}
        {title && children ? ' ' : null}
        {children}
      </div>
    </div>
  );
}

export function ErrorNotice({ error }: { error: ApiError | null }) {
  if (!error) return null;
  return <Notice tone="error">{error.message}</Notice>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <span className="spinner" aria-hidden />
      {label}
    </div>
  );
}

export function StatusBadge({ status }: { status: RunStatus }) {
  if (status === 'COMPLETED')
    return (
      <span className="badge ok">
        <CheckCircle2 size={13} aria-hidden /> Completed
      </span>
    );
  if (status === 'FAILED')
    return (
      <span className="badge bad">
        <XCircle size={13} aria-hidden /> Failed
      </span>
    );
  return (
    <span className="badge warn">
      <AlertTriangle size={13} aria-hidden /> Baseline only
    </span>
  );
}

export function ValidBadge({ valid, count }: { valid: boolean; count: number }) {
  return valid ? (
    <span className="badge ok">
      <CheckCircle2 size={13} aria-hidden /> Valid
    </span>
  ) : (
    <span className="badge bad">
      <XCircle size={13} aria-hidden /> {count} violation{count === 1 ? '' : 's'}
    </span>
  );
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby="confirm-title" onCancel={(e) => (e.preventDefault(), onCancel())}>
      <div className="dialog-body">
        <h2 id="confirm-title">{title}</h2>
        {children}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy} autoFocus>
          Cancel
        </button>
        <button type="button" className="btn danger-solid" onClick={onConfirm} disabled={busy}>
          {busy && <span className="spinner" aria-hidden />}
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
