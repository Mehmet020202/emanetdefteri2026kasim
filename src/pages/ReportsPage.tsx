import React, { useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  calculateGenelBorcToplami,
  calculateGenelEmanetToplami,
  calculateMusteriBorcToplami,
  calculateMusteriEmanetToplami,
  formatMiktarWithBirim,
  getMusteriNetBakiyeDurumu,
} from '../lib/calculations';
import { getTypeMap } from '../lib/export';
import { openCustomerReportPrint, openGeneralReportPrint } from '../lib/printReport';

export const ReportsPage: React.FC = () => {
  const { customers, emanets, debts, emanetTypes, archivedTypes } = useData();
  const toast = useToast();

  const [reportType, setReportType] = useState<'general' | 'customer'>('general');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');

  const typeMap = useMemo(
    () => getTypeMap(emanetTypes, archivedTypes),
    [emanetTypes, archivedTypes],
  );

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId],
  );

  const genelEmanet = useMemo(() => calculateGenelEmanetToplami(emanets), [emanets]);
  const genelBorc = useMemo(() => calculateGenelBorcToplami(debts), [debts]);

  const customerEmanet = useMemo(
    () => (selectedCustomer ? calculateMusteriEmanetToplami(emanets, selectedCustomer.id) : {}),
    [selectedCustomer, emanets],
  );
  const customerBorc = useMemo(
    () => (selectedCustomer ? calculateMusteriBorcToplami(debts, selectedCustomer.id) : {}),
    [selectedCustomer, debts],
  );

  const handlePrint = () => {
    if (reportType === 'general') {
      const res = openGeneralReportPrint({
        customers,
        emanets,
        debts,
        emanetTypes,
        archivedTypes,
      });
      if (!res.ok && res.error) toast.error('Rapor açılamadı', res.error);
      return;
    }

    if (!selectedCustomer) {
      toast.warning('Müşteri seçimi zorunlu', 'Lütfen rapor oluşturmak için bir müşteri seçin.');
      return;
    }

    const res = openCustomerReportPrint({
      customer: selectedCustomer,
      emanets,
      debts,
      emanetTypes,
      archivedTypes,
    });
    if (!res.ok && res.error) toast.error('Rapor açılamadı', res.error);
  };

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                Rapor Türü
              </label>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3EFE6] p-1 dark:bg-[#121210]">
                <button
                  type="button"
                  onClick={() => setReportType('general')}
                  className={`min-h-10 rounded-md text-xs font-semibold transition-colors ${
                    reportType === 'general'
                      ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#23221E] dark:text-[#F4F0E8]'
                      : 'text-[#6B665D] dark:text-[#A69F93]'
                  }`}
                >
                  Genel Toplam
                </button>
                <button
                  type="button"
                  onClick={() => setReportType('customer')}
                  className={`min-h-10 rounded-md text-xs font-semibold transition-colors ${
                    reportType === 'customer'
                      ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#23221E] dark:text-[#F4F0E8]'
                      : 'text-[#6B665D] dark:text-[#A69F93]'
                  }`}
                >
                  Müşteri Bazlı
                </button>
              </div>
            </div>

            {reportType === 'customer' && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                  Müşteri Seçimi *
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  className="h-12 w-full rounded-lg border border-[#D5CEC0] bg-white px-3.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8]"
                >
                  <option value="">Müşteri seçiniz...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.sira} — {c.ad} {c.soyad}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handlePrint}
            disabled={reportType === 'customer' && !selectedCustomer}
            className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1A1917] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] disabled:opacity-45 dark:bg-[#C9A45C] dark:text-[#1A1917]"
          >
            <Printer className="h-4 w-4" />
            <span>PDF Olarak Kaydet / Yazdır</span>
          </button>
        </div>
      </div>

      {/* Preview Area */}
      <section className="rounded-xl border border-[#E5DFD3] bg-white p-5 sm:p-6 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <div className="border-b border-[#EFEAE0] pb-4 dark:border-[#2B2924]">
          <p className="text-xs font-semibold text-[#8B6924] dark:text-[#D1AF68]">Rapor Önizlemesi</p>
          <h2 className="font-display mt-1 text-lg font-bold">
            {reportType === 'general'
              ? 'Genel İşletme Raporu'
              : selectedCustomer
                ? `#${selectedCustomer.sira} — ${selectedCustomer.ad} ${selectedCustomer.soyad}`
                : 'Müşteri Bazlı Rapor'}
          </h2>
        </div>

        {reportType === 'general' ? (
          <div className="mt-5 space-y-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 dark:border-[#2B2924] dark:bg-[#121210]">
                <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">Toplam Müşteri</p>
                <p className="font-mono-num mt-1 text-xl font-bold">{customers.length}</p>
              </div>
              <div className="rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 dark:border-[#2B2924] dark:bg-[#121210]">
                <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">Tanımlı Tür</p>
                <p className="font-mono-num mt-1 text-xl font-bold">{emanetTypes.length}</p>
              </div>
              <div className="rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 dark:border-[#2B2924] dark:bg-[#121210]">
                <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">Emanet İşlemi</p>
                <p className="font-mono-num mt-1 text-xl font-bold">{emanets.length}</p>
              </div>
              <div className="rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 dark:border-[#2B2924] dark:bg-[#121210]">
                <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">Borç İşlemi</p>
                <p className="font-mono-num mt-1 text-xl font-bold">{debts.length}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <h3 className="text-sm font-semibold text-[#15803D] dark:text-[#4ADE80]">
                  Toplam Emanetler
                </h3>
                <div className="mt-2 divide-y divide-[#EFEAE0] rounded-lg border border-[#EFEAE0] px-4 dark:divide-[#2B2924] dark:border-[#2B2924]">
                  {Object.entries(genelEmanet).filter(([, v]) => v > 0).length === 0 ? (
                    <p className="py-3 text-xs text-[#6B665D]">Aktif emanet yok.</p>
                  ) : (
                    Object.entries(genelEmanet)
                      .filter(([, v]) => v > 0)
                      .map(([turId, val]) => {
                        const tur = typeMap.get(turId);
                        return (
                          <div key={turId} className="flex justify-between py-2.5 text-sm">
                            <span>{tur ? tur.isim : 'Silinmiş Tür'}</span>
                            <span className="font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">
                              {formatMiktarWithBirim(val, tur?.takipSekli || 'gram')}
                            </span>
                          </div>
                        );
                      })
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-[#B91C1C] dark:text-[#F87171]">
                  Toplam Borçlar
                </h3>
                <div className="mt-2 divide-y divide-[#EFEAE0] rounded-lg border border-[#EFEAE0] px-4 dark:divide-[#2B2924] dark:border-[#2B2924]">
                  {Object.entries(genelBorc).filter(([, v]) => v > 0).length === 0 ? (
                    <p className="py-3 text-xs text-[#6B665D]">Aktif borç yok.</p>
                  ) : (
                    Object.entries(genelBorc)
                      .filter(([, v]) => v > 0)
                      .map(([turId, val]) => {
                        const tur = typeMap.get(turId);
                        return (
                          <div key={turId} className="flex justify-between py-2.5 text-sm">
                            <span>{tur ? tur.isim : 'Silinmiş Tür'}</span>
                            <span className="font-mono-num font-semibold text-[#B91C1C] dark:text-[#F87171]">
                              {formatMiktarWithBirim(val, tur?.takipSekli || 'gram')}
                            </span>
                          </div>
                        );
                      })
                  )}
                </div>
              </div>
            </div>

            {customers.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#EFEAE0] text-[#6B665D] dark:border-[#2B2924]">
                      <th className="py-2 pr-3">Sıra</th>
                      <th className="py-2 pr-3">Ad Soyad</th>
                      <th className="py-2 pr-3">Telefon</th>
                      <th className="py-2 pr-3">Durum</th>
                      <th className="py-2">Not</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0] dark:divide-[#2B2924]">
                    {customers.map((c) => {
                      const durum = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
                      return (
                        <tr key={c.id}>
                          <td className="font-mono-num py-2 pr-3">#{c.sira}</td>
                          <td className="py-2 pr-3 font-medium">
                            {c.ad} {c.soyad}
                          </td>
                          <td className="font-mono-num py-2 pr-3">{c.telefon || '-'}</td>
                          <td className="py-2 pr-3">{durum.genelDurum}</td>
                          <td className="py-2 text-[#6B665D]">{c.not || '-'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : !selectedCustomer ? (
          <p className="mt-5 text-sm text-[#6B665D] dark:text-[#A69F93]">
            Önizleme ve PDF çıktısı almak için yukarıdan bir müşteri seçin.
          </p>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 text-xs dark:border-[#2B2924] dark:bg-[#121210]">
                <p className="text-[#6B665D]">Telefon</p>
                <p className="mt-1 text-sm font-semibold">{selectedCustomer.telefon || '-'}</p>
              </div>
              <div className="rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 text-xs dark:border-[#2B2924] dark:bg-[#121210]">
                <p className="text-[#6B665D]">E-posta</p>
                <p className="mt-1 text-sm font-semibold">{selectedCustomer.email || '-'}</p>
              </div>
              <div className="rounded-lg border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 text-xs dark:border-[#2B2924] dark:bg-[#121210]">
                <p className="text-[#6B665D]">Not</p>
                <p className="mt-1 text-sm">{selectedCustomer.not || '-'}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <h3 className="text-sm font-semibold text-[#15803D] dark:text-[#4ADE80]">
                  Müşteri Emanet Durumu
                </h3>
                <div className="mt-2 divide-y divide-[#EFEAE0] rounded-lg border border-[#EFEAE0] px-4 dark:divide-[#2B2924] dark:border-[#2B2924]">
                  {Object.entries(customerEmanet).filter(([, v]) => v > 0).length === 0 ? (
                    <p className="py-3 text-xs text-[#6B665D]">Aktif emanet bakiyesi yok.</p>
                  ) : (
                    Object.entries(customerEmanet)
                      .filter(([, v]) => v > 0)
                      .map(([turId, val]) => {
                        const tur = typeMap.get(turId);
                        return (
                          <div key={turId} className="flex justify-between py-2.5 text-sm">
                            <span>{tur ? tur.isim : 'Silinmiş Tür'}</span>
                            <span className="font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">
                              {formatMiktarWithBirim(val, tur?.takipSekli || 'gram')}
                            </span>
                          </div>
                        );
                      })
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-[#B91C1C] dark:text-[#F87171]">
                  Müşteri Borç Durumu
                </h3>
                <div className="mt-2 divide-y divide-[#EFEAE0] rounded-lg border border-[#EFEAE0] px-4 dark:divide-[#2B2924] dark:border-[#2B2924]">
                  {Object.entries(customerBorc).filter(([, v]) => v > 0).length === 0 ? (
                    <p className="py-3 text-xs text-[#6B665D]">Aktif borç bakiyesi yok.</p>
                  ) : (
                    Object.entries(customerBorc)
                      .filter(([, v]) => v > 0)
                      .map(([turId, val]) => {
                        const tur = typeMap.get(turId);
                        return (
                          <div key={turId} className="flex justify-between py-2.5 text-sm">
                            <span>{tur ? tur.isim : 'Silinmiş Tür'}</span>
                            <span className="font-mono-num font-semibold text-[#B91C1C] dark:text-[#F87171]">
                              {formatMiktarWithBirim(val, tur?.takipSekli || 'gram')}
                            </span>
                          </div>
                        );
                      })
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
