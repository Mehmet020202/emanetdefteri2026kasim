import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Plus, Search, ArrowUpRight, Users } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import {
  calculateGenelBorcToplami,
  calculateGenelEmanetToplami,
  calculateMusteriBorcToplami,
  formatMiktarWithBirim,
} from '../lib/calculations';
import { getTypeMap } from '../lib/export';
import { CustomerModal } from '../components/CustomerModal';

export const DashboardPage: React.FC = () => {
  const { customers, emanets, debts, emanetTypes, archivedTypes, isLoading } = useData();
  const navigate = useNavigate();

  const [searchQuery, setSearchQuery] = useState('');
  const [showDebtorNames, setShowDebtorNames] = useState(true);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);

  const typeMap = useMemo(
    () => getTypeMap(emanetTypes, archivedTypes),
    [emanetTypes, archivedTypes],
  );

  const genelEmanet = useMemo(() => calculateGenelEmanetToplami(emanets), [emanets]);
  const genelBorc = useMemo(() => calculateGenelBorcToplami(debts), [debts]);

  const activeEmanetEntries = useMemo(
    () => Object.entries(genelEmanet).filter(([, val]) => val > 0),
    [genelEmanet],
  );

  const activeBorcEntries = useMemo(
    () => Object.entries(genelBorc).filter(([, val]) => val > 0),
    [genelBorc],
  );

  const debtorCustomers = useMemo(() => {
    const list: Array<{
      id: string;
      sira: number;
      fullName: string;
      telefon: string;
      debtsByType: Array<{ turId: string; isim: string; miktar: number; takipSekli: string }>;
    }> = [];

    for (const c of customers) {
      const custDebtMap = calculateMusteriBorcToplami(debts, c.id);
      const debtsByType = Object.entries(custDebtMap)
        .filter(([, val]) => val > 0)
        .map(([turId, miktar]) => {
          const tur = typeMap.get(turId);
          return {
            turId,
            isim: tur ? tur.isim : 'Silinmiş Tür',
            miktar,
            takipSekli: tur?.takipSekli || 'gram',
          };
        });

      if (debtsByType.length > 0) {
        list.push({
          id: c.id,
          sira: c.sira,
          fullName: `${c.ad} ${c.soyad}`.trim(),
          telefon: c.telefon,
          debtsByType,
        });
      }
    }
    return list;
  }, [customers, debts, typeMap]);

  const searchedCustomers = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    if (!q) return [];
    return customers
      .filter((c) => {
        const fullName = `${c.ad} ${c.soyad}`.toLocaleLowerCase('tr-TR');
        const tel = (c.telefon || '').toLocaleLowerCase('tr-TR');
        const email = (c.email || '').toLocaleLowerCase('tr-TR');
        return fullName.includes(q) || tel.includes(q) || email.includes(q);
      })
      .slice(0, 8);
  }, [customers, searchQuery]);

  if (isLoading && customers.length === 0 && emanetTypes.length === 0) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]"
            />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Toolbar: Search + New Customer */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#6B665D] dark:text-[#A69F93]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Müşteri ara (ad, soyad, telefon, e-posta)..."
            className="w-full rounded-lg border border-[#D5CEC0] bg-white py-2.5 pl-10 pr-4 text-sm text-[#1A1917] outline-none transition-colors focus:border-[#B38B3F] dark:border-[#302E29] dark:bg-[#1B1A17] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
          />
          {searchQuery.trim() && (
            <div className="absolute left-0 right-0 top-full z-20 mt-1.5 overflow-hidden rounded-lg border border-[#E5DFD3] bg-white shadow-lg dark:border-[#302E29] dark:bg-[#1B1A17]">
              {searchedCustomers.length === 0 ? (
                <div className="px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                  Eşleşen müşteri bulunamadı.
                </div>
              ) : (
                <ul className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                  {searchedCustomers.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/musteriler/${c.id}`)}
                        className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm transition-colors hover:bg-[#FAF8F4] dark:hover:bg-[#24231E]"
                      >
                        <div>
                          <span className="font-mono-num mr-2 text-xs text-[#8B6924] dark:text-[#D1AF68]">
                            #{c.sira}
                          </span>
                          <span className="font-medium">
                            {c.ad} {c.soyad}
                          </span>
                          {(c.telefon || c.email) && (
                            <span className="ml-2 text-xs text-[#6B665D] dark:text-[#A69F93]">
                              · {c.telefon || c.email}
                            </span>
                          )}
                        </div>
                        <ArrowUpRight className="h-4 w-4 text-[#6B665D]" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setCustomerModalOpen(true)}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1A1917] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917] dark:hover:bg-[#D7B673]"
        >
          <Plus className="h-4 w-4" />
          <span>Yeni Müşteri</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <p className="text-xs font-medium text-[#6B665D] dark:text-[#A69F93]">Toplam Müşteri</p>
          <p className="font-mono-num mt-1.5 text-2xl font-bold text-[#1A1917] dark:text-[#F4F0E8]">
            {customers.length}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <p className="text-xs font-medium text-[#6B665D] dark:text-[#A69F93]">
            Aktif Emanet Türü
          </p>
          <p className="font-mono-num mt-1.5 text-2xl font-bold text-[#15803D] dark:text-[#4ADE80]">
            {activeEmanetEntries.length}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <p className="text-xs font-medium text-[#6B665D] dark:text-[#A69F93]">Aktif Borç Türü</p>
          <p className="font-mono-num mt-1.5 text-2xl font-bold text-[#B91C1C] dark:text-[#F87171]">
            {activeBorcEntries.length}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <p className="text-xs font-medium text-[#6B665D] dark:text-[#A69F93]">Borçlu Müşteri</p>
          <p className="font-mono-num mt-1.5 text-2xl font-bold text-[#1A1917] dark:text-[#F4F0E8]">
            {debtorCustomers.length}
          </p>
        </div>
      </div>

      {/* Empty Onboarding Prompt if no customers and no types */}
      {customers.length === 0 && emanets.length === 0 && debts.length === 0 ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 text-center dark:border-[#2C2A25] dark:bg-[#1B1A17]">
          <Users className="mx-auto h-10 w-10 text-[#946F25] dark:text-[#D1AF68]" />
          <h2 className="font-display mt-3 text-lg font-semibold">Defteriniz Henüz Boş</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#6B665D] dark:text-[#A69F93]">
            Müşteri emanet ve borçlarını takip etmeye başlamak için önce emanet türlerinizi ve ilk
            müşterinizi ekleyin.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/turler')}
              className="min-h-11 rounded-lg border border-[#D5CEC0] bg-white px-4 py-2 text-sm font-semibold text-[#1A1917] hover:bg-[#FAF8F4] dark:border-[#3A3730] dark:bg-[#23221E] dark:text-[#F4F0E8]"
            >
              Emanet Türlerini Tanımla
            </button>
            <button
              type="button"
              onClick={() => setCustomerModalOpen(true)}
              className="min-h-11 rounded-lg bg-[#1A1917] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917]"
            >
              İlk Müşteriyi Ekle
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Two Columns: Type-Based Totals */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Total Emanets */}
            <section className="rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
              <div className="flex items-center justify-between border-b border-[#EFEAE0] px-5 py-4 dark:border-[#2B2924]">
                <h2 className="font-display text-base font-semibold">
                  Tür Bazında Toplam Emanetler
                </h2>
                <span className="text-xs font-medium text-[#15803D] dark:text-[#4ADE80]">
                  Müşteri Alacakları
                </span>
              </div>
              <div className="p-5">
                {activeEmanetEntries.length === 0 ? (
                  <p className="text-sm text-[#6B665D] dark:text-[#A69F93]">
                    Aktif emanet bakiyesi bulunmuyor.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                    {activeEmanetEntries.map(([turId, miktar]) => {
                      const tur = typeMap.get(turId);
                      return (
                        <div
                          key={turId}
                          className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#1A1917] dark:text-[#F4F0E8]">
                              {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                            </p>
                            <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
                              Birim: {tur?.takipSekli || 'gram'}
                            </p>
                          </div>
                          <p className="font-mono-num shrink-0 text-base font-bold text-[#15803D] dark:text-[#4ADE80]">
                            {formatMiktarWithBirim(miktar, tur?.takipSekli || 'gram')}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* Total Debts */}
            <section className="rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
              <div className="flex items-center justify-between border-b border-[#EFEAE0] px-5 py-4 dark:border-[#2B2924]">
                <h2 className="font-display text-base font-semibold">
                  Tür Bazında Toplam Borçlar
                </h2>
                <span className="text-xs font-medium text-[#B91C1C] dark:text-[#F87171]">
                  Müşteri Borçları
                </span>
              </div>
              <div className="p-5">
                {activeBorcEntries.length === 0 ? (
                  <p className="text-sm text-[#6B665D] dark:text-[#A69F93]">
                    Aktif borç bakiyesi bulunmuyor.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                    {activeBorcEntries.map(([turId, miktar]) => {
                      const tur = typeMap.get(turId);
                      return (
                        <div
                          key={turId}
                          className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#1A1917] dark:text-[#F4F0E8]">
                              {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                            </p>
                            <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
                              Birim: {tur?.takipSekli || 'gram'}
                            </p>
                          </div>
                          <p className="font-mono-num shrink-0 text-base font-bold text-[#B91C1C] dark:text-[#F87171]">
                            {formatMiktarWithBirim(miktar, tur?.takipSekli || 'gram')}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Debtor Customers List */}
          <section className="rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFEAE0] px-5 py-4 dark:border-[#2B2924]">
              <div>
                <h2 className="font-display text-base font-semibold">Borçlu Müşteriler</h2>
                <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
                  Açık borç bakiyesi bulunan müşteriler tür bazında listelenir
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDebtorNames((prev) => !prev)}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#D5CEC0] bg-[#FAF8F4] px-3 py-1.5 text-xs font-semibold text-[#1A1917] transition-colors hover:bg-[#F3EFE6] dark:border-[#3A3730] dark:bg-[#23221E] dark:text-[#F4F0E8]"
              >
                {showDebtorNames ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>İsimleri Gizle</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    <span>İsimleri Göster</span>
                  </>
                )}
              </button>
            </div>

            <div className="p-5">
              {debtorCustomers.length === 0 ? (
                <p className="text-sm text-[#6B665D] dark:text-[#A69F93]">
                  Borç bakiyesi olan müşteri bulunmamaktadır.
                </p>
              ) : (
                <div className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                  {debtorCustomers.map((d) => (
                    <div
                      key={d.id}
                      onClick={() => navigate(`/musteriler/${d.id}`)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') navigate(`/musteriler/${d.id}`);
                      }}
                      className="flex cursor-pointer flex-col justify-between gap-2 py-3.5 transition-colors first:pt-0 last:pb-0 hover:bg-[#FAF8F4]/70 sm:flex-row sm:items-center dark:hover:bg-[#24231E]/60"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#1A1917] dark:text-[#F4F0E8]">
                          <span className="font-mono-num mr-2 text-xs text-[#8B6924] dark:text-[#D1AF68]">
                            #{d.sira}
                          </span>
                          {showDebtorNames ? d.fullName : `Müşteri #${d.sira} (Gizli)`}
                        </p>
                        {showDebtorNames && d.telefon && (
                          <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">{d.telefon}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 sm:justify-end">
                        {d.debtsByType.map((item) => (
                          <span
                            key={item.turId}
                            className="font-mono-num text-sm font-semibold text-[#B91C1C] dark:text-[#F87171]"
                          >
                            {item.isim}: {formatMiktarWithBirim(item.miktar, item.takipSekli)}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      <CustomerModal
        isOpen={customerModalOpen}
        onClose={() => setCustomerModalOpen(false)}
        onSaved={(created) => navigate(`/musteriler/${created.id}`)}
      />
    </div>
  );
};
