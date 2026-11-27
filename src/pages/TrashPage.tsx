import React, { useMemo, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMiktarWithBirim } from '../lib/calculations';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { TrashItemType, TrashRecord } from '../types';

type FilterType = 'all' | TrashItemType | 'expired';

function getRemainingDays(expiresAt: string): { expired: boolean; label: string } {
  const expMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(expMs)) return { expired: false, label: '30 gün kaldı' };
  const diff = expMs - Date.now();
  if (diff <= 0) return { expired: true, label: 'Süresi doldu' };
  const days = Math.ceil(diff / (24 * 60 * 60 * 1000));
  return { expired: false, label: `${days} gün kaldı` };
}

export const TrashPage: React.FC = () => {
  const {
    trash,
    emanetTypes,
    archivedTypes,
    restoreFromTrash,
    permanentlyDeleteFromTrash,
    emptyTrash,
  } = useData();
  const toast = useToast();

  const [filter, setFilter] = useState<FilterType>('all');
  const [restoringItem, setRestoringItem] = useState<TrashRecord | null>(null);
  const [deletingItem, setDeletingItem] = useState<TrashRecord | null>(null);
  const [emptyConfirmOpen, setEmptyConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const typeMap = useMemo(() => {
    const m = new Map(archivedTypes.map((t) => [t.id, t]));
    for (const t of emanetTypes) m.set(t.id, t);
    return m;
  }, [emanetTypes, archivedTypes]);

  const expiredIds = useMemo(
    () => trash.filter((t) => getRemainingDays(t.expiresAt).expired).map((t) => t.id),
    [trash],
  );

  const filteredTrash = useMemo(() => {
    return trash.filter((item) => {
      const rem = getRemainingDays(item.expiresAt);
      if (filter === 'expired') return rem.expired;
      if (filter === 'all') return true;
      return item.type === filter;
    });
  }, [trash, filter]);

  const describeTrashItem = (item: TrashRecord): { title: string; detail: string; typeLabel: string } => {
    const d = item.data || {};
    if (item.type === 'customer') {
      const emCount = item.relatedSummary?.emanets ?? 0;
      const deCount = item.relatedSummary?.debts ?? 0;
      return {
        typeLabel: 'Müşteri',
        title: `#${String(d.sira ?? '-')} ${String(d.ad ?? '')} ${String(d.soyad ?? '')}`.trim(),
        detail:
          emCount + deCount > 0
            ? `İlişkili ${emCount} emanet ve ${deCount} borç hareketiyle silindi`
            : String(d.telefon || 'Telefon yok'),
      };
    }
    if (item.type === 'emanet') {
      const tur = typeMap.get(String(d.turId || ''));
      return {
        typeLabel: 'Emanet',
        title: `${d.islemTipi === 'emanet-birak' ? 'Emanet Bırak' : 'Emanet İade'} · ${formatMiktarWithBirim(d.miktar, tur?.takipSekli || 'gram')}`,
        detail: `${tur ? tur.isim : 'Tür'} · ${String(d.aciklama || '-')}`,
      };
    }
    if (item.type === 'debt') {
      const tur = typeMap.get(String(d.turId || ''));
      return {
        typeLabel: 'Borç',
        title: `${d.islemTipi === 'borc-ver' ? 'Borç Ver' : 'Borç Öde'} · ${formatMiktarWithBirim(d.miktar, tur?.takipSekli || 'gram')}`,
        detail: `${tur ? tur.isim : 'Tür'} · ${String(d.aciklama || '-')}`,
      };
    }
    return {
      typeLabel: 'Emanet Türü',
      title: `${String(d.sembol || '')} ${String(d.isim || 'Adsız Tür')}`.trim(),
      detail: `Takip şekli: ${String(d.takipSekli || 'gram')}`,
    };
  };

  const handleRestore = async () => {
    if (!restoringItem) return;
    setBusy(true);
    try {
      const res = await restoreFromTrash(restoringItem);
      if (restoringItem.type === 'customer' && res.restoredEmanets + res.restoredDebts > 0) {
        toast.success(
          'Müşteri ve ilişkili kayıtlar geri yüklendi',
          `${res.restoredEmanets} emanet ve ${res.restoredDebts} borç hareketi kurtarıldı.`,
        );
      } else {
        toast.success('Kayıt başarıyla geri yüklendi');
      }
      setRestoringItem(null);
    } catch (err) {
      toast.error('Geri yükleme hatası', err instanceof Error ? err.message : 'Geri yüklenemedi.');
      setRestoringItem(null);
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (!deletingItem) return;
    setBusy(true);
    try {
      await permanentlyDeleteFromTrash([deletingItem.id]);
      toast.success('Kayıt kalıcı olarak silindi');
      setDeletingItem(null);
    } catch (err) {
      toast.error('Silme hatası', err instanceof Error ? err.message : 'Kalıcı silme başarısız.');
    } finally {
      setBusy(false);
    }
  };

  const handleEmptyTrash = async () => {
    setBusy(true);
    try {
      await emptyTrash();
      toast.success('Geri dönüşüm kutusu tamamen boşaltıldı');
      setEmptyConfirmOpen(false);
    } catch (err) {
      toast.error('Hata', err instanceof Error ? err.message : 'Kutu boşaltılamadı.');
    } finally {
      setBusy(false);
    }
  };

  const handleCleanExpired = async () => {
    if (expiredIds.length === 0) return;
    setBusy(true);
    try {
      await permanentlyDeleteFromTrash(expiredIds);
      toast.success(`${expiredIds.length} süresi dolmuş kayıt temizlendi`);
    } catch (err) {
      toast.error('Hata', err instanceof Error ? err.message : 'Temizleme başarısız.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3EFE6] p-1 dark:bg-[#1B1A17]">
          {(
            [
              ['all', 'Tümü'],
              ['customer', 'Müşteri'],
              ['emanet', 'Emanet'],
              ['debt', 'Borç'],
              ['emanetType', 'Emanet Türü'],
              ['expired', `Süresi Dolanlar (${expiredIds.length})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === k
                  ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#2A2823] dark:text-[#F4F0E8]'
                  : 'text-[#6B665D] dark:text-[#A69F93]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {expiredIds.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={handleCleanExpired}
              className="min-h-10 rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A1917] hover:bg-[#FAF8F4] dark:border-[#3A3730] dark:bg-[#1B1A17] dark:text-[#F4F0E8]"
            >
              Süresi Dolanları Temizle ({expiredIds.length})
            </button>
          )}
          {trash.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setEmptyConfirmOpen(true)}
              className="min-h-10 rounded-lg border border-[#B91C1C]/35 bg-white px-3.5 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/10 dark:bg-[#1B1A17] dark:text-[#F87171]"
            >
              Kutuyu Tamamen Boşalt
            </button>
          )}
        </div>
      </div>

      {filteredTrash.length === 0 ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 text-center dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <Trash2 className="mx-auto h-9 w-9 text-[#946F25] dark:text-[#D1AF68]" />
          <p className="mt-3 text-sm font-semibold">Geri dönüşüm kutusu boş</p>
          <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
            Silinen kayıtlar 30 gün boyunca burada güvenle saklanır.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#EFEAE0] rounded-xl border border-[#E5DFD3] bg-white dark:divide-[#2B2924] dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          {filteredTrash.map((item) => {
            const info = describeTrashItem(item);
            const rem = getRemainingDays(item.expiresAt);

            return (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[#8B6924] dark:text-[#D1AF68]">
                      {info.typeLabel}
                    </span>
                    <span aria-hidden="true" className="text-[#A69F93]">
                      ·
                    </span>
                    <span className="font-mono-num text-[#6B665D] dark:text-[#A69F93]">
                      Silinme: {formatDateTime(item.deletedAt)}
                    </span>
                    <span aria-hidden="true" className="text-[#A69F93]">
                      ·
                    </span>
                    <span
                      className={`font-semibold ${
                        rem.expired
                          ? 'text-[#B91C1C] dark:text-[#F87171]'
                          : 'text-[#6B665D] dark:text-[#CFC9BD]'
                      }`}
                    >
                      {rem.label}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold">{info.title}</p>
                  <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">{info.detail}</p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {!rem.expired && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRestoringItem(item)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#15803D]/35 bg-[#15803D]/10 px-3 py-1.5 text-xs font-semibold text-[#15803D] hover:bg-[#15803D]/15 dark:text-[#4ADE80]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Geri Yükle</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDeletingItem(item)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#B91C1C]/30 px-3 py-1.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/10 dark:text-[#F87171]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Kalıcı Sil</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(restoringItem)}
        onClose={() => setRestoringItem(null)}
        onConfirm={handleRestore}
        loading={busy}
        variant="warning"
        title="Kaydı Geri Yükle"
        description={
          restoringItem?.type === 'customer'
            ? `Bu müşteri kaydı ile birlikte geri dönüşüm kutusunda bulunan ilişkili ${
                trash.filter(
                  (t) =>
                    t.id !== restoringItem.id &&
                    (t.parentCustomerId === restoringItem.originalId ||
                      (restoringItem.relatedTrashIds || []).includes(t.id)),
                ).length
              } adet emanet/borç hareketi de geri yüklenecektir. Onaylıyor musunuz?`
            : 'Seçili kayıt aktif deftere geri yüklenecektir. Onaylıyor musunuz?'
        }
        confirmLabel="Geri Yükle"
      />

      <ConfirmDialog
        isOpen={Boolean(deletingItem)}
        onClose={() => setDeletingItem(null)}
        onConfirm={handlePermanentDelete}
        loading={busy}
        title="Kalıcı Olarak Sil"
        description="Bu kayıt kalıcı olarak silinecek ve bir daha geri getirilemeyecektir. Emin misiniz?"
        confirmLabel="Kalıcı Sil"
      />

      <ConfirmDialog
        isOpen={emptyConfirmOpen}
        onClose={() => setEmptyConfirmOpen(false)}
        onConfirm={handleEmptyTrash}
        loading={busy}
        title="Geri Dönüşüm Kutusunu Boşalt"
        description={`Geri dönüşüm kutusundaki tüm ${trash.length} kayıt kalıcı olarak silinecektir. Bu işlem geri alınamaz.`}
        confirmLabel="Tamamen Boşalt"
      />
    </div>
  );
};
