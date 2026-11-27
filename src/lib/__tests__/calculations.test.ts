import { describe, expect, it } from 'vitest';
import {
  calculateGenelBorcToplami,
  calculateGenelEmanetToplami,
  calculateGenelNetBakiye,
  calculateMusteriBakiye,
  calculateMusteriBorcToplami,
  calculateMusteriEmanetToplami,
  calculateNetBakiye,
  formatDate,
  formatDateTime,
  formatMiktarWithBirim,
  formatNetBakiye,
  formatNumber,
  getMusteriNetBakiyeDurumu,
  normalizeTakipSekli,
} from '../calculations';
import type { DebtRecord, EmanetRecord } from '../../types';

const makeEmanet = (
  id: string,
  musteriId: string,
  turId: string,
  islemTipi: 'emanet-birak' | 'emanet-al',
  miktar: unknown,
): EmanetRecord => ({
  id,
  musteriId,
  turId,
  islemTipi,
  miktar: miktar as number,
  aciklama: '',
  tarih: '2026-05-10T12:30:00.000Z',
  createdAt: '2026-05-10T12:30:00.000Z',
  updatedAt: '2026-05-10T12:30:00.000Z',
});

const makeDebt = (
  id: string,
  musteriId: string,
  turId: string,
  islemTipi: 'borc-ver' | 'borc-ode',
  miktar: unknown,
): DebtRecord => ({
  id,
  musteriId,
  turId,
  islemTipi,
  miktar: miktar as number,
  aciklama: '',
  tarih: '2026-05-10T12:30:00.000Z',
  createdAt: '2026-05-10T12:30:00.000Z',
  updatedAt: '2026-05-10T12:30:00.000Z',
});

