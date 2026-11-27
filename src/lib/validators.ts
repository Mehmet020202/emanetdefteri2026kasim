import {
  calculateMusteriBorcToplami,
  calculateMusteriEmanetToplami,
  normalizeTakipSekli,
  parseSafeDate,
  toPositiveAmount,
} from './calculations';
import type {
  AppSettings,
  BorcIslemTipi,
  Customer,
  DebtRecord,
  EmanetIslemTipi,
  EmanetRecord,
  EmanetType,
} from '../types';

export function normalizeCustomerName(ad: string, soyad: string): string {
  const cleanAd = ad.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
  const cleanSoyad = soyad.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
  return `${cleanAd} ${cleanSoyad}`.trim();
}

export function isDuplicateCustomerName(
  customers: Customer[],
  ad: string,
  soyad: string,
  excludeCustomerId?: string,
): boolean {
  const target = normalizeCustomerName(ad, soyad);
  if (!target) return false;
  return customers.some((c) => {
    if (excludeCustomerId && c.id === excludeCustomerId) return false;
    return normalizeCustomerName(c.ad || '', c.soyad || '') === target;
  });
}

export function getNextCustomerSira(customers: Customer[]): number {
  let maxSira = 0;
  for (const c of customers) {
    const num = typeof c.sira === 'number' && Number.isFinite(c.sira) ? c.sira : 0;
    if (num > maxSira) maxSira = num;
  }
  return maxSira + 1;
}

export function validateReturnAmount(
  emanetler: EmanetRecord[],
  musteriId: string,
  turId: string,
  amount: number,
  excludeRecordId?: string,
): { valid: boolean; available: number; message?: string } {
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, available: 0, message: 'İade miktarı sıfırdan büyük olmalıdır.' };
  }
  const filtered = excludeRecordId
    ? emanetler.filter((e) => e.id !== excludeRecordId)
    : emanetler;
  const balances = calculateMusteriEmanetToplami(filtered, musteriId);
  const available = balances[turId] ?? 0;
  if (amount > available + 0.0001) {
    return {
      valid: false,
      available,
      message: 'İade miktarı mevcut emanet bakiyesinden fazla olamaz.',
    };
  }
  return { valid: true, available };
}

export function validateDebtPaymentAmount(
  borclar: DebtRecord[],
  musteriId: string,
  turId: string,
  amount: number,
  excludeRecordId?: string,
): { valid: boolean; available: number; message?: string } {
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, available: 0, message: 'Ödeme miktarı sıfırdan büyük olmalıdır.' };
  }
  const filtered = excludeRecordId
    ? borclar.filter((b) => b.id !== excludeRecordId)
    : borclar;
  const balances = calculateMusteriBorcToplami(filtered, musteriId);
  const available = balances[turId] ?? 0;
  if (amount > available + 0.01) {
    return {
      valid: false,
      available,
      message: 'Ödeme miktarı mevcut borç tutarını (en fazla 0,01 tolerans) aşamaz.',
    };
  }
  return { valid: true, available };
}

export function toIsoStringSafe(value: unknown, fallback?: string): string {
  const parsed = parseSafeDate(value);
  if (parsed) return parsed.toISOString();
  return fallback || new Date().toISOString();
}

export function sanitizeCustomerRecord(id: string, raw: Record<string, unknown>, fallbackSira: number): Customer {
  const siraRaw = typeof raw.sira === 'number' && Number.isFinite(raw.sira) && raw.sira > 0 ? Math.floor(raw.sira) : fallbackSira;
  const createdAt = toIsoStringSafe(raw.createdAt);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : id,
    ad: typeof raw.ad === 'string' ? raw.ad.trim() : '',
    soyad: typeof raw.soyad === 'string' ? raw.soyad.trim() : '',
    telefon: typeof raw.telefon === 'string' ? raw.telefon.trim() : '',
    email: typeof raw.email === 'string' ? raw.email.trim() : '',
    adres: typeof raw.adres === 'string' ? raw.adres.trim() : '',
    not: typeof raw.not === 'string' ? raw.not.trim() : '',
    sira: siraRaw,
    createdAt,
    updatedAt: toIsoStringSafe(raw.updatedAt, createdAt),
  };
}

