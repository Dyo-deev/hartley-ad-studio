import { IconAlert, IconCheck, IconInfo, IconX } from './Icons';

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  kind: ToastKind;
}

export function ToastHost({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toast-host" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          <span className="toast-icon">
            {toast.kind === 'success' ? <IconCheck size={18} /> : toast.kind === 'error' ? <IconAlert size={18} /> : <IconInfo size={18} />}
          </span>
          <span className="toast-text">{toast.message}</span>
          <button type="button" className="toast-close" aria-label="Dismiss message" onClick={() => onDismiss(toast.id)}>
            <IconX size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
