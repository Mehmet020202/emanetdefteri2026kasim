import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Edit2, HandCoins, Plus, Search, Trash2 } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMiktarWithBirim, parseSafeDate } from '../lib/calculations';
import { getTypeMap } from '../lib/export';
import { TransactionModal } from '../components/TransactionModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { DebtRecord } from '../types';

export const DebtsPage: React.FC = () => {
  const { customers, debts, emanetTypes, archivedTypes, deleteDebt, isLoading } = useData();
  const toast = useToast();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'borc-ver' | 'borc-ode'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<DebtRecord | null>(null);
  const [deletingRecord, setDeletingRecord] = useState<DebtRecord | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const typeMap = useMemo(
    () => getTypeMap(emanetTypes, archivedTypes),
    [emanetTypes, archivedTypes],
  );

  const filteredDebts = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    return [...debts]
      .filter((d) => {
        if (typeFilter !== 'all' && d.islemTipi !== typeFilter) return false;
        if (!q) return true;
        const cust = customerMap.get(d.musteriId);
        const tur = typeMap.get(d.turId);
        const custName = cust ? `${cust.ad} ${cust.soyad}`.toLocaleLowerCase('tr-TR') : '';
        const turName = tur ? tur.isim.toLocaleLowerCase('tr-TR') : '';
        const desc = (d.aciklama || '').toLocaleLowerCase('tr-TR');
        return custName.includes(q) || turName.includes(q) || desc.includes(q);
      })
      .sort((a, b) => (parseSafeDate(b.tarih)?.getTime() ?? 0) - (parseSafeDate(a.tarih)?.getTime() ?? 0));
  }, [debts, typeFilter, search, customerMap, typeMap]);

  const handleConfirmDelete = async () => {
    if (!deletingRecord) return;
    setBusyDelete(true);
    try {
      await deleteDebt(deletingRecord);
      toast.success('Borç hareketi geri dönüşüm kutusuna taşındı');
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
                ['borc-ver', 'Borç Ver'],
                ['borc-ode', 'Borç Öde'],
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
          <span>Yeni Borç Hareketi</span>
        </button>
      </div>

      {isLoading && debts.length === 0 ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]" />
      ) : filteredDebts.length === 0 ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 text-center dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <HandCoins className="mx-auto h-9 w-9 text-[#946F25] dark:text-[#D1AF68]" />
          <p className="mt-3 text-sm font-semibold">Borç hareketi bulunamadı</p>
          <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
            Yeni borç verme veya borç ödeme kaydı ekleyebilirsiniz.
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
                {filteredDebts.map((d) => {
                  const cust = customerMap.get(d.musteriId);
                  const tur = typeMap.get(d.turId);
                  const isGive = d.islemTipi === 'borc-ver';
                  return (
                    <tr
                      key={d.id}
                      className="transition-colors hover:bg-[#FAF8F4]/70 dark:hover:bg-[#22211C]"
                    >
                      <td className="font-mono-num whitespace-nowrap px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                        {formatDateTime(d.tarih)}
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-xs font-semibold ${
                          isGive
                            ? 'text-[#B91C1C] dark:text-[#F87171]'
                            : 'text-[#15803D] dark:text-[#4ADE80]'
                        }`}
                      >
                        {isGive ? 'Borç Ver (+)' : 'Borç Öde (-)'}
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
                          isGive
                            ? 'text-[#B91C1C] dark:text-[#F87171]'
                            : 'text-[#15803D] dark:text-[#4ADE80]'
                        }`}
                      >
                        {formatMiktarWithBirim(d.miktar, tur?.takipSekli || 'gram')}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                        {d.aciklama || '-'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRecord(d);
                              setModalOpen(true);
                            }}
                            aria-label="Düzenle"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#524E46] hover:bg-[#F3EFE6] dark:text-[#CFC9BD] dark:hover:bg-[#2A2823]"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingRecord(d)}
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
        mode="borc-genel"
        editingDebt={editingRecord}
      />

      <ConfirmDialog
        isOpen={Boolean(deletingRecord)}
        onClose={() => setDeletingRecord(null)}
        onConfirm={handleConfirmDelete}
        loading={busyDelete}
        title="Borç Hareketini Sil"
        description="Seçili borç hareketi 30 gün süreyle geri dönüşüm kutusuna taşınacaktır. Onaylıyor musunuz?"
        confirmLabel="Sil"
      />
    </div>
  );
};