export function sanitizeEmanetTypeRecord(id: string, raw: Record<string, unknown>): EmanetType {
  const createdAt = toIsoStringSafe(raw.createdAt);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : id,
    isim: typeof raw.isim === 'string' && raw.isim.trim() ? raw.isim.trim() : 'Adsız Tür',
    takipSekli: normalizeTakipSekli(raw.takipSekli),
    sembol: typeof raw.sembol === 'string' && raw.sembol.trim() ? raw.sembol.trim() : 'Au',
    renk: typeof raw.renk === 'string' && raw.renk.trim() ? raw.renk.trim() : '#B38B3F',
    aciklama: typeof raw.aciklama === 'string' ? raw.aciklama.trim() : '',
    createdAt,
    updatedAt: toIsoStringSafe(raw.updatedAt, createdAt),
  };
}

export function sanitizeEmanetRecord(id: string, raw: Record<string, unknown>): EmanetRecord | null {
  const miktar = toPositiveAmount(raw.miktar);
  if (miktar === null) return null;
  if (typeof raw.musteriId !== 'string' || !raw.musteriId) return null;
  if (typeof raw.turId !== 'string' || !raw.turId) return null;
  const islemTipi: EmanetIslemTipi =
    raw.islemTipi === 'emanet-al' ? 'emanet-al' : 'emanet-birak';
  const createdAt = toIsoStringSafe(raw.createdAt);
  const tarih = toIsoStringSafe(raw.tarih, createdAt);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : id,
    musteriId: raw.musteriId,
    turId: raw.turId,
    islemTipi,
    miktar,
    aciklama: typeof raw.aciklama === 'string' ? raw.aciklama : '',
    tarih,
    createdAt,
    updatedAt: toIsoStringSafe(raw.updatedAt, createdAt),
  };
}

export function sanitizeDebtRecord(id: string, raw: Record<string, unknown>): DebtRecord | null {
  const miktar = toPositiveAmount(raw.miktar);
  if (miktar === null) return null;
  if (typeof raw.musteriId !== 'string' || !raw.musteriId) return null;
  if (typeof raw.turId !== 'string' || !raw.turId) return null;
  const islemTipi: BorcIslemTipi =
    raw.islemTipi === 'borc-ode' ? 'borc-ode' : 'borc-ver';
  const createdAt = toIsoStringSafe(raw.createdAt);
  const tarih = toIsoStringSafe(raw.tarih, createdAt);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : id,
    musteriId: raw.musteriId,
    turId: raw.turId,
    islemTipi,
    miktar,
    aciklama: typeof raw.aciklama === 'string' ? raw.aciklama : '',
    tarih,
    createdAt,
    updatedAt: toIsoStringSafe(raw.updatedAt, createdAt),
  };
}

export interface ParsedBackupPayload {
  version: string;
  exportedAt: string;
  customers: Record<string, Customer>;
  emanets: Record<string, EmanetRecord>;
  debts: Record<string, DebtRecord>;
  emanetTypes: Record<string, EmanetType>;
  settings: AppSettings;
  summary: {
    customerCount: number;
    emanetCount: number;
    debtCount: number;
    typeCount: number;
    skippedInvalidCount: number;
  };
}

