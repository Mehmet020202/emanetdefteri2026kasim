import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  calculateGenelNetBakiye,
  calculateNetBakiye,
  formatDate,
  formatMiktarWithBirim,
  formatNetBakiye,
  formatNumber,
  getMusteriNetBakiyeDurumu,
  getShortBirim,
  normalizeTakipSekli,
  parseSafeDate,
} from '../lib/calculations';
import {
  exportInteractiveCustomersCsv,
  exportInteractiveCustomersExcel,
  exportInteractiveHistoryExcel,
  exportInteractiveNetBalanceExcel,
  formatTimeOnly,
  getTypeMap,
} from '../lib/export';
import { openCustomerReportPrint } from '../lib/printReport';

type TabKey = 'customers' | 'history' | 'net' | 'summary';

export const InteractiveReportsPage: React.FC = () => {
  const { customers, emanets, debts, emanetTypes, archivedTypes } = useData();
  const toast = useToast();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<TabKey>('customers');
  const [showAllHistory, setShowAllHistory] = useState(false);

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const typeMap = useMemo(
    () => getTypeMap(emanetTypes, archivedTypes),
    [emanetTypes, archivedTypes],
  );

  const combinedHistory = useMemo(() => {
    return [
      ...emanets.map((e) => ({ ...e, _cat: 'emanet' as const })),
      ...debts.map((d) => ({ ...d, _cat: 'borc' as const })),
    ].sort((a, b) => (parseSafeDate(b.tarih)?.getTime() ?? 0) - (parseSafeDate(a.tarih)?.getTime() ?? 0));
  }, [emanets, debts]);

  const netBalanceRows = useMemo(() => {
    const rows: Array<{
      customerId: string;
      customerName: string;
      turId: string;
      turName: string;
      takipSekli: string;
      netBakiye: number;
    }> = [];
    for (const c of customers) {
      const netMap = calculateNetBakiye(emanets, debts, c.id);
      for (const [turId, val] of Object.entries(netMap)) {
        if (Math.abs(val) < 1e-6) continue;
        const tur = typeMap.get(turId);
        rows.push({
          customerId: c.id,
          customerName: `${c.ad} ${c.soyad}`.trim(),
          turId,
          turName: tur ? tur.isim : 'Silinmiş Tür',
          takipSekli: tur?.takipSekli || 'gram',
          netBakiye: val,
        });
      }
    }
    return rows;
  }, [customers, emanets, debts, typeMap]);

  const summaryStats = useMemo(() => {
    let alacakliCount = 0;
    let borcluCount = 0;
    let karmaCount = 0;
    let dengedeCount = 0;

    for (const c of customers) {
      const d = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
      if (d.durum === 'alacakli') alacakliCount++;
      else if (d.durum === 'borclu') borcluCount++;
      else if (d.durum === 'karma') karmaCount++;
      else dengedeCount++;
    }

    const genelNet = calculateGenelNetBakiye(emanets, debts, customers);
    const activeTypeIds = new Set(
      Object.entries(genelNet)
        .filter(([, v]) => Math.abs(v) > 0)
        .map(([k]) => k),
    );

    const gramTypes = emanetTypes.filter((t) => normalizeTakipSekli(t.takipSekli) === 'gram').length;
    const adetTypes = emanetTypes.filter((t) => normalizeTakipSekli(t.takipSekli) === 'adet').length;
    const tlTypes = emanetTypes.filter((t) => normalizeTakipSekli(t.takipSekli) === 'TL').length;

    return {
      alacakliCount,
      borcluCount,
      karmaCount,
      dengedeCount,
      genelNet,
      activeTypeCount: activeTypeIds.size,
      gramTypes,
      adetTypes,
      tlTypes,
    };
  }, [customers, emanets, debts, emanetTypes]);

  const visibleHistory = showAllHistory ? combinedHistory : combinedHistory.slice(0, 50);

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#E5DFD3] bg-[#F3EFE6] p-1 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        {(
          [
            ['customers', 'Müşteriler'],
            ['history', 'İşlem Geçmişi'],
            ['net', 'Net Bakiye'],
            ['summary', 'Özet Rapor'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors sm:flex-none sm:px-4 ${
              activeTab === key
                ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#2A2823] dark:text-[#F4F0E8]'
                : 'text-[#6B665D] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:text-[#F4F0E8]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Customers */}
      {activeTab === 'customers' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
              Toplam {customers.length} müşteri · Tür bazında alacak/borç kırılımı
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  exportInteractiveCustomersCsv({ customers, emanets, debts });
                  toast.success('Müşteri raporu CSV olarak indirildi');
                }}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A1917] hover:bg-[#FAF8F4] dark:border-[#3A3730] dark:bg-[#1B1A17] dark:text-[#F4F0E8]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV İndir</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  exportInteractiveCustomersExcel({ customers, emanets, debts });
                  toast.success('Müşteri raporu Excel (XLSX) olarak indirildi');
                }}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1A1917] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Excel İndir</span>
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#EFEAE0] bg-[#FAF8F4] text-xs font-semibold text-[#6B665D] dark:border-[#2B2924] dark:bg-[#151411] dark:text-[#A69F93]">
                    <th className="px-4 py-3">Sıra</th>
                    <th className="px-4 py-3">Ad Soyad</th>
                    <th className="px-4 py-3">Telefon</th>
                    <th className="px-4 py-3">Net Durum</th>
                    <th className="px-4 py-3">Tür Kırılımı</th>
                    <th className="px-4 py-3">Not</th>
                    <th className="px-4 py-3 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                  {customers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#6B665D]">
                        Kayıtlı müşteri bulunmamaktadır.
                      </td>
                    </tr>
                  ) : (
                    customers.map((c) => {
                      const durum = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
                      const nonZero = Object.entries(durum.netBakiyeler).filter(
                        ([, v]) => Math.abs(v) > 0,
                      );
                      const durumClass =
                        durum.durum === 'alacakli'
                          ? 'text-[#15803D] dark:text-[#4ADE80]'
                          : durum.durum === 'borclu' || durum.durum === 'karma'
                            ? 'text-[#B91C1C] dark:text-[#F87171]'
                            : 'text-[#6B665D] dark:text-[#A69F93]';

                      return (
                        <tr key={c.id} className="hover:bg-[#FAF8F4]/70 dark:hover:bg-[#22211C]">
                          <td className="font-mono-num px-4 py-3 text-xs font-semibold text-[#8B6924] dark:text-[#D1AF68]">
                            #{c.sira}
                          </td>
                          <td className="px-4 py-3 font-semibold">
                            <button
                              type="button"
                              onClick={() => navigate(`/musteriler/${c.id}`)}
                              className="hover:underline"
                            >
                              {c.ad} {c.soyad}
                            </button>
                          </td>
                          <td className="font-mono-num px-4 py-3 text-xs">{c.telefon || '-'}</td>
                          <td className={`px-4 py-3 text-xs font-semibold ${durumClass}`}>
                            {durum.genelDurum}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {nonZero.length === 0 ? (
                              <span className="text-[#6B665D]">Dengede</span>
                            ) : (
                              <div className="flex flex-col gap-0.5">
                                {nonZero.map(([turId, val]) => {
                                  const tur = typeMap.get(turId);
                                  return (
                                    <span
                                      key={turId}
                                      className={`font-mono-num ${
                                        val > 0
                                          ? 'text-[#15803D] dark:text-[#4ADE80]'
                                          : 'text-[#B91C1C] dark:text-[#F87171]'
                                      }`}
                                    >
                                      {tur ? tur.isim : 'Silinmiş Tür'}:{' '}
                                      {formatNetBakiye(val, tur)}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                          <td className="max-w-xs truncate px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                            {c.not || '-'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                const res = openCustomerReportPrint({
                                  customer: c,
                                  emanets,
                                  debts,
                                  emanetTypes,
                                  archivedTypes,
                                });
                                if (!res.ok && res.error) toast.error('Rapor açılamadı', res.error);
                              }}
                              aria-label="Müşteri PDF raporu"
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E5DFD3] px-2.5 text-xs font-medium hover:bg-[#F3EFE6] dark:border-[#302E29] dark:hover:bg-[#2A2823]"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              <span>PDF</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Tab 2: Transaction History */}
      {activeTab === 'history' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
              Gösterilen: {visibleHistory.length} / {combinedHistory.length} işlem
            </p>
            <div className="flex flex-wrap gap-2">
              {combinedHistory.length > 50 && (
                <button
                  type="button"
                  onClick={() => setShowAllHistory((p) => !p)}
                  className="min-h-10 rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-2 text-xs font-semibold dark:border-[#3A3730] dark:bg-[#1B1A17]"
                >
                  {showAllHistory ? 'İlk 50 Kaydı Göster' : `Tümünü Göster (${combinedHistory.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  exportInteractiveHistoryExcel({
                    customers,
                    emanets,
                    debts,
                    emanetTypes,
                    archivedTypes,
                  });
                  toast.success('Tüm işlem geçmişi Excel (XLSX) olarak indirildi');
                }}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1A1917] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Excel İndir</span>
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#EFEAE0] bg-[#FAF8F4] text-xs font-semibold text-[#6B665D] dark:border-[#2B2924] dark:bg-[#151411] dark:text-[#A69F93]">
                    <th className="px-4 py-3">Tarih / Saat</th>
                    <th className="px-4 py-3">Müşteri</th>
                    <th className="px-4 py-3">İşlem</th>
                    <th className="px-4 py-3">Tür</th>
                    <th className="px-4 py-3 text-right">Miktar</th>
                    <th className="px-4 py-3">Açıklama & Not</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                  {visibleHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#6B665D]">
                        İşlem kaydı bulunmamaktadır.
                      </td>
                    </tr>
                  ) : (
                    visibleHistory.map((item) => {
                      const cust = customerMap.get(item.musteriId);
                      const tur = typeMap.get(item.turId);
                      const isPositive =
                        item.islemTipi === 'emanet-birak' || item.islemTipi === 'borc-ode';
                      const isDebt = item.islemTipi === 'borc-ver';
                      const label =
                        item._cat === 'emanet'
                          ? item.islemTipi === 'emanet-birak'
                            ? 'Emanet Bırak'
                            : 'Emanet İade'
                          : item.islemTipi === 'borc-ver'
                            ? 'Borç Ver'
                            : 'Borç Öde';

                      return (
                        <tr
                          key={`${item._cat}_${item.id}`}
                          className="hover:bg-[#FAF8F4]/70 dark:hover:bg-[#22211C]"
                        >
                          <td className="font-mono-num whitespace-nowrap px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                            {formatDate(item.tarih)} · {formatTimeOnly(item.tarih)}
                          </td>
                          <td className="px-4 py-3 font-medium">
                            {cust ? `${cust.ad} ${cust.soyad}` : 'Bilinmeyen Müşteri'}
                          </td>
                          <td
                            className={`whitespace-nowrap px-4 py-3 text-xs font-semibold ${
                              isPositive
                                ? 'text-[#15803D] dark:text-[#4ADE80]'
                                : isDebt
                                  ? 'text-[#B91C1C] dark:text-[#F87171]'
                                  : 'text-[#6B665D] dark:text-[#CFC9BD]'
                            }`}
                          >
                            {label}
                          </td>
                          <td className="px-4 py-3 text-xs">{tur ? tur.isim : 'Silinmiş Tür'}</td>
                          <td className="font-mono-num whitespace-nowrap px-4 py-3 text-right font-semibold">
                            {formatMiktarWithBirim(item.miktar, tur?.takipSekli || 'gram')}
                          </td>
                          <td className="max-w-xs truncate px-4 py-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
                            {item.aciklama || '-'}
                            {cust?.not ? ` · Not: ${cust.not}` : ''}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Tab 3: Net Balance */}
      {activeTab === 'net' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
              Sıfır bakiyeler gösterilmez. Pozitif tutarlar alacak, negatif tutarlar borç ifade eder.
            </p>
            <button
              type="button"
              onClick={() => {
                exportInteractiveNetBalanceExcel({
                  customers,
                  emanets,
                  debts,
                  emanetTypes,
                  archivedTypes,
                });
                toast.success('Net bakiye raporu Excel (XLSX) olarak indirildi');
              }}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1A1917] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Excel İndir</span>
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E5DFD3] bg-white dark:border-[#2C2A25] dark:bg-[#1B1A17]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#EFEAE0] bg-[#FAF8F4] text-xs font-semibold text-[#6B665D] dark:border-[#2B2924] dark:bg-[#151411] dark:text-[#A69F93]">
                    <th className="px-4 py-3">Müşteri</th>
                    <th className="px-4 py-3">Tür</th>
                    <th className="px-4 py-3">Durum</th>
                    <th className="px-4 py-3 text-right">Net Bakiye</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                  {netBalanceRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-xs text-[#6B665D]">
                        Sıfırdan farklı net bakiye kaydı bulunmamaktadır.
                      </td>
                    </tr>
                  ) : (
                    netBalanceRows.map((row) => {
                      const isPos = row.netBakiye > 0;
                      const decimals =
                        row.takipSekli === 'adet' && Number.isInteger(row.netBakiye) ? 0 : 2;
                      return (
                        <tr
                          key={`${row.customerId}_${row.turId}`}
                          className="hover:bg-[#FAF8F4]/70 dark:hover:bg-[#22211C]"
                        >
                          <td className="px-4 py-3 font-medium">
                            <button
                              type="button"
                              onClick={() => navigate(`/musteriler/${row.customerId}`)}
                              className="hover:underline"
                            >
                              {row.customerName}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-xs">{row.turName}</td>
                          <td
                            className={`px-4 py-3 text-xs font-semibold ${
                              isPos
                                ? 'text-[#15803D] dark:text-[#4ADE80]'
                                : 'text-[#B91C1C] dark:text-[#F87171]'
                            }`}
                          >
                            {isPos ? 'Alacaklı' : 'Borçlu'}
                          </td>
                          <td
                            className={`font-mono-num px-4 py-3 text-right font-bold ${
                              isPos
                                ? 'text-[#15803D] dark:text-[#4ADE80]'
                                : 'text-[#B91C1C] dark:text-[#F87171]'
                            }`}
                          >
                            {isPos ? '+' : '-'}
                            {formatNumber(Math.abs(row.netBakiye), decimals)}{' '}
                            {getShortBirim(row.takipSekli)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Tab 4: Summary Report */}
      {activeTab === 'summary' && (
        <section className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
              <h3 className="font-display text-sm font-semibold">Müşteri Özeti</h3>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Toplam Müşteri</dt>
                  <dd className="font-mono-num font-bold">{customers.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#15803D] dark:text-[#4ADE80]">Alacaklı Müşteri</dt>
                  <dd className="font-mono-num font-bold text-[#15803D] dark:text-[#4ADE80]">
                    {summaryStats.alacakliCount}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#B91C1C] dark:text-[#F87171]">Borçlu Müşteri</dt>
                  <dd className="font-mono-num font-bold text-[#B91C1C] dark:text-[#F87171]">
                    {summaryStats.borcluCount}
                  </dd>
                </div>
                {summaryStats.karmaCount > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-[#946F25] dark:text-[#D1AF68]">Alacaklı & Borçlu</dt>
                    <dd className="font-mono-num font-bold">{summaryStats.karmaCount}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
              <h3 className="font-display text-sm font-semibold">İşlem Özeti</h3>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Toplam İşlem</dt>
                  <dd className="font-mono-num font-bold">{emanets.length + debts.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Emanet İşlemi</dt>
                  <dd className="font-mono-num font-bold">{emanets.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Borç İşlemi</dt>
                  <dd className="font-mono-num font-bold">{debts.length}</dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
              <h3 className="font-display text-sm font-semibold">Tür Özeti & Detayları</h3>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Toplam Tür</dt>
                  <dd className="font-mono-num font-bold">{emanetTypes.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Aktif Tür (Net ≠ 0)</dt>
                  <dd className="font-mono-num font-bold">{summaryStats.activeTypeCount}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Gram Takipli</dt>
                  <dd className="font-mono-num font-bold">{summaryStats.gramTypes}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">Adet Takipli</dt>
                  <dd className="font-mono-num font-bold">{summaryStats.adetTypes}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B665D] dark:text-[#A69F93]">TL Takipli</dt>
                  <dd className="font-mono-num font-bold">{summaryStats.tlTypes}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
            <h3 className="font-display text-base font-semibold">
              Genel Net Bakiye (Tür Bazında Alacak / Borç)
            </h3>
            <div className="mt-3 divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
              {Object.entries(summaryStats.genelNet).filter(([, v]) => Math.abs(v) > 0).length ===
              0 ? (
                <p className="py-2 text-sm text-[#6B665D] dark:text-[#A69F93]">
                  Sıfırdan farklı genel net bakiye bulunmamaktadır.
                </p>
              ) : (
                Object.entries(summaryStats.genelNet)
                  .filter(([, v]) => Math.abs(v) > 0)
                  .map(([turId, val]) => {
                    const tur = typeMap.get(turId);
                    const isPos = val > 0;
                    return (
                      <div key={turId} className="flex items-center justify-between py-3">
                        <span className="text-sm font-medium">
                          {tur ? `${tur.sembol} ${tur.isim}` : 'Silinmiş Tür'}
                        </span>
                        <span
                          className={`font-mono-num text-sm font-bold ${
                            isPos
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#B91C1C] dark:text-[#F87171]'
                          }`}
                        >
                          {formatNetBakiye(val, tur)}
                        </span>
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
