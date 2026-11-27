import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Edit2, Plus, Search, Trash2, Vault } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMiktarWithBirim, parseSafeDate } from '../lib/calculations';
import { getTypeMap } from '../lib/export';
import { TransactionModal } from '../components/TransactionModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { EmanetRecord } from '../types';

export const EmanetsPage: React.FC = () => {
  const { customers, emanets, emanetTypes, archivedTypes, deleteEmanet, isLoading } = useData();
  const toast = useToast();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'emanet-birak' | 'emanet-al'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<EmanetRecord | null>(null);
  const [deletingRecord, setDeletingRecord] = useState<EmanetRecord | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const typeMap = useMemo(
    () => getTypeMap(emanetTypes, archivedTypes),
    [emanetTypes, archivedTypes],
  );

  const filteredEmanets = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    return [...emanets]
      .filter((e) => {
        if (typeFilter !== 'all' && e.islemTipi !== typeFilter) return false;
        if (!q) return true;
        const cust = customerMap.get(e.musteriId);
        const tur = typeMap.get(e.turId);
        const custName = cust ? `${cust.ad} ${cust.soyad}`.toLocaleLowerCase('tr-TR') : '';
        const turName = tur ? tur.isim.toLocaleLowerCase('tr-TR') : '';
        const desc = (e.aciklama || '').toLocaleLowerCase('tr-TR');
        return custName.includes(q) || turName.includes(q) || desc.includes(q);
      })
      .sort((a, b) => (parseSafeDate(b.tarih)?.getTime() ?? 0) - (parseSafeDate(a.tarih)?.getTime() ?? 0));
  }, [emanets, typeFilter, search, customerMap, typeMap]);

  const handleConfirmDelete = async () => {
    if (!deletingRecord) return;
    setBusyDelete(true);
    try {
      await deleteEmanet(deletingRecord);
      toast.success('Emanet hareketi geri dönüşüm kutusuna taşındı');
      setDeletingRecord(null);
    } catch (err) {
      toast.error('Silme hatası', err instanceof Error ? err.message : 'Kayıt silinemedi.');
    } finally {
      setBusyDelete(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#6B665D] dark:text-[#A69F93]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Müşteri, tür veya açıklama ara..."
              className="w-full rounded-lg border border-[#D5CEC0] bg-white py-2.5 pl-10 pr-4 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#302E29] dark:bg-[#1B1A17] dark:text-[#F4F0E8]"
            />
          </div>
          <div className="flex items-center gap-1 self-start rounded-lg bg-[#F3EFE6] p-1 dark:bg-[#1B1A17]">
            {(
              [
                ['all', 'Tümü'],
                ['emanet-birak', 'Emanet Bırak'],
                ['emanet-al', 'Emanet İade'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTypeFilter(k)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  typeFilter === k
                    ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#2A2823] dark:text-[#F4F0E8]'
                    : 'text-[#6B665D] dark:text-[#A69F93]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingRecord(null);
            setModalOpen(true);
          }}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1A1917] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917]"
        >
          <Plus className="h-4 w-4" />
          <span>Yeni Emanet Hareketi</span>
        </button>
      </div>

      {isLoading && emanets.length === 0 ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]" />
      ) : filteredEmanets.length === 0 ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 text-center dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <Vault className="mx-auto h-9 w-9 text-[#946F25] dark:text-[#D1AF68]" />
          <p className="mt-3 text-sm font-semibold">Emanet hareketi bulunamadı</p>
          <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
            Yeni emanet hareketi ekleyerek müşteri emanetlerini takip edebilirsiniz.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#EFEAE0] bg-[#FAF8F4] text-xs font-semibold text-[#6B665D] dark:border-[#2B2924] dark:bg-[#151411] dark:text-[#A69F93]">
                  <th className="px-4 py-3">Tarih</th>
                  <th className="px-4 py-3">İşlem Yönü</th>
                  <th className="px-4 py-3">Müşteri</th>
                  <th className="px-4 py-3">Tür</th>
                  <th className="px-4 py-3 text-right">Miktar</th>
                  <th className="px-4 py-3">Açıklama</th>
                  <th className="px-4 py-3 text-right">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                {filteredEmanets.map((e) => {
                  const cust = customerMap.get(e.musteriId);
                  const tur = typeMap.get(e.turId);
                  const isLeave = e.islemTipi === 'emanet-birak';
                  return (
                    <tr
                      key={e.id}
                      className="transition-colors hover:bg-[#FAF8F4]/70 dark:hover:bg-[#22211C]"
                    >
                      <td className="font-mono-num whitespace-nowrap px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                        {formatDateTime(e.tarih)}
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-xs font-semibold ${
                          isLeave
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-[#6B665D] dark:text-[#CFC9BD]'
                        }`}
                      >
                        {isLeave ? 'Emanet Bırak (+)' : 'Emanet İade (-)'}
                      </td>
                      <td className="px-4 py-3 font-medium">
                        {cust ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/musteriler/${cust.id}`)}
                            className="hover:text-[#8B6924] hover:underline dark:hover:text-[#D1AF68]"
                          >
                            {cust.ad} {cust.soyad}
                          </button>
                        ) : (
                          <span className="text-[#6B665D]">Bilinmeyen Müşteri</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                      </td>
                      <td
                        className={`font-mono-num whitespace-nowrap px-4 py-3 text-right font-bold ${
                          isLeave
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-[#1A1917] dark:text-[#F4F0E8]'
                        }`}
                      >
                        {formatMiktarWithBirim(e.miktar, tur?.takipSekli || 'gram')}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                        {e.aciklama || '-'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRecord(e);
                              setModalOpen(true);
                            }}
                            aria-label="Düzenle"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#524E46] hover:bg-[#F3EFE6] dark:text-[#CFC9BD] dark:hover:bg-[#2A2823]"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingRecord(e)}
                            aria-label="Sil"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#B91C1C] hover:bg-[#B91C1C]/10 dark:text-[#F87171]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <TransactionModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingRecord(null);
        }}
        mode="emanet-genel"
        editingEmanet={editingRecord}
      />

      <ConfirmDialog
        isOpen={Boolean(deletingRecord)}
        onClose={() => setDeletingRecord(null)}
        onConfirm={handleConfirmDelete}
        loading={busyDelete}
        title="Emanet Hareketini Sil"
        description="Seçili emanet hareketi 30 gün süreyle geri dönüşüm kutusuna taşınacaktır. Onaylıyor musunuz?"
        confirmLabel="Sil"
      />
    </div>
  );
};
