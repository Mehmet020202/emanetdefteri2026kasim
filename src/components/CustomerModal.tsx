import React, { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import type { Customer } from '../types';

interface CustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingCustomer?: Customer | null;
  onSaved?: (customer: Customer) => void;
}

export const CustomerModal: React.FC<CustomerModalProps> = ({
  isOpen,
  onClose,
  editingCustomer,
  onSaved,
}) => {
  const { addCustomer, updateCustomer } = useData();
  const toast = useToast();

  const [ad, setAd] = useState('');
  const [soyad, setSoyad] = useState('');
  const [telefon, setTelefon] = useState('');
  const [email, setEmail] = useState('');
  const [adres, setAdres] = useState('');
  const [not, setNot] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (editingCustomer) {
      setAd(editingCustomer.ad || '');
      setSoyad(editingCustomer.soyad || '');
      setTelefon(editingCustomer.telefon || '');
      setEmail(editingCustomer.email || '');
      setAdres(editingCustomer.adres || '');
      setNot(editingCustomer.not || '');
    } else {
      setAd('');
      setSoyad('');
      setTelefon('');
      setEmail('');
      setAdres('');
      setNot('');
    }
    setErrorMsg(null);
  }, [isOpen, editingCustomer]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!ad.trim() || !soyad.trim()) {
      setErrorMsg('Ad ve soyad alanları zorunludur.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingCustomer) {
        await updateCustomer(editingCustomer.id, {
          ad,
          soyad,
          telefon,
          email,
          adres,
          not,
        });
        toast.success('Müşteri bilgileri güncellendi');
        onClose();
      } else {
        const created = await addCustomer({
          ad,
          soyad,
          telefon,
          email,
          adres,
          not,
        });
        toast.success('Yeni müşteri eklendi', `${created.ad} ${created.soyad}`);
        onClose();
        onSaved?.(created);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Müşteri kaydedilemedi.';
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={submitting ? () => {} : onClose}
      title={editingCustomer ? 'Müşteri Düzenle' : 'Yeni Müşteri Ekle'}
      subtitle={
        editingCustomer
          ? `Sıra #${editingCustomer.sira} · Müşteri bilgilerini güncelleyin`
          : 'Aynı ad ve soyad ile mükerrer müşteri eklenemez'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <div className="rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3.5 py-2.5 text-sm text-[#B91C1C] dark:border-[#F87171]/30 dark:bg-[#F87171]/10 dark:text-[#F87171]">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Ad *
            </label>
            <input
              type="text"
              required
              value={ad}
              onChange={(e) => setAd(e.target.value)}
              placeholder="Örn. Ahmet"
              className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none transition-colors focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Soyad *
            </label>
            <input
              type="text"
              required
              value={soyad}
              onChange={(e) => setSoyad(e.target.value)}
              placeholder="Örn. Yılmaz"
              className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none transition-colors focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Telefon
            </label>
            <input
              type="tel"
              value={telefon}
              onChange={(e) => setTelefon(e.target.value)}
              placeholder="05XX XXX XX XX"
              className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none transition-colors focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              E-posta
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ornek@eposta.com"
              className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none transition-colors focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
            Adres
          </label>
          <input
            type="text"
            value={adres}
            onChange={(e) => setAdres(e.target.value)}
            placeholder="Mahalle, sokak, ilçe / il"
            className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none transition-colors focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
            Not
          </label>
          <textarea
            rows={2}
            value={not}
            onChange={(e) => setNot(e.target.value)}
            placeholder="Müşteri ile ilgili kısa not..."
            className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2 text-sm text-[#1A1917] outline-none transition-colors focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
          />
        </div>

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#D5CEC0] bg-white px-4 py-2 text-sm font-medium text-[#1A1917] hover:bg-[#FAF8F4] disabled:opacity-50 dark:border-[#3A3730] dark:bg-[#23221E] dark:text-[#F4F0E8] dark:hover:bg-[#2C2A25]"
          >
            İptal
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#1A1917] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] disabled:opacity-50 dark:bg-[#C9A45C] dark:text-[#1A1917] dark:hover:bg-[#D7B673]"
          >
            {submitting
              ? 'Kaydediliyor...'
              : editingCustomer
                ? 'Değişiklikleri Kaydet'
                : 'Müşteri Ekle'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
