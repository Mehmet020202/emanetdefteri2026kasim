import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Edit2, Eye, Plus, Search, Trash2, Users } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDate, getMusteriNetBakiyeDurumu } from '../lib/calculations';
import { CustomerModal } from '../components/CustomerModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { Customer } from '../types';

export const CustomersPage: React.FC = () => {
  const { customers, emanets, debts, deleteCustomer, isLoading } = useData();
  const toast = useToast();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState<Customer | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    if (!q) return customers;
    return customers.filter((c) => {
      const fullName = `${c.ad} ${c.soyad}`.toLocaleLowerCase('tr-TR');
      return (
        fullName.includes(q) ||
        (c.telefon || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (c.email || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (c.not || '').toLocaleLowerCase('tr-TR').includes(q) ||
        String(c.sira).includes(q)
      );
    });
  }, [customers, search]);

  const handleConfirmDelete = async () => {
    if (!deletingCustomer) return;
    setDeleting(true);
    try {
      await deleteCustomer(deletingCustomer);
      toast.success('Müşteri ve ilişkili hareketler geri dönüşüm kutusuna taşındı');
      setDeletingCustomer(null);
    } catch (err) {
      toast.error(
        'Müşteri silinemedi',
        err instanceof Error ? err.message : 'Beklenmeyen bir hata oluştu.',
      );
    } finally {
      setDeleting(false);
    }
  };

  const relatedCountsForDelete = useMemo(() => {
    if (!deletingCustomer) return { emanetCount: 0, debtCount: 0 };
    return {
      emanetCount: emanets.filter((e) => e.musteriId === deletingCustomer.id).length,
      debtCount: debts.filter((d) => d.musteriId === deletingCustomer.id).length,
    };
  }, [deletingCustomer, emanets, debts]);

  return (
    <div className="space-y-5">
      {/* Header Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#6B665D] dark:text-[#A69F93]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Sıra, ad-soyad, telefon veya not ara..."
            className="w-full rounded-lg border border-[#D5CEC0] bg-white py-2.5 pl-10 pr-4 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#302E29] dark:bg-[#1B1A17] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingCustomer(null);
            setModalOpen(true);
          }}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1A1917] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917] dark:hover:bg-[#D7B673]"
        >
          <Plus className="h-4 w-4" />
          <span>Yeni Müşteri</span>
        </button>
      </div>

      {/* Empty / Loading */}
      {isLoading && customers.length === 0 ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]" />
      ) : filteredCustomers.length === 0 ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 text-center dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <Users className="mx-auto h-9 w-9 text-[#946F25] dark:text-[#D1AF68]" />
          <p className="mt-3 text-sm font-semibold">
            {customers.length === 0 ? 'Henüz müşteri kaydı yok' : 'Aramayla eşleşen müşteri yok'}
          </p>
          <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
            {customers.length === 0
              ? 'Yeni müşteri ekleyerek emanet ve borç takibini başlatabilirsiniz.'
              : 'Farklı bir arama terimi deneyin.'}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-xl border border-[#E5DFD3] bg-white md:block dark:border-[#2C2A25] dark:bg-[#1B1A17]">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#EFEAE0] bg-[#FAF8F4] text-xs font-semibold text-[#6B665D] dark:border-[#2B2924] dark:bg-[#151411] dark:text-[#A69F93]">
                  <th className="px-4 py-3">Sıra</th>
                  <th className="px-4 py-3">Ad Soyad</th>
                  <th className="px-4 py-3">Telefon</th>
                  <th className="px-4 py-3">Durum</th>
                  <th className="px-4 py-3">Not</th>
                  <th className="px-4 py-3">Kayıt Tarihi</th>
                  <th className="px-4 py-3 text-right">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                {filteredCustomers.map((c) => {
                  const durum = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
                  const durumColor =
                    durum.durum === 'alacakli'
                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                      : durum.durum === 'borclu' || durum.durum === 'karma'
                        ? 'text-[#B91C1C] dark:text-[#F87171]'
                        : 'text-[#6B665D] dark:text-[#A69F93]';

                  return (
                    <tr
                      key={c.id}
                      className="transition-colors hover:bg-[#FAF8F4]/70 dark:hover:bg-[#22211C]"
                    >
                      <td className="font-mono-num px-4 py-3 text-xs font-semibold text-[#8B6924] dark:text-[#D1AF68]">
                        #{c.sira}
                      </td>
                      <td className="px-4 py-3 font-semibold">
                        <button
                          type="button"
                          onClick={() => navigate(`/musteriler/${c.id}`)}
                          className="text-left hover:text-[#8B6924] hover:underline dark:hover:text-[#D1AF68]"
                        >
                          {c.ad} {c.soyad}
                        </button>
                      </td>
                      <td className="font-mono-num px-4 py-3 text-xs text-[#524E46] dark:text-[#CFC9BD]">
                        {c.telefon || '-'}
                      </td>
                      <td className={`px-4 py-3 text-xs font-semibold ${durumColor}`}>
                        {durum.genelDurum}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                        {c.not || '-'}
                      </td>
                      <td className="font-mono-num px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                        {formatDate(c.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => navigate(`/musteriler/${c.id}`)}
                            title="Detay"
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E5DFD3] px-2.5 text-xs font-medium hover:bg-[#F3EFE6] dark:border-[#302E29] dark:hover:bg-[#2A2823]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Detay</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCustomer(c);
                              setModalOpen(true);
                            }}
                            title="Düzenle"
                            aria-label="Müşteriyi düzenle"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#524E46] hover:bg-[#F3EFE6] dark:text-[#CFC9BD] dark:hover:bg-[#2A2823]"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingCustomer(c)}
                            title="Sil"
                            aria-label="Müşteriyi sil"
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

          {/* Mobile List */}
          <div className="space-y-3 md:hidden">
            {filteredCustomers.map((c) => {
              const durum = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
              const durumColor =
                durum.durum === 'alacakli'
                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                  : durum.durum === 'borclu' || durum.durum === 'karma'
                    ? 'text-[#B91C1C] dark:text-[#F87171]'
                    : 'text-[#6B665D] dark:text-[#A69F93]';

              return (
                <div
                  key={c.id}
                  className="rounded-xl border border-[#E5DFD3] bg-white p-4 dark:border-[#2C2A25] dark:bg-[#1B1A17]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/musteriler/${c.id}`)}
                      className="text-left"
                    >
                      <p className="text-sm font-semibold">
                        <span className="font-mono-num mr-1.5 text-xs text-[#8B6924] dark:text-[#D1AF68]">
                          #{c.sira}
                        </span>
                        {c.ad} {c.soyad}
                      </p>
                      <p className="mt-0.5 text-xs text-[#6B665D] dark:text-[#A69F93]">
                        {c.telefon || 'Telefon yok'} · {formatDate(c.createdAt)}
                      </p>
                    </button>
                    <span className={`text-xs font-semibold ${durumColor}`}>{durum.genelDurum}</span>
                  </div>

                  {c.not && (
                    <p className="mt-2 text-xs text-[#524E46] dark:text-[#CFC9BD]">{c.not}</p>
                  )}

                  <div className="mt-3 flex items-center justify-end gap-2 border-t border-[#EFEAE0] pt-3 dark:border-[#2B2924]">
                    <button
                      type="button"
                      onClick={() => navigate(`/musteriler/${c.id}`)}
                      className="min-h-10 flex-1 rounded-lg border border-[#D5CEC0] text-xs font-semibold dark:border-[#3A3730]"
                    >
                      Detay
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCustomer(c);
                        setModalOpen(true);
                      }}
                      className="min-h-10 rounded-lg border border-[#D5CEC0] px-3 text-xs font-medium dark:border-[#3A3730]"
                    >
                      Düzenle
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingCustomer(c)}
                      className="min-h-10 rounded-lg border border-[#B91C1C]/30 px-3 text-xs font-medium text-[#B91C1C] dark:text-[#F87171]"
                    >
                      Sil
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <CustomerModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        editingCustomer={editingCustomer}
        onSaved={(created) => navigate(`/musteriler/${created.id}`)}
      />

      <ConfirmDialog
        isOpen={Boolean(deletingCustomer)}
        onClose={() => setDeletingCustomer(null)}
        onConfirm={handleConfirmDelete}
        loading={deleting}
        title="Müşteriyi Sil"
        description={
          deletingCustomer
            ? `"${deletingCustomer.ad} ${deletingCustomer.soyad}" müşterisi ve müşteriye ait ${relatedCountsForDelete.emanetCount} emanet, ${relatedCountsForDelete.debtCount} borç hareketi 30 gün süreyle geri dönüşüm kutusuna taşınacaktır. Devam etmek istiyor musunuz?`
            : ''
        }
        confirmLabel="Geri Dönüşüm Kutusuna Taşı"
      />
    </div>
  );
};
