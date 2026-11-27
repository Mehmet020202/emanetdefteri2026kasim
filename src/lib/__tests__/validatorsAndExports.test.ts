import { describe, expect, it } from 'vitest';
import {
  getNextCustomerSira,
  isDuplicateCustomerName,
  normalizeCustomerName,
  validateBackupJson,
  validateDebtPaymentAmount,
  validateReturnAmount,
} from '../validators';
import { buildCsvContent, escapeCsvCell } from '../export';
import { escapeHtml } from '../printReport';
import type { Customer, DebtRecord, EmanetRecord } from '../../types';

describe('validators, export escaping, and security helpers', () => {
  it('prevents duplicate customer names with Turkish case-folding and whitespace normalization', () => {
    const customers: Customer[] = [
      {
        id: 'c1',
        ad: 'İbrahim',
        soyad: 'Çelik',
        telefon: '',
        email: '',
        adres: '',
        not: '',
        sira: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    expect(normalizeCustomerName('  İbrahim  ', ' ÇELİK ')).toBe('ibrahim çelik');
    expect(isDuplicateCustomerName(customers, 'ibrahim', 'çelik')).toBe(true);
    expect(isDuplicateCustomerName(customers, 'İBRAHİM', 'ÇELİK', 'c1')).toBe(false);
    expect(isDuplicateCustomerName(customers, 'Ahmet', 'Çelik')).toBe(false);
    expect(getNextCustomerSira(customers)).toBe(2);
    expect(getNextCustomerSira([])).toBe(1);
  });

  it('enforces emanet return limit and debt payment tolerance (0.01)', () => {
    const emanets: EmanetRecord[] = [
      {
        id: 'e1',
        musteriId: 'c1',
        turId: 'has',
        islemTipi: 'emanet-birak',
        miktar: 10,
        aciklama: '',
        tarih: '2026-01-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    expect(validateReturnAmount(emanets, 'c1', 'has', 10).valid).toBe(true);
    expect(validateReturnAmount(emanets, 'c1', 'has', 10.5).valid).toBe(false);
    expect(validateReturnAmount(emanets, 'c1', 'has', 0).valid).toBe(false);

    const debts: DebtRecord[] = [
      {
        id: 'd1',
        musteriId: 'c1',
        turId: 'tl',
        islemTipi: 'borc-ver',
        miktar: 1000,
        aciklama: '',
        tarih: '2026-01-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    expect(validateDebtPaymentAmount(debts, 'c1', 'tl', 1000).valid).toBe(true);
    expect(validateDebtPaymentAmount(debts, 'c1', 'tl', 1000.01).valid).toBe(true);
    expect(validateDebtPaymentAmount(debts, 'c1', 'tl', 1000.05).valid).toBe(false);
  });

  it('validates backup JSON strictly before import', () => {
    expect(validateBackupJson(null).valid).toBe(false);
    expect(validateBackupJson({ version: '99.0.0' }).valid).toBe(false);
    expect(validateBackupJson({ version: '1.0.0', customers: 'bad' }).valid).toBe(false);

    const validResult = validateBackupJson({
      version: '1.0.0',
      exportedAt: '2026-05-01T10:00:00.000Z',
      customers: [{ id: 'c1', ad: 'Ayşe', soyad: 'Demir', sira: 1 }],
      emanetTypes: [{ id: 't1', isim: 'TL', takipSekli: 'tl', sembol: '₺' }],
      emanets: [
        { id: 'e1', musteriId: 'c1', turId: 't1', islemTipi: 'emanet-birak', miktar: 500 },
        { id: 'bad', musteriId: 'c1', turId: 't1', islemTipi: 'emanet-birak', miktar: 'nan' },
      ],
      debts: [],
      settings: { theme: 'dark', autoBackup: true, backupFrequency: 'daily' },
    });

    expect(validResult.valid).toBe(true);
    expect(validResult.payload?.summary.customerCount).toBe(1);
    expect(validResult.payload?.summary.emanetCount).toBe(1);
    expect(validResult.payload?.summary.skippedInvalidCount).toBe(1);
    expect(validResult.payload?.emanetTypes['t1'].takipSekli).toBe('TL');
  });

  it('escapes CSV cells with UTF-8 BOM and escapes HTML against XSS', () => {
    expect(escapeCsvCell('Ali, "Kuyumcu"')).toBe('"Ali, ""Kuyumcu"""');
    const csv = buildCsvContent(['Ad', 'Not'], [['Ali', 'Satır1\nSatır2']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Satır1\nSatır2"');

    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;',
    );
  });
});