export function validateBackupJson(input: unknown): {
  valid: boolean;
  error?: string;
  payload?: ParsedBackupPayload;
} {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Geçersiz yedek dosyası biçimi: JSON nesnesi bekleniyor.' };
  }

  const obj = input as Record<string, unknown>;
  if (typeof obj.version !== 'string' || !obj.version.trim()) {
    return { valid: false, error: 'Yedek dosyasında sürüm numarası (version) eksik.' };
  }

  const supportedMajor = ['1', '2'];
  const major = obj.version.split('.')[0];
  if (!supportedMajor.includes(major)) {
    return { valid: false, error: `Desteklenmeyen yedek sürümü: ${obj.version}` };
  }

  const rawCustomers = obj.customers;
  const rawEmanets = obj.emanets;
  const rawDebts = obj.debts;
  const rawTypes = obj.emanetTypes;

  if (
    !Array.isArray(rawCustomers) &&
    (typeof rawCustomers !== 'object' || rawCustomers === null)
  ) {
    return { valid: false, error: 'Yedek dosyasında müşteriler (customers) alanı geçersiz.' };
  }
  if (!Array.isArray(rawTypes) && (typeof rawTypes !== 'object' || rawTypes === null)) {
    return { valid: false, error: 'Yedek dosyasında emanet türleri (emanetTypes) alanı geçersiz.' };
  }

  const toEntries = (collection: unknown): Array<[string, Record<string, unknown>]> => {
    if (!collection || typeof collection !== 'object') return [];
    if (Array.isArray(collection)) {
      return collection
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => [
          typeof item.id === 'string' && item.id ? item.id : `imp_${idx + 1}`,
          item,
        ]);
    }
    return Object.entries(collection as Record<string, unknown>).filter(
      (entry): entry is [string, Record<string, unknown>] =>
        Boolean(entry[1] && typeof entry[1] === 'object'),
    );
  };

  let skippedInvalidCount = 0;

  const customers: Record<string, Customer> = {};
  let siraCounter = 1;
  for (const [key, raw] of toEntries(rawCustomers)) {
    const clean = sanitizeCustomerRecord(key, raw, siraCounter);
    if (!clean.ad && !clean.soyad) {
      skippedInvalidCount++;
      continue;
    }
    customers[clean.id] = clean;
    siraCounter = Math.max(siraCounter + 1, clean.sira + 1);
  }

  const emanetTypes: Record<string, EmanetType> = {};
  for (const [key, raw] of toEntries(rawTypes)) {
    const clean = sanitizeEmanetTypeRecord(key, raw);
    emanetTypes[clean.id] = clean;
  }

  const emanets: Record<string, EmanetRecord> = {};
  for (const [key, raw] of toEntries(rawEmanets ?? [])) {
    const clean = sanitizeEmanetRecord(key, raw);
    if (!clean) {
      skippedInvalidCount++;
      continue;
    }
    emanets[clean.id] = clean;
  }

  const debts: Record<string, DebtRecord> = {};
  for (const [key, raw] of toEntries(rawDebts ?? [])) {
    const clean = sanitizeDebtRecord(key, raw);
    if (!clean) {
      skippedInvalidCount++;
      continue;
    }
    debts[clean.id] = clean;
  }

  const rawSettings =
    obj.settings && typeof obj.settings === 'object' ? (obj.settings as Record<string, unknown>) : {};
  const theme =
    rawSettings.theme === 'dark' || rawSettings.theme === 'light' || rawSettings.theme === 'system'
      ? rawSettings.theme
      : 'system';
  const backupFrequency =
    rawSettings.backupFrequency === 'daily' ||
    rawSettings.backupFrequency === 'weekly' ||
    rawSettings.backupFrequency === 'monthly'
      ? rawSettings.backupFrequency
      : 'weekly';

  return {
    valid: true,
    payload: {
      version: obj.version,
      exportedAt: toIsoStringSafe(obj.exportedAt),
      customers,
      emanets,
      debts,
      emanetTypes,
      settings: {
        theme,
        autoBackup: Boolean(rawSettings.autoBackup),
        backupFrequency,
        lastBackupAt:
          typeof rawSettings.lastBackupAt === 'string' ? rawSettings.lastBackupAt : undefined,
      },
      summary: {
        customerCount: Object.keys(customers).length,
        emanetCount: Object.keys(emanets).length,
        debtCount: Object.keys(debts).length,
        typeCount: Object.keys(emanetTypes).length,
        skippedInvalidCount,
      },
    },
  };
}
