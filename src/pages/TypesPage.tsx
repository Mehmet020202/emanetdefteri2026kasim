import React, { useMemo, useState } from 'react';
import { Edit2, Gem, Plus, Trash2 } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { normalizeTakipSekli } from '../lib/calculations';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { EmanetType, TakipSekli } from '../types';

const SYMBOL_PRESETS = ['Au', 'Ag', '₺', '💍', '🪙', '⚖️', '💎', '★'];
const COLOR_PRESETS = ['#B38B3F', '#8B6924', '#1A1917', '#524E46', '#15803D', '#B91C1C'];

export const TypesPage: React.FC = () => {
  const { emanetTypes, emanets, debts, addEmanetType, updateEmanetType, deleteEmanetType, isLoading } =
    useData();
  const toast = useToast();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<EmanetType | null>(null);
  const [deletingType, setDeletingType] = useState<EmanetType | null>(null);

  const [isim, setIsim] = useState('');
  const [takipSekli, setTakipSekli] = useState<TakipSekli>('gram');
  const [sembol, setSembol] = useState('Au');
  const [renk, setRenk] = useState('#B38B3F');
  const [aciklama, setAciklama] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const usageMap = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of emanets) counts[e.turId] = (counts[e.turId] || 0) + 1;
    for (const d of debts) counts[d.turId] = (counts[d.turId] || 0) + 1;
    return counts;
  }, [emanets, debts]);

  const openCreateModal = () => {
    setEditingType(null);
    setIsim('');
    setTakipSekli('gram');
    setSembol('Au');
    setRenk('#B38B3F');
    setAciklama('');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (t: EmanetType) => {
    setEditingType(t);
    setIsim(t.isim);
    setTakipSekli(normalizeTakipSekli(t.takipSekli));
    setSembol(t.sembol || 'Au');
    setRenk(t.renk || '#B38B3F');
    setAciklama(t.aciklama || '');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!isim.trim()) {
      setErrorMsg('Tür ismi zorunludur.');
      return;
    }
    setSubmitting(true);
    try {
      if (editingType) {
        await updateEmanetType(editingType.id, { isim, takipSekli, sembol, renk, aciklama });
        toast.success('Emanet türü güncellendi');
      } else {
        await addEmanetType({ isim, takipSekli, sembol, renk, aciklama });
        toast.success('Yeni emanet türü eklendi');
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Tür kaydedilemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingType) return;
    setSubmitting(true);
    try {
      await deleteEmanetType(deletingType);
      toast.success('Tür geri dönüşüm kutusuna taşındı');
      setDeletingType(null);
    } catch (err) {
      toast.error('Silme hatası', err instanceof Error ? err.message : 'Tür silinemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddStandardDefaults = async () => {
    setSubmitting(true);
    try {
      const defaults: Array<{
        isim: string;
        takipSekli: TakipSekli;
        sembol: string;
        renk: string;
        aciklama: string;
      }> = [
        { isim: '24 Ayar Has Altın', takipSekli: 'gram', sembol: 'Au', renk: '#B38B3F', aciklama: '995 / 999 has altın gram takibi' },
        { isim: '22 Ayar Bilezik', takipSekli: 'gram', sembol: '💍', renk: '#8B6924', aciklama: '22 ayar işçilikli altın' },
        { isim: 'Çeyrek Altın', takipSekli: 'adet', sembol: '🪙', renk: '#C9A45C', aciklama: 'Adet bazlı çeyrek ziynet' },
        { isim: 'Türk Lirası', takipSekli: 'TL', sembol: '₺', renk: '#1A1917', aciklama: 'Nakit TL emanet ve borç' },
      ];
      for (const item of defaults) {
        await addEmanetType(item);
      }
      toast.success('Standart kuyumcu türleri eklendi');
    } catch (err) {
      toast.error('Ekleme hatası', err instanceof Error ? err.message : 'Türler eklenemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const deletingUsageCount = deletingType ? usageMap[deletingType.id] || 0 : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[#6B665D] dark:text-[#A69F93]">
          Altın, ziynet ve para birimlerini kendi takip şekilleriyle (gram, adet, TL) tanımlayın.
        </p>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1A1917] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917]"
        >
          <Plus className="h-4 w-4" />
          <span>Yeni Tür Ekle</span>
        </button>
      </div>

      {isLoading && emanetTypes.length === 0 ? (
        <div className="h-48 animate-pulse rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]" />
      ) : emanetTypes.length === 0 ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 text-center dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <Gem className="mx-auto h-9 w-9 text-[#946F25] dark:text-[#D1AF68]" />
          <p className="mt-3 text-sm font-semibold">Henüz emanet türü tanımlanmadı</p>
          <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
            Kendi türlerinizi ekleyebilir veya standart kuyumcu setini tek tıkla oluşturabilirsiniz.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={handleAddStandardDefaults}
              className="min-h-11 rounded-lg border border-[#B38B3F]/45 bg-[#FAF8F4] px-4 py-2 text-xs font-semibold text-[#8B6924] hover:bg-[#F3EFE6] disabled:opacity-50 dark:bg-[#23221E] dark:text-[#D1AF68]"
            >
              Standart Kuyumcu Türlerini Ekle
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-11 rounded-lg bg-[#1A1917] px-4 py-2 text-xs font-semibold text-white dark:bg-[#C9A45C] dark:text-[#1A1917]"
            >
              Özel Tür Oluştur
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {emanetTypes.map((t) => {
            const count = usageMap[t.id] || 0;
            return (
              <div
                key={t.id}
                className="flex flex-col justify-between rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E5DFD3] text-sm font-bold text-white dark:border-[#302E29]"
                        style={{ backgroundColor: t.renk || '#B38B3F' }}
                      >
                        {t.sembol}
                      </span>
                      <div>
                        <h3 className="font-display text-base font-semibold">{t.isim}</h3>
                        <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
                          Birim: <strong className="text-[#1A1917] dark:text-[#F4F0E8]">{t.takipSekli}</strong>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono-num">{count}</span> işlem
                        </p>
                      </div>
                    </div>
                  </div>
                  {t.aciklama && (
                    <p className="mt-3 text-xs leading-relaxed text-[#524E46] dark:text-[#CFC9BD]">
                      {t.aciklama}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-end gap-2 border-t border-[#EFEAE0] pt-3 dark:border-[#2B2924]">
                  <button
                    type="button"
                    onClick={() => openEditModal(t)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E5DFD3] px-3 text-xs font-medium hover:bg-[#FAF8F4] dark:border-[#302E29] dark:hover:bg-[#24231E]"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                    <span>Düzenle</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingType(t)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#B91C1C]/30 px-3 text-xs font-medium text-[#B91C1C] hover:bg-[#B91C1C]/10 dark:text-[#F87171]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Sil</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={modalOpen}
        onClose={submitting ? () => {} : () => setModalOpen(false)}
        title={editingType ? 'Emanet Türünü Düzenle' : 'Yeni Emanet Türü Ekle'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3.5 py-2.5 text-sm text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Tür İsmi *
            </label>
            <input
              type="text"
              required
              value={isim}
              onChange={(e) => setIsim(e.target.value)}
              placeholder="Örn. 24 Ayar Has Altın"
              className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Takip Şekli *
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['gram', 'adet', 'TL'] as const).map((unit) => (
                <button
                  key={unit}
                  type="button"
                  onClick={() => setTakipSekli(unit)}
                  className={`min-h-11 rounded-lg border text-sm font-semibold transition-colors ${
                    takipSekli === unit
                      ? 'border-[#1A1917] bg-[#1A1917] text-white dark:border-[#C9A45C] dark:bg-[#C9A45C] dark:text-[#1A1917]'
                      : 'border-[#D5CEC0] text-[#524E46] dark:border-[#3A3730] dark:text-[#CFC9BD]'
                  }`}
                >
                  {unit === 'gram' ? 'Gram' : unit === 'adet' ? 'Adet' : 'TL'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Sembol
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {SYMBOL_PRESETS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSembol(s)}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg border text-sm font-semibold ${
                    sembol === s
                      ? 'border-[#B38B3F] bg-[#FAF8F4] dark:border-[#D1AF68] dark:bg-[#2A2823]'
                      : 'border-[#E5DFD3] dark:border-[#302E29]'
                  }`}
                >
                  {s}
                </button>
              ))}
              <input
                type="text"
                maxLength={4}
                value={sembol}
                onChange={(e) => setSembol(e.target.value)}
                aria-label="Özel sembol"
                className="h-9 w-16 rounded-lg border border-[#D5CEC0] bg-white px-2 text-center text-sm dark:border-[#3A3730] dark:bg-[#121210]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Renk
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setRenk(c)}
                  aria-label={`Renk ${c}`}
                  className={`h-8 w-8 rounded-lg border-2 ${
                    renk === c ? 'border-[#1A1917] dark:border-white' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <input
                type="color"
                value={renk}
                onChange={(e) => setRenk(e.target.value)}
                aria-label="Özel renk seç"
                className="h-8 w-10 cursor-pointer rounded border border-[#D5CEC0] bg-transparent"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              Açıklama
            </label>
            <textarea
              rows={2}
              value={aciklama}
              onChange={(e) => setAciklama(e.target.value)}
              placeholder="İsteğe bağlı açıklama..."
              className="w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8]"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="min-h-11 rounded-lg border border-[#D5CEC0] px-4 py-2 text-sm font-medium dark:border-[#3A3730]"
            >
              İptal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 rounded-lg bg-[#1A1917] px-5 py-2 text-sm font-semibold text-white dark:bg-[#C9A45C] dark:text-[#1A1917]"
            >
              {submitting ? 'Kaydediliyor...' : editingType ? 'Güncelle' : 'Tür Ekle'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deletingType)}
        onClose={() => setDeletingType(null)}
        onConfirm={handleConfirmDelete}
        loading={submitting}
        title="Emanet Türünü Sil"
        description={
          deletingUsageCount > 0
            ? `"${deletingType?.isim}" türü ${deletingUsageCount} adet geçmiş işlemde kullanılmış. Türü sildiğinizde geçmiş işlemleriniz korunur ve bozulmaz; tür kaydı 30 gün süreyle geri dönüşüm kutusuna taşınır. Devam etmek istiyor musunuz?`
            : `"${deletingType?.isim}" türünü geri dönüşüm kutusuna taşımak istiyor musunuz?`
        }
        confirmLabel="Geri Dönüşüm Kutusuna Taşı"
      />
    </div>
  );
};
