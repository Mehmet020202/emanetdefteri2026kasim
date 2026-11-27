import * as XLSX from 'xlsx';
import {
  calculateGenelBorcToplami,
  calculateGenelEmanetToplami,
  calculateNetBakiye,
  formatDate,
  formatDateTime,
  formatNumber,
  getMusteriNetBakiyeDurumu,
  getShortBirim,
  normalizeTakipSekli,
  parseSafeDate,
} from './calculations';
import type {
  AppSettings,
  Customer,
  DebtRecord,
  EmanetRecord,
  EmanetType,
} from '../types';

function getTodayFileDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  // UTF-8 BOM for seamless Turkish Excel compatibility
  return '\uFEFF' + lines.join('\r\n');
}

export function formatTimeOnly(value: unknown): string {
  const parsed = parseSafeDate(value);
  if (!parsed) return '-';
  return new Intl.DateTimeFormat('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

export function getTypeMap(
  activeTypes: EmanetType[],
  archivedTypes: EmanetType[] = [],
): Map<string, EmanetType> {
  const map = new Map<string, EmanetType>();
  for (const t of archivedTypes) {
    map.set(t.id, t);
  }
  for (const t of activeTypes) {
    map.set(t.id, t);
  }
  return map;
}

export function exportBackupJson(params: {
  uid: string;
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  settings: AppSettings;
}): void {
  const { uid, customers, emanets, debts, emanetTypes, settings } = params;
  const payload = {
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    uid,
    customers,
    emanets,
    debts,
    emanetTypes,
    settings,
    statistics: {
      totalCustomers: customers.length,
      totalEmanetRecords: emanets.length,
      totalDebtRecords: debts.length,
      totalTypes: emanetTypes.length,
      genelEmanetToplami: calculateGenelEmanetToplami(emanets),
      genelBorcToplami: calculateGenelBorcToplami(debts),
    },
  };

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  triggerBlobDownload(blob, `emanet-defteri-yedek-${getTodayFileDate()}.json`);
}

export function exportBackupExcel(params: {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  archivedTypes?: EmanetType[];
}): void {
  const { customers, emanets, debts, emanetTypes, archivedTypes = [] } = params;
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const typeMap = getTypeMap(emanetTypes, archivedTypes);

  const wb = XLSX.utils.book_new();

  const customerRows = customers.map((c) => ({
    'Sıra': c.sira,
    'Ad': c.ad,
    'Soyad': c.soyad,
    'Telefon': c.telefon || '',
    'E-posta': c.email || '',
    'Adres': c.adres || '',
    'Not': c.not || '',
    'Kayıt Tarihi': formatDateTime(c.createdAt),
    'ID': c.id,
  }));

  const emanetRows = emanets.map((e) => {
    const cust = customerMap.get(e.musteriId);
    const tur = typeMap.get(e.turId);
    return {
      'Tarih': formatDate(e.tarih),
      'Saat': formatTimeOnly(e.tarih),
      'Müşteri': cust ? `${cust.ad} ${cust.soyad}`.trim() : 'Bilinmeyen Müşteri',
      'İşlem Tipi': e.islemTipi === 'emanet-birak' ? 'Emanet Bırak' : 'Emanet İade',
      'Tür': tur ? tur.isim : 'Silinmiş Tür',
      'Miktar': e.miktar,
      'Birim': tur ? getShortBirim(tur.takipSekli) : '',
      'Açıklama': e.aciklama || '',
      'Müşteri ID': e.musteriId,
      'Tür ID': e.turId,
    };
  });

  const debtRows = debts.map((d) => {
    const cust = customerMap.get(d.musteriId);
    const tur = typeMap.get(d.turId);
    return {
      'Tarih': formatDate(d.tarih),
      'Saat': formatTimeOnly(d.tarih),
      'Müşteri': cust ? `${cust.ad} ${cust.soyad}`.trim() : 'Bilinmeyen Müşteri',
      'İşlem Tipi': d.islemTipi === 'borc-ver' ? 'Borç Ver' : 'Borç Öde',
      'Tür': tur ? tur.isim : 'Silinmiş Tür',
      'Miktar': d.miktar,
      'Birim': tur ? getShortBirim(tur.takipSekli) : '',
      'Açıklama': d.aciklama || '',
      'Müşteri ID': d.musteriId,
      'Tür ID': d.turId,
    };
  });

  const typeRows = emanetTypes.map((t) => ({
    'Tür Adı': t.isim,
    'Takip Şekli': normalizeTakipSekli(t.takipSekli),
    'Sembol': t.sembol,
    'Renk': t.renk,
    'Açıklama': t.aciklama || '',
    'ID': t.id,
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(customerRows), 'Müşteriler');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(emanetRows), 'Emanetler');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(debtRows), 'Borçlar');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(typeRows), 'Türler');

  XLSX.writeFile(wb, `emanet-defteri-yedek-${getTodayFileDate()}.xlsx`);
}

export function exportTransactionsCsv(params: {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  archivedTypes?: EmanetType[];
}): void {
  const { customers, emanets, debts, emanetTypes, archivedTypes = [] } = params;
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const typeMap = getTypeMap(emanetTypes, archivedTypes);

  const combined = [
    ...emanets.map((e) => ({ ...e, _cat: 'emanet' as const })),
    ...debts.map((d) => ({ ...d, _cat: 'borc' as const })),
  ].sort((a, b) => {
    const da = parseSafeDate(a.tarih)?.getTime() ?? 0;
    const db = parseSafeDate(b.tarih)?.getTime() ?? 0;
    return db - da;
  });

  const headers = [
    'Tarih',
    'Saat',
    'Müşteri',
    'Tür',
    'İşlem Tipi',
    'Miktar',
    'Birim',
    'Açıklama',
    'Not',
  ];

  const rows = combined.map((item) => {
    const cust = customerMap.get(item.musteriId);
    const tur = typeMap.get(item.turId);
    const islemLabel =
      item._cat === 'emanet'
        ? item.islemTipi === 'emanet-birak'
          ? 'Emanet Bırak'
          : 'Emanet İade'
        : item.islemTipi === 'borc-ver'
          ? 'Borç Ver'
          : 'Borç Öde';

    return [
      formatDate(item.tarih),
      formatTimeOnly(item.tarih),
      cust ? `${cust.ad} ${cust.soyad}`.trim() : 'Bilinmeyen Müşteri',
      tur ? tur.isim : 'Silinmiş Tür',
      islemLabel,
      formatNumber(item.miktar, tur?.takipSekli === 'adet' && Number.isInteger(item.miktar) ? 0 : 2),
      tur ? getShortBirim(tur.takipSekli) : '',
      item.aciklama || '',
      cust?.not || '',
    ];
  });

  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerBlobDownload(blob, `emanet-defteri-islemler-${getTodayFileDate()}.csv`);
}

export function exportInteractiveCustomersCsv(params: {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
}): void {
  const { customers, emanets, debts } = params;
  const headers = ['Sıra', 'Ad Soyad', 'Telefon', 'Net Durum', 'Aktif Tür Sayısı', 'Not'];

  const rows = customers.map((c) => {
    const durum = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
    const activeCount = Object.values(durum.netBakiyeler).filter((v) => Math.abs(v) > 0).length;
    return [
      c.sira,
      `${c.ad} ${c.soyad}`.trim(),
      c.telefon || '-',
      durum.genelDurum,
      activeCount,
      c.not || '',
    ];
  });

  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerBlobDownload(blob, `musteri-raporu-${getTodayFileDate()}.csv`);
}

export function exportInteractiveCustomersExcel(params: {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
}): void {
  const { customers, emanets, debts } = params;
  const rows = customers.map((c) => {
    const durum = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
    const activeCount = Object.values(durum.netBakiyeler).filter((v) => Math.abs(v) > 0).length;
    return {
      'Sıra': c.sira,
      'Ad Soyad': `${c.ad} ${c.soyad}`.trim(),
      'Telefon': c.telefon || '-',
      'Net Durum': durum.genelDurum,
      'Aktif Tür Sayısı': activeCount,
      'Not': c.not || '',
    };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Müşteriler');
  XLSX.writeFile(wb, `musteri-raporu-${getTodayFileDate()}.xlsx`);
}

export function exportInteractiveHistoryExcel(params: {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  archivedTypes?: EmanetType[];
}): void {
  const { customers, emanets, debts, emanetTypes, archivedTypes = [] } = params;
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const typeMap = getTypeMap(emanetTypes, archivedTypes);

  const combined = [
    ...emanets.map((e) => ({ ...e, _cat: 'emanet' as const })),
    ...debts.map((d) => ({ ...d, _cat: 'borc' as const })),
  ].sort((a, b) => {
    const da = parseSafeDate(a.tarih)?.getTime() ?? 0;
    const db = parseSafeDate(b.tarih)?.getTime() ?? 0;
    return db - da;
  });

  const rows = combined.map((item) => {
    const cust = customerMap.get(item.musteriId);
    const tur = typeMap.get(item.turId);
    const islemLabel =
      item._cat === 'emanet'
        ? item.islemTipi === 'emanet-birak'
          ? 'Emanet Bırak'
          : 'Emanet İade'
        : item.islemTipi === 'borc-ver'
          ? 'Borç Ver'
          : 'Borç Öde';

    return {
      'Tarih': formatDate(item.tarih),
      'Saat': formatTimeOnly(item.tarih),
      'Müşteri': cust ? `${cust.ad} ${cust.soyad}`.trim() : 'Bilinmeyen Müşteri',
      'İşlem Türü': islemLabel,
      'Emanet/Borç Türü': tur ? tur.isim : 'Silinmiş Tür',
      'Miktar': `${formatNumber(item.miktar, tur?.takipSekli === 'adet' && Number.isInteger(item.miktar) ? 0 : 2)} ${tur ? getShortBirim(tur.takipSekli) : ''}`.trim(),
      'Açıklama': item.aciklama || '',
      'Not': cust?.not || '',
    };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'İşlem Geçmişi');
  XLSX.writeFile(wb, `islem-gecmisi-${getTodayFileDate()}.xlsx`);
}

export function exportInteractiveNetBalanceExcel(params: {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  archivedTypes?: EmanetType[];
}): void {
  const { customers, emanets, debts, emanetTypes, archivedTypes = [] } = params;
  const typeMap = getTypeMap(emanetTypes, archivedTypes);
  const rows: Array<Record<string, unknown>> = [];

  for (const c of customers) {
    const netMap = calculateNetBakiye(emanets, debts, c.id);
    for (const [turId, val] of Object.entries(netMap)) {
      if (Math.abs(val) < 1e-6) continue;
      const tur = typeMap.get(turId);
      const birim = tur ? getShortBirim(tur.takipSekli) : 'gr';
      const durum = val > 0 ? 'Alacaklı' : 'Borçlu';
      rows.push({
        'Müşteri': `${c.ad} ${c.soyad}`.trim(),
        'Tür': tur ? tur.isim : 'Silinmiş Tür',
        'Net Bakiye': val,
        'Durum': durum,
        'Miktar': `${val > 0 ? '+' : '-'}${formatNumber(Math.abs(val), tur?.takipSekli === 'adet' && Number.isInteger(val) ? 0 : 2)} ${birim}`,
      });
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Net Bakiye');
  XLSX.writeFile(wb, `net-bakiye-${getTodayFileDate()}.xlsx`);
}