describe('calculations engine', () => {
  it('handles empty lists safely without NaN', () => {
    expect(calculateMusteriEmanetToplami([], 'c1')).toEqual({});
    expect(calculateMusteriBorcToplami([], 'c1')).toEqual({});
    expect(calculateNetBakiye([], [], 'c1')).toEqual({});
    expect(calculateGenelEmanetToplami([])).toEqual({});
    expect(calculateGenelBorcToplami([])).toEqual({});
    expect(calculateGenelNetBakiye([], [], [])).toEqual({});
  });

  it('calculates customer emanet & debt totals and clamps separate totals at 0', () => {
    const emanets = [
      makeEmanet('e1', 'c1', 'has', 'emanet-birak', 10),
      makeEmanet('e2', 'c1', 'has', 'emanet-al', 3.5),
      makeEmanet('e3', 'c1', 'ceyrek', 'emanet-birak', 2),
      makeEmanet('e4', 'c1', 'ceyrek', 'emanet-al', 5), // fazla iade -> clamp 0
      makeEmanet('e5', 'c2', 'has', 'emanet-birak', 99), // different customer
    ];

    const debts = [
      makeDebt('d1', 'c1', 'tl', 'borc-ver', 5000),
      makeDebt('d2', 'c1', 'tl', 'borc-ode', 2000),
      makeDebt('d3', 'c1', 'has', 'borc-ver', 4),
      makeDebt('d4', 'c1', 'has', 'borc-ode', 10), // fazla ödeme -> clamp 0
    ];

    expect(calculateMusteriEmanetToplami(emanets, 'c1')).toEqual({
      has: 6.5,
      ceyrek: 0,
    });
    expect(calculateMusteriBorcToplami(debts, 'c1')).toEqual({
      tl: 3000,
      has: 0,
    });
  });

  it('preserves negative values in calculateNetBakiye and handles floating point precision', () => {
    const emanets = [
      makeEmanet('e1', 'c1', 'has', 'emanet-birak', 0.1),
      makeEmanet('e2', 'c1', 'has', 'emanet-birak', 0.2),
      makeEmanet('e3', 'c1', 'has', 'emanet-al', 0.3), // 0.1 + 0.2 - 0.3 = 0
      makeEmanet('e4', 'c1', 'tl', 'emanet-birak', 1000),
    ];
    const debts = [
      makeDebt('d1', 'c1', 'tl', 'borc-ver', 3500), // net tl = 1000 - 3500 = -2500
      makeDebt('d2', 'c1', 'ceyrek', 'borc-ver', 4),
      makeDebt('d3', 'c1', 'ceyrek', 'borc-ode', 1), // net ceyrek = -3
    ];

    const net = calculateNetBakiye(emanets, debts, 'c1');
    expect(net).toEqual({
      has: 0,
      tl: -2500,
      ceyrek: -3,
    });

    const durum = getMusteriNetBakiyeDurumu(emanets, debts, 'c1');
    expect(durum.durum).toBe('borclu');
    expect(durum.genelDurum).toBe('Borçlu');
    expect(durum.borcluTurler).toHaveLength(2);
    expect(durum.alacakliTurler).toHaveLength(0);
  });

  it('skips corrupted amounts and missing IDs without producing NaN', () => {
    const emanets = [
      makeEmanet('e1', 'c1', 'has', 'emanet-birak', 12),
      makeEmanet('e2', 'c1', 'has', 'emanet-birak', NaN),
      makeEmanet('e3', 'c1', 'has', 'emanet-birak', 'bozuk-metin'),
      makeEmanet('e4', 'c1', 'has', 'emanet-birak', null),
      makeEmanet('e5', 'c1', 'has', 'emanet-birak', -15),
      makeEmanet('e6', '', 'has', 'emanet-birak', 50),
    ];
    const debts = [
      makeDebt('d1', 'c1', 'has', 'borc-ver', Infinity),
      makeDebt('d2', 'c1', '', 'borc-ver', 20),
    ];

    const full = calculateMusteriBakiye(emanets, debts, 'c1');
    expect(full.emanet).toEqual({ has: 12 });
    expect(full.borc).toEqual({});
    expect(full.net).toEqual({ has: 12 });
    expect(full.durum.durum).toBe('alacakli');
  });

  it('computes general totals and general net balance across customers', () => {
    const customers = [{ id: 'c1' }, { id: 'c2' }];
    const emanets = [
      makeEmanet('e1', 'c1', 'has', 'emanet-birak', 20),
      makeEmanet('e2', 'c2', 'has', 'emanet-birak', 5),
    ];
    const debts = [
      makeDebt('d1', 'c1', 'has', 'borc-ver', 8),
      makeDebt('d2', 'c2', 'has', 'borc-ver', 15),
    ];

    expect(calculateGenelEmanetToplami(emanets)).toEqual({ has: 25 });
    expect(calculateGenelBorcToplami(debts)).toEqual({ has: 23 });
    expect(calculateGenelNetBakiye(emanets, debts, customers)).toEqual({ has: 2 });
    expect(calculateNetBakiye(emanets, debts, null)).toEqual({ has: 2 });
  });

  it('formats Turkish numbers, dates, units, and net balances properly', () => {
    expect(formatNumber(1234.5, 2)).toBe('1.234,50');
    expect(formatNumber('invalid', 2)).toBe('0,00');
    expect(formatMiktarWithBirim(15.25, 'gram')).toBe('15,25 gram');
    expect(formatMiktarWithBirim(3, 'adet')).toBe('3 adet');
    expect(formatMiktarWithBirim(2500, 'tl')).toBe('2.500,00 TL');

    expect(normalizeTakipSekli('tl')).toBe('TL');
    expect(normalizeTakipSekli('Gram')).toBe('gram');
    expect(normalizeTakipSekli('ADET')).toBe('adet');

    expect(formatNetBakiye(10, { takipSekli: 'gram' })).toBe('+10,00 gram (Alacaklı)');
    expect(formatNetBakiye(-5, { takipSekli: 'adet' })).toBe('-5 adet (Borçlu)');
    expect(formatNetBakiye(0, 'TL')).toBe('0,00 TL (Dengede)');

    expect(formatDate('2026-05-10T10:00:00.000Z')).toMatch(/10\.05\.2026/);
    expect(formatDate('not-a-date')).toBe('-');
    expect(formatDateTime(1778400000000)).not.toBe('-');
  });
});
