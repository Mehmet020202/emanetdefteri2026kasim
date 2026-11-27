import React, { createContext, useCallback, useContext, useState } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import type { ToastMessage } from '../types';

interface ToastContextValue {
  showToast: (toast: Omit<ToastMessage, 'id'>) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      setTimeout(() => {
        dismiss(id);
      }, 4500);
    },
    [dismiss],
  );

  const success = useCallback(
    (title: string, description?: string) => showToast({ type: 'success', title, description }),
    [showToast],
  );
  const error = useCallback(
    (title: string, description?: string) => showToast({ type: 'error', title, description }),
    [showToast],
  );
  const warning = useCallback(
    (title: string, description?: string) => showToast({ type: 'warning', title, description }),
    [showToast],
  );
  const info = useCallback(
    (title: string, description?: string) => showToast({ type: 'info', title, description }),
    [showToast],
  );

  return (
    <ToastContext.Provider value={{ showToast, success, error, warning, info }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-20 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 md:bottom-5 md:right-5"
      >
        {toasts.map((t) => {
          const borderColor =
            t.type === 'success'
              ? 'border-[#15803D]/30 dark:border-[#4ADE80]/30'
              : t.type === 'error'
                ? 'border-[#B91C1C]/35 dark:border-[#F87171]/35'
                : t.type === 'warning'
                  ? 'border-[#B38B3F]/45'
                  : 'border-[#D5CEC0] dark:border-[#34322C]';

          const Icon =
            t.type === 'success'
              ? CheckCircle2
              : t.type === 'error'
                ? AlertCircle
                : t.type === 'warning'
                  ? AlertTriangle
                  : Info;

          const iconColor =
            t.type === 'success'
              ? 'text-[#15803D] dark:text-[#4ADE80]'
              : t.type === 'error'
                ? 'text-[#B91C1C] dark:text-[#F87171]'
                : t.type === 'warning'
                  ? 'text-[#946F25] dark:text-[#D1AF68]'
                  : 'text-[#6B665D] dark:text-[#A69F93]';

          return (
            <div
              key={t.id}
              role="status"
              className={`flex items-start gap-3 rounded-lg border bg-white p-3.5 shadow-lg dark:bg-[#1E1D1A] ${borderColor}`}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#1A1917] dark:text-[#F4F0E8]">{t.title}</p>
                {t.description && (
                  <p className="mt-0.5 text-xs text-[#6B665D] dark:text-[#A69F93]">{t.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Bildirimi kapat"
                className="rounded p-1 text-[#6B665D] hover:bg-[#F3EFE6] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:bg-[#2A2823] dark:hover:text-[#F4F0E8]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
