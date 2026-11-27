import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning';
  loading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Onayla',
  cancelLabel = 'Vazgeç',
  variant = 'danger',
  loading = false,
}) => {
  return (
    <Modal isOpen={isOpen} onClose={loading ? () => {} : onClose} title={title} maxWidthClass="max-w-md">
      <div className="flex items-start gap-3">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
            variant === 'danger'
              ? 'bg-[#B91C1C]/10 text-[#B91C1C] dark:bg-[#F87171]/15 dark:text-[#F87171]'
              : 'bg-[#B38B3F]/15 text-[#946F25] dark:text-[#D1AF68]'
          }`}
        >
          <AlertTriangle className="h-5 w-5" />
        </div>
        <p className="text-sm leading-relaxed text-[#46433D] dark:text-[#CFC9BD]">{description}</p>
      </div>

      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#D5CEC0] bg-white px-4 py-2 text-sm font-medium text-[#1A1917] transition-colors hover:bg-[#FAF8F4] disabled:opacity-50 dark:border-[#3A3730] dark:bg-[#23221E] dark:text-[#F4F0E8] dark:hover:bg-[#2C2A25]"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={loading}
          className={`inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50 ${
            variant === 'danger'
              ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
              : 'bg-[#1A1917] hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917] dark:hover:bg-[#D7B673]'
          }`}
        >
          {loading ? 'İşleniyor...' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
};
