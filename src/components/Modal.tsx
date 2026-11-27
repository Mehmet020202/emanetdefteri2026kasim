import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  maxWidthClass = 'max-w-lg',
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1A1917]/55 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[92vh] overflow-y-auto rounded-t-xl border border-[#E5DFD3] bg-white shadow-xl sm:rounded-xl dark:border-[#302E29] dark:bg-[#1B1A17]`}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-[#EFEAE0] bg-white px-5 py-4 dark:border-[#2B2924] dark:bg-[#1B1A17]">
          <div className="min-w-0">
            <h2
              id="modal-title"
              className="text-base font-semibold text-[#1A1917] dark:text-[#F4F0E8]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#6B665D] dark:text-[#A69F93]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Pencereyi kapat"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6B665D] transition-colors hover:bg-[#F3EFE6] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:bg-[#2A2823] dark:hover:text-[#F4F0E8]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
};
