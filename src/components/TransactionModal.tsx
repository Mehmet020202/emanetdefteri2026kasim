import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { Modal } from './Modal';
import { ConfirmDialog } from './ConfirmDialog';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  calculateMusteriBorcToplami,
  calculateMusteriEmanetToplami,
  formatDateTime,
  formatMiktarWithBirim,
  formatNumber,
} from '../lib/calculations';
import type { BorcIslemTipi, DebtRecord, EmanetIslemTipi, EmanetRecord } from '../types';

export type TransactionModalMode =
  | 'emanet-birak'
  | 'emanet-al'
  | 'borc-ver'
  | 'borc-ode'
  | 'emanet-genel'
  | 'borc-genel';

interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: TransactionModalMode;
  fixedCustomerId?: string;
  editingEmanet?: EmanetRecord | null;
  editingDebt?: DebtRecord | null;
}

function toLocalDateTimeInput(isoStr?: string): string {
  const d = isoStr ? new Date(isoStr) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  isOpen,
  onClose,
  mode,
  fixedCustomerId,
  editingEmanet,
  editingDebt,
}) => {
  const {
    customers,
    emanets,
    debts,
    emanetTypes,
    archivedTypes,
    addEmanet,
    updateEmanet,
    addDebt,
    updateDebt,
  } = useData();
  const toast = useToast();

  const isEditing = Boolean(editingEmanet || editingDebt);
  const isEmanetCategory = editingEmanet
    ? true
    : editingDebt
      ? false
      : mode === 'emanet-birak' || mode === 'emanet-al' || mode === 'emanet-genel';

  const [musteriId, setMusteriId] = useState('');
  const [islemTipi, setIslemTipi] = useState<EmanetIslemTipi | BorcIslemTipi>('emanet-birak');
  const [turId, setTurId] = useState('');
  const [miktar, setMiktar] = useState('');
  const [aciklama, setAciklama] = useState('');
  const [tarihInput, setTarihInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmReverseOpen, setConfirmReverseOpen] = useState(false);

  const allKnownTypes = useMemo(() => {
    const map = new Map(archivedTypes.map((t) => [t.id, t]));
    for (const t of emanetTypes) map.set(t.id, t);
    return map;
  }, [emanetTypes, archivedTypes]);

  const currentBalances = useMemo(() => {
    if (!musteriId) return {};
    if (isEmanetCategory) {
      const filtered = editingEmanet ? emanets.filter((e) => e.id !== editingEmanet.id) : emanets;
      return calculateMusteriEmanetToplami(filtered, musteriId);
    }
    const filtered = editingDebt ? debts.filter((d) => d.id !== editingDebt.id) : debts;
    return calculateMusteriBorcToplami(filtered, musteriId);
  }, [musteriId, isEmanetCategory, emanets, debts, editingEmanet, editingDebt]);

  const availableTypes = useMemo(() => {
    if (isEditing) {
      const list = [...emanetTypes];
      const currentTurId = editingEmanet?.turId || editingDebt?.turId;
      if (currentTurId && !list.some((t) => t.id === currentTurId)) {
        const archived = allKnownTypes.get(currentTurId);
        if (archived) list.push(archived);
      }
      return list;
    }

    if (islemTipi === 'emanet-al' || islemTipi === 'borc-ode') {
      return emanetTypes.filter((t) => (currentBalances[t.id] || 0) > 0);
    }
    return emanetTypes;
  }, [isEditing, emanetTypes, editingEmanet, editingDebt, allKnownTypes, islemTipi, currentBalances]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setConfirmReverseOpen(false);

    if (editingEmanet) {
      setMusteriId(editingEmanet.musteriId);
      setIslemTipi(editingEmanet.islemTipi);
      setTurId(editingEmanet.turId);
      setMiktar(String(editingEmanet.miktar));
      setAciklama(editingEmanet.aciklama || '');
      setTarihInput(toLocalDateTimeInput(editingEmanet.tarih));
      return;
    }

    if (editingDebt) {
      setMusteriId(editingDebt.musteriId);
      setIslemTipi(editingDebt.islemTipi);
      setTurId(editingDebt.turId);
      setMiktar(String(editingDebt.miktar));
      setAciklama(editingDebt.aciklama || '');
      setTarihInput(toLocalDateTimeInput(editingDebt.tarih));
      return;
    }

    const initialCust = fixedCustomerId || customers[0]?.id || '';
    setMusteriId(initialCust);
    setTarihInput(toLocalDateTimeInput());
    setMiktar('');

    if (mode === 'emanet-birak' || mode === 'emanet-genel') {
      setIslemTipi('emanet-birak');
      setAciklama('Emanet eklendi');
    } else if (mode === 'emanet-al') {
      setIslemTipi('emanet-al');
      setAciklama('Emanet iade edildi');
    } else if (mode === 'borc-ver' || mode === 'borc-genel') {
      setIslemTipi('borc-ver');
      setAciklama('Borç verildi');
    } else {
      setIslemTipi('borc-ode');
      setAciklama('Borç ödendi');
    }
  }, [isOpen, mode, fixedCustomerId, editingEmanet, editingDebt, customers]);

  // Keep turId synced with availableTypes when opening or changing islemTipi/customer
  useEffect(() => {
    if (!isOpen || isEditing) return;
    if (availableTypes.length === 0) {
      setTurId('');
    } else if (!availableTypes.some((t) => t.id === turId)) {
      setTurId(availableTypes[0].id);
    }
  }, [isOpen, isEditing, availableTypes, turId]);

  const selectedType = allKnownTypes.get(turId);
  const selectedBalance = turId ? currentBalances[turId] || 0 : 0;

  const handleOperationTypeSelect = (nextType: EmanetIslemTipi | BorcIslemTipi) => {
    setIslemTipi(nextType);
    if (nextType === 'emanet-birak') setAciklama('Emanet eklendi');
    if (nextType === 'emanet-al') setAciklama('Emanet iade edildi');
    if (nextType === 'borc-ver') setAciklama('Borç verildi');
    if (nextType === 'borc-ode') setAciklama('Borç ödendi');
  };

  const handlePayFull = () => {
    if (selectedBalance > 0) {
      setMiktar(String(selectedBalance));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const parsedAmount = Number(miktar.replace(',', '.'));
    if (!musteriId) {
      setErrorMsg('Lütfen bir müşteri seçin.');
      return;
    }
    if (!turId) {
      setErrorMsg('Lütfen bir tür seçin.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg('Miktar sıfırdan büyük geçerli bir sayı olmalıdır.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingEmanet) {
        await updateEmanet(editingEmanet, {
          turId,
          miktar: parsedAmount,
          aciklama,
        });
        toast.success('Emanet işlemi güncellendi');
      } else if (editingDebt) {
        await updateDebt(editingDebt, {
          turId,
          miktar: parsedAmount,
          aciklama,
        });
        toast.success('Borç işlemi güncellendi');
      } else if (isEmanetCategory) {
        await addEmanet({
          musteriId,
          turId,
          islemTipi: islemTipi as EmanetIslemTipi,
          miktar: parsedAmount,
          aciklama,
          tarih: tarihInput ? new Date(tarihInput).toISOString() : undefined,
        });
        toast.success(
          islemTipi === 'emanet-birak' ? 'Emanet bırakma kaydedildi' : 'Emanet iadesi kaydedildi',
        );
      } else {
        await addDebt({
          musteriId,
          turId,
          islemTipi: islemTipi as BorcIslemTipi,
          miktar: parsedAmount,
          aciklama,
          tarih: tarihInput ? new Date(tarihInput).toISOString() : undefined,
        });
        toast.success(islemTipi === 'borc-ver' ? 'Borç verme kaydedildi' : 'Borç ödemesi kaydedildi');
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'İşlem kaydedilemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReverseDirection = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    const parsedAmount = Number(miktar.replace(',', '.'));
    try {
      if (editingEmanet) {
        const reversed: EmanetIslemTipi =
          editingEmanet.islemTipi === 'emanet-birak' ? 'emanet-al' : 'emanet-birak';
        await updateEmanet(editingEmanet, {
          turId,
          miktar: Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : editingEmanet.miktar,
          aciklama,
          islemTipi: reversed,
        });
        toast.success('İşlem yönü güncellendi');
      } else if (editingDebt) {
        const reversed: BorcIslemTipi =
          editingDebt.islemTipi === 'borc-ver' ? 'borc-ode' : 'borc-ver';
        await updateDebt(editingDebt, {
          turId,
          miktar: Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : editingDebt.miktar,
          aciklama,
          islemTipi: reversed,
        });
        toast.success('İşlem yönü güncellendi');
      }
      setConfirmReverseOpen(false);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'İşlem yönü değiştirilemedi.');
      setConfirmReverseOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const modalTitle = isEditing
    ? editingEmanet
      ? 'Emanet İşlemini Düzenle'
      : 'Borç İşlemini Düzenle'
    : mode === 'emanet-birak'
      ? 'Emanet Ekle'
      : mode === 'emanet-al'
        ? 'Emanet İade Et'
        : mode === 'borc-ver'
          ? 'Borç Ekle'
          : mode === 'borc-ode'
            ? 'Borç Ödemesi Yap'
            : mode === 'emanet-genel'
              ? 'Yeni Emanet Hareketi'
              : 'Yeni Borç Hareketi';

  const noEligibleTypes =
    !isEditing && (islemTipi === 'emanet-al' || islemTipi === 'borc-ode') && availableTypes.length === 0;

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={submitting ? () => {} : onClose}
        title={modalTitle}
        subtitle={
          isEditing
            ? 'Normal düzenlemede tür, miktar ve açıklama güncellenebilir.'
            : undefined
        }
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3.5 py-2.5 text-sm text-[#B91C1C] dark:border-[#F87171]/30 dark:bg-[#F87171]/10 dark:text-[#F87171]">
              {errorMsg}
            </div>
          )}

          {!fixedCustomerId && !isEditing && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                Müşteri *
              </label>
              <select
                value={musteriId}
                onChange={(e) => setMusteriId(e.target.value)}
                required
                className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
              >
                <option value="">Müşteri seçin</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.sira} — {c.ad} {c.soyad}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(mode === 'emanet-genel' || mode === 'borc-genel') && !isEditing && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                İşlem Tipi *
              </label>
              <div className="grid grid-cols-2 gap-2">
                {isEmanetCategory ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleOperationTypeSelect('emanet-birak')}
                      className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                        islemTipi === 'emanet-birak'
                          ? 'border-[#15803D] bg-[#15803D]/10 text-[#15803D] dark:border-[#4ADE80] dark:text-[#4ADE80]'
                          : 'border-[#D5CEC0] text-[#6B665D] dark:border-[#3A3730] dark:text-[#A69F93]'
                      }`}
                    >
                      Emanet Bırak (+)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOperationTypeSelect('emanet-al')}
                      className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                        islemTipi === 'emanet-al'
                          ? 'border-[#1A1917] bg-[#F3EFE6] text-[#1A1917] dark:border-[#D1AF68] dark:bg-[#2A2823] dark:text-[#F4F0E8]'
                          : 'border-[#D5CEC0] text-[#6B665D] dark:border-[#3A3730] dark:text-[#A69F93]'
                      }`}
                    >
                      Emanet İade (-)
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleOperationTypeSelect('borc-ver')}
                      className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                        islemTipi === 'borc-ver'
                          ? 'border-[#B91C1C] bg-[#B91C1C]/10 text-[#B91C1C] dark:border-[#F87171] dark:text-[#F87171]'
                          : 'border-[#D5CEC0] text-[#6B665D] dark:border-[#3A3730] dark:text-[#A69F93]'
                      }`}
                    >
                      Borç Ver (+)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOperationTypeSelect('borc-ode')}
                      className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                        islemTipi === 'borc-ode'
                          ? 'border-[#15803D] bg-[#15803D]/10 text-[#15803D] dark:border-[#4ADE80] dark:text-[#4ADE80]'
                          : 'border-[#D5CEC0] text-[#6B665D] dark:border-[#3A3730] dark:text-[#A69F93]'
                      }`}
                    >
                      Borç Öde (-)
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {isEditing && (
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3 text-xs sm:grid-cols-2 dark:border-[#2B2924] dark:bg-[#121210]">
              <div>
                <span className="text-[#6B665D] dark:text-[#A69F93]">İşlem Tipi: </span>
                <strong className="text-[#1A1917] dark:text-[#F4F0E8]">
                  {islemTipi === 'emanet-birak'
                    ? 'Emanet Bırak'
                    : islemTipi === 'emanet-al'
                      ? 'Emanet İade'
                      : islemTipi === 'borc-ver'
                        ? 'Borç Ver'
                        : 'Borç Öde'}
                </strong>
              </div>
              <div>
                <span className="text-[#6B665D] dark:text-[#A69F93]">İşlem Tarihi: </span>
                <strong className="font-mono-num text-[#1A1917] dark:text-[#F4F0E8]">
                  {formatDateTime(editingEmanet?.tarih || editingDebt?.tarih)}
                </strong>
              </div>
            </div>
          )}

          {noEligibleTypes ? (
            <div className="rounded-lg border border-[#B38B3F]/40 bg-[#FAF8F4] p-4 text-sm text-[#6B665D] dark:bg-[#121210] dark:text-[#A69F93]">
              {islemTipi === 'emanet-al'
                ? 'Seçili müşterinin iade edilebilecek pozitif emanet bakiyesi bulunmuyor.'
                : 'Seçili müşterinin ödenebilecek aktif borç bakiyesi bulunmuyor.'}
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                  {isEmanetCategory ? 'Emanet Türü *' : 'Borç Türü *'}
                </label>
                <select
                  value={turId}
                  onChange={(e) => setTurId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
                >
                  {availableTypes.length === 0 && <option value="">Önce tür tanımlayın</option>}
                  {availableTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.sembol} {t.isim} ({t.takipSekli})
                    </option>
                  ))}
                </select>
              </div>

              {(islemTipi === 'emanet-al' || islemTipi === 'borc-ode') && selectedType && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-xs dark:border-[#302E29] dark:bg-[#121210]">
                  <span className="text-[#6B665D] dark:text-[#A69F93]">
                    {islemTipi === 'emanet-al' ? 'Mevcut Emanet Bakiyesi:' : 'Mevcut Borç Tutarı:'}{' '}
                    <strong className="font-mono-num text-[#1A1917] dark:text-[#F4F0E8]">
                      {formatMiktarWithBirim(selectedBalance, selectedType.takipSekli)}
                    </strong>
                  </span>
                  {islemTipi === 'borc-ode' && selectedBalance > 0 && (
                    <button
                      type="button"
                      onClick={handlePayFull}
                      className="rounded-md border border-[#15803D]/35 bg-[#15803D]/10 px-2.5 py-1 text-xs font-semibold text-[#15803D] transition-colors hover:bg-[#15803D]/20 dark:border-[#4ADE80]/35 dark:text-[#4ADE80]"
                    >
                      Tamamını Öde ({formatNumber(selectedBalance, selectedType.takipSekli === 'adet' && Number.isInteger(selectedBalance) ? 0 : 2)})
                    </button>
                  )}
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                  Miktar ({selectedType?.takipSekli || 'birim'}) *
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  required
                  value={miktar}
                  onChange={(e) => setMiktar(e.target.value)}
                  placeholder="0.00"
                  className="font-mono-num w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
                />
              </div>

              {!isEditing && (mode === 'emanet-genel' || mode === 'borc-genel') && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                    Tarih ve Saat
                  </label>
                  <input
                    type="datetime-local"
                    value={tarihInput}
                    onChange={(e) => setTarihInput(e.target.value)}
                    className="font-mono-num w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
                  />
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                  Açıklama
                </label>
                <input
                  type="text"
                  value={aciklama}
                  onChange={(e) => setAciklama(e.target.value)}
                  placeholder="İşlem açıklaması..."
                  className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
                />
              </div>
            </>
          )}

          {isEditing && (
            <div className="border-t border-[#EFEAE0] pt-3 dark:border-[#2B2924]">
              <button
                type="button"
                onClick={() => setConfirmReverseOpen(true)}
                className="inline-flex items-center gap-2 text-xs font-medium text-[#946F25] hover:underline dark:text-[#D1AF68]"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                İşlem yönünü değiştir (onay gerektirir)
              </button>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#D5CEC0] bg-white px-4 py-2 text-sm font-medium text-[#1A1917] hover:bg-[#FAF8F4] disabled:opacity-50 dark:border-[#3A3730] dark:bg-[#23221E] dark:text-[#F4F0E8] dark:hover:bg-[#2C2A25]"
            >
              İptal
            </button>
            {!noEligibleTypes && (
              <button
                type="submit"
                disabled={submitting || availableTypes.length === 0}
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#1A1917] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] disabled:opacity-50 dark:bg-[#C9A45C] dark:text-[#1A1917] dark:hover:bg-[#D7B673]"
              >
                {submitting ? 'Kaydediliyor...' : isEditing ? 'Güncelle' : 'Kaydet'}
              </button>
            )}
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={confirmReverseOpen}
        onClose={() => setConfirmReverseOpen(false)}
        onConfirm={handleConfirmReverseDirection}
        loading={submitting}
        variant="warning"
        title="İşlem Yönünü Değiştir"
        description={
          editingEmanet
            ? `Bu kaydın işlem yönü "${editingEmanet.islemTipi === 'emanet-birak' ? 'Emanet Bırak' : 'Emanet İade'}" yerine "${editingEmanet.islemTipi === 'emanet-birak' ? 'Emanet İade' : 'Emanet Bırak'}" olarak değiştirilecektir. Devam etmek istiyor musunuz?`
            : `Bu kaydın işlem yönü "${editingDebt?.islemTipi === 'borc-ver' ? 'Borç Ver' : 'Borç Öde'}" yerine "${editingDebt?.islemTipi === 'borc-ver' ? 'Borç Öde' : 'Borç Ver'}" olarak değiştirilecektir. Devam etmek istiyor musunuz?`
        }
        confirmLabel="Yönü Değiştir"
      />
    </>
  );
};
