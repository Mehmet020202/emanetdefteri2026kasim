import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Edit2,
  Printer,
  Plus,
  RotateCcw,
  Trash2,
  ArrowDownLeft,
  ArrowUpRight,
} from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  calculateMusteriBorcToplami,
  calculateMusteriEmanetToplami,
  calculateNetBakiye,
  formatDateTime,
  formatMiktarWithBirim,
  formatNetBakiye,
  parseSafeDate,
} from '../lib/calculations';
import { getTypeMap } from '../lib/export';
import { openCustomerReportPrint } from '../lib/printReport';
import { CustomerModal } from '../components/CustomerModal';
import { TransactionModal, type TransactionModalMode } from '../components/TransactionModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { CombinedTransaction, DebtRecord, EmanetRecord } from '../types';

export const CustomerDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const {
    customers,
    emanets,
    debts,
    emanetTypes,
    archivedTypes,
    deleteCustomer,
    deleteEmanet,
    deleteDebt,
  } = useData();
  const toast = useToast();

  const customer = useMemo(() => customers.find((c) => c.id === id) || null, [customers, id]);
  const typeMap = useMemo(
    () => getTypeMap(emanetTypes, archivedTypes),
    [emanetTypes, archivedTypes],
  );

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [txModalState, setTxModalState] = useState<{
    open: boolean;
    mode: TransactionModalMode;
    editingEmanet?: EmanetRecord | null;
    editingDebt?: DebtRecord | null;
  }>({ open: false, mode: 'emanet-birak' });

  const [confirmDeleteCustomerOpen, setConfirmDeleteCustomerOpen] = useState(false);
  const [deletingTx, setDeletingTx] = useState<CombinedTransaction | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'emanet' | 'borc'>('all');

  const emanetBalances = useMemo(
    () => (customer ? calculateMusteriEmanetToplami(emanets, customer.id) : {}),
    [customer, emanets],
  );
  const borcBalances = useMemo(
    () => (customer ? calculateMusteriBorcToplami(debts, customer.id) : {}),
    [customer, debts],
  );
  const netBalances = useMemo(
    () => (customer ? calculateNetBakiye(emanets, debts, customer.id) : {}),
    [customer, emanets, debts],
  );

  const positiveEmanetEntries = Object.entries(emanetBalances).filter(([, v]) => v > 0);
  const positiveBorcEntries = Object.entries(borcBalances).filter(([, v]) => v > 0);
  const nonZeroNetEntries = Object.entries(netBalances).filter(([, v]) => Math.abs(v) > 0);

  const combinedHistory = useMemo(() => {
    if (!customer) return [];
    const list: CombinedTransaction[] = [
      ...emanets
        .filter((e) => e.musteriId === customer.id)
        .map((e) => ({ ...e, kategori: 'emanet' as const })),
      ...debts
        .filter((d) => d.musteriId === customer.id)
        .map((d) => ({ ...d, kategori: 'borc' as const })),
    ];

    const filtered =
      historyFilter === 'all' ? list : list.filter((item) => item.kategori === historyFilter);

    return filtered.sort((a, b) => {
      const ta = parseSafeDate(a.tarih)?.getTime() ?? 0;
      const tb = parseSafeDate(b.tarih)?.getTime() ?? 0;
      return tb - ta;
    });
  }, [customer, emanets, debts, historyFilter]);

  if (!customer) {
    return (
      <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 text-center dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <p className="text-sm font-semibold">Müşteri bulunamadı</p>
        <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
          Müşteri silinmiş veya bağlantı geçersiz olabilir.
        </p>
        <Link
          to="/musteriler"
          className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1A1917] px-4 py-2 text-xs font-semibold text-white dark:bg-[#C9A45C] dark:text-[#1A1917]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Müşterilere Dön
        </Link>
      </div>
    );
  }

  const handlePrintPdf = () => {
    const res = openCustomerReportPrint({
      customer,
      emanets,
      debts,
      emanetTypes,
      archivedTypes,
    });
    if (!res.ok && res.error) {
      toast.error('Rapor açılamadı', res.error);
    }
  };

  const handleDeleteCustomer = async () => {
    setBusyDelete(true);
    try {
      await deleteCustomer(customer);
      toast.success('Müşteri ve hareketleri geri dönüşüm kutusuna taşındı');
      navigate('/musteriler');
    } catch (err) {
      toast.error('Silme hatası', err instanceof Error ? err.message : 'Müşteri silinemedi.');
    } finally {
      setBusyDelete(false);
    }
  };

  const handleDeleteTransaction = async () => {
    if (!deletingTx) return;
    setBusyDelete(true);
    try {
      if (deletingTx.kategori === 'emanet') {
        await deleteEmanet(deletingTx);
      } else {
        await deleteDebt(deletingTx);
      }
      toast.success('İşlem geri dönüşüm kutusuna taşındı');
      setDeletingTx(null);
    } catch (err) {
      toast.error('Silme hatası', err instanceof Error ? err.message : 'İşlem silinemedi.');
    } finally {
      setBusyDelete(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Link
            to="/musteriler"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B665D] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:text-[#F4F0E8]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Müşterilere Dön</span>
          </Link>
          <h2 className="font-display mt-2 text-2xl font-bold tracking-tight">
            <span className="font-mono-num mr-2 text-base text-[#8B6924] dark:text-[#D1AF68]">
              #{customer.sira}
            </span>
            {customer.ad} {customer.soyad}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
            <span>{customer.telefon || 'Telefon yok'}</span>
            {customer.email && (
              <>
                <span aria-hidden="true">·</span>
                <span>{customer.email}</span>
              </>
            )}
            {customer.adres && (
              <>
                <span aria-hidden="true">·</span>
                <span>{customer.adres}</span>
              </>
            )}
          </div>
          {customer.not && (
            <p className="mt-2 text-sm text-[#46433D] dark:text-[#CFC9BD]">Not: {customer.not}</p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A1917] hover:bg-[#FAF8F4] dark:border-[#3A3730] dark:bg-[#1B1A17] dark:text-[#F4F0E8]"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>PDF / Yazdır</span>
          </button>
          <button
            type="button"
            onClick={() => setEditModalOpen(true)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A1917] hover:bg-[#FAF8F4] dark:border-[#3A3730] dark:bg-[#1B1A17] dark:text-[#F4F0E8]"
          >
            <Edit2 className="h-3.5 w-3.5" />
            <span>Düzenle</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteCustomerOpen(true)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#B91C1C]/35 bg-white px-3.5 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/10 dark:bg-[#1B1A17] dark:text-[#F87171]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Sil</span>
          </button>
        </div>
      </div>

      {/* Four Primary Operations */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setTxModalState({ open: true, mode: 'emanet-birak' })}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#15803D]/35 bg-[#15803D]/10 px-4 py-3 text-sm font-semibold text-[#15803D] transition-colors hover:bg-[#15803D]/15 dark:border-[#4ADE80]/30 dark:text-[#4ADE80]"
        >
          <Plus className="h-4 w-4" />
          <span>Emanet Ekle</span>
        </button>

        <button
          type="button"
          onClick={() => setTxModalState({ open: true, mode: 'emanet-al' })}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#D5CEC0] bg-white px-4 py-3 text-sm font-semibold text-[#1A1917] transition-colors hover:bg-[#F3EFE6] dark:border-[#3A3730] dark:bg-[#1B1A17] dark:text-[#F4F0E8] dark:hover:bg-[#24231E]"
        >
          <RotateCcw className="h-4 w-4" />
          <span>İade Et</span>
        </button>

        <button
          type="button"
          onClick={() => setTxModalState({ open: true, mode: 'borc-ver' })}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#B91C1C]/35 bg-[#B91C1C]/10 px-4 py-3 text-sm font-semibold text-[#B91C1C] transition-colors hover:bg-[#B91C1C]/15 dark:border-[#F87171]/30 dark:text-[#F87171]"
        >
          <ArrowUpRight className="h-4 w-4" />
          <span>Borç Ekle</span>
        </button>

        <button
          type="button"
          onClick={() => setTxModalState({ open: true, mode: 'borc-ode' })}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#B38B3F]/45 bg-[#FAF8F4] px-4 py-3 text-sm font-semibold text-[#8B6924] transition-colors hover:bg-[#F3EFE6] dark:bg-[#23221E] dark:text-[#D1AF68] dark:hover:bg-[#2D2B24]"
        >
          <ArrowDownLeft className="h-4 w-4" />
          <span>Ödeme Yap</span>
        </button>
      </div>

      {/* Balance Summary Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <h3 className="font-display text-sm font-semibold text-[#15803D] dark:text-[#4ADE80]">
            Güncel Emanet Bakiyesi
          </h3>
          {positiveEmanetEntries.length === 0 ? (
            <p className="mt-3 text-sm text-[#6B665D] dark:text-[#A69F93]">
              Aktif emanet bakiyesi bulunmuyor.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
              {positiveEmanetEntries.map(([turId, miktar]) => {
                const tur = typeMap.get(turId);
                return (
                  <div key={turId} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                    <span className="text-sm font-medium">
                      {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                    </span>
                    <span className="font-mono-num text-sm font-bold text-[#15803D] dark:text-[#4ADE80]">
                      {formatMiktarWithBirim(miktar, tur?.takipSekli || 'gram')}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <h3 className="font-display text-sm font-semibold text-[#B91C1C] dark:text-[#F87171]">
            Güncel Borç Bakiyesi
          </h3>
          {positiveBorcEntries.length === 0 ? (
            <p className="mt-3 text-sm text-[#6B665D] dark:text-[#A69F93]">
              Aktif borç bakiyesi bulunmuyor.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
              {positiveBorcEntries.map(([turId, miktar]) => {
                const tur = typeMap.get(turId);
                return (
                  <div key={turId} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                    <span className="text-sm font-medium">
                      {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                    </span>
                    <span className="font-mono-num text-sm font-bold text-[#B91C1C] dark:text-[#F87171]">
                      {formatMiktarWithBirim(miktar, tur?.takipSekli || 'gram')}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Net Balance Per Type */}
      {nonZeroNetEntries.length > 0 && (
        <section className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <h3 className="font-display text-sm font-semibold">Tür Bazında Net Bakiye (Emanet - Borç)</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {nonZeroNetEntries.map(([turId, val]) => {
              const tur = typeMap.get(turId);
              const isPos = val > 0;
              return (
                <div
                  key={turId}
                  className="flex items-center justify-between rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] px-3.5 py-2.5 dark:border-[#2B2924] dark:bg-[#121210]"
                >
                  <span className="text-xs font-semibold">
                    {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                  </span>
                  <span
                    className={`font-mono-num text-xs font-bold ${
                      isPos
                        ? 'text-[#15803D] dark:text-[#4ADE80]'
                        : 'text-[#B91C1C] dark:text-[#F87171]'
                    }`}
                  >
                    {formatNetBakiye(val, tur)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Combined Transaction History */}
      <section className="rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFEAE0] px-5 py-4 dark:border-[#2B2924]">
          <h3 className="font-display text-base font-semibold">
            İşlem Geçmişi ({combinedHistory.length})
          </h3>
          <div className="flex items-center gap-1 rounded-lg bg-[#F3EFE6] p-1 dark:bg-[#121210]">
            {(
              [
                ['all', 'Tümü'],
                ['emanet', 'Emanetler'],
                ['borc', 'Borçlar'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setHistoryFilter(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  historyFilter === key
                    ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#23221E] dark:text-[#F4F0E8]'
                    : 'text-[#6B665D] dark:text-[#A69F93]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {combinedHistory.length === 0 ? (
          <div className="p-6 text-sm text-[#6B665D] dark:text-[#A69F93]">
            Bu müşteri için henüz işlem kaydı bulunmamaktadır.
          </div>
        ) : (
          <div className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
            {combinedHistory.map((item) => {
              const tur = typeMap.get(item.turId);
              const isEmanet = item.kategori === 'emanet';
              const label = isEmanet
                ? item.islemTipi === 'emanet-birak'
                  ? 'Emanet Bırak'
                  : 'Emanet İade'
                : item.islemTipi === 'borc-ver'
                  ? 'Borç Ver'
                  : 'Borç Öde';

              const colorClass =
                item.islemTipi === 'emanet-birak' || item.islemTipi === 'borc-ode'
                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                  : item.islemTipi === 'borc-ver'
                    ? 'text-[#B91C1C] dark:text-[#F87171]'
                    : 'text-[#6B665D] dark:text-[#A69F93]';

              return (
                <div
                  key={`${item.kategori}_${item.id}`}
                  className="flex flex-col justify-between gap-3 px-5 py-3.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-semibold ${colorClass}`}>{label}</span>
                      <span aria-hidden="true" className="text-[#A69F93]">
                        ·
                      </span>
                      <span className="font-medium text-[#1A1917] dark:text-[#F4F0E8]">
                        {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                      </span>
                      <span aria-hidden="true" className="text-[#A69F93]">
                        ·
                      </span>
                      <span className="font-mono-num text-[#6B665D] dark:text-[#A69F93]">
                        {formatDateTime(item.tarih)}
                      </span>
                    </div>
                    {item.aciklama && (
                      <p className="mt-1 text-xs text-[#524E46] dark:text-[#CFC9BD]">
                        {item.aciklama}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 sm:justify-end">
                    <span className={`font-mono-num text-sm font-bold ${colorClass}`}>
                      {formatMiktarWithBirim(item.miktar, tur?.takipSekli || 'gram')}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setTxModalState({
                            open: true,
                            mode: isEmanet ? 'emanet-genel' : 'borc-genel',
                            editingEmanet: isEmanet ? item : null,
                            editingDebt: !isEmanet ? item : null,
                          })
                        }
                        aria-label="İşlemi düzenle"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#524E46] hover:bg-[#F3EFE6] dark:text-[#CFC9BD] dark:hover:bg-[#2A2823]"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingTx(item)}
                        aria-label="İşlemi sil"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#B91C1C] hover:bg-[#B91C1C]/10 dark:text-[#F87171]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <CustomerModal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        editingCustomer={customer}
      />

      <TransactionModal
        isOpen={txModalState.open}
        onClose={() => setTxModalState({ open: false, mode: 'emanet-birak' })}
        mode={txModalState.mode}
        fixedCustomerId={customer.id}
        editingEmanet={txModalState.editingEmanet}
        editingDebt={txModalState.editingDebt}
      />

      <ConfirmDialog
        isOpen={confirmDeleteCustomerOpen}
        onClose={() => setConfirmDeleteCustomerOpen(false)}
        onConfirm={handleDeleteCustomer}
        loading={busyDelete}
        title="Müşteriyi Sil"
        description={`"${customer.ad} ${customer.soyad}" müşterisi ve ilişkili tüm emanet/borç hareketleri geri dönüşüm kutusuna taşınacaktır. Devam etmek istiyor musunuz?`}
        confirmLabel="Geri Dönüşüm Kutusuna Taşı"
      />

      <ConfirmDialog
        isOpen={Boolean(deletingTx)}
        onClose={() => setDeletingTx(null)}
        onConfirm={handleDeleteTransaction}
        loading={busyDelete}
        title="İşlemi Sil"
        description="Seçili işlem 30 gün süreyle geri dönüşüm kutusuna taşınacaktır. Onaylıyor musunuz?"
        confirmLabel="Sil"
      />
    </div>
  );
};
