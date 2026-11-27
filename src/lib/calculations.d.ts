import type { DebtRecord, EmanetRecord, EmanetType, NetDurumSummary, TakipSekli } from '../types';

export function roundAmount(value: number): number;
export function toSafeNumber(value: unknown): number | null;
export function toPositiveAmount(value: unknown): number | null;
export function normalizeTakipSekli(takipSekli: unknown): TakipSekli;
export function getShortBirim(takipSekli: unknown): 'gr' | 'adet' | 'TL';
export function parseSafeDate(value: unknown): Date | null;
export function formatNumber(number: unknown, decimals?: number): string;
export function formatDate(date: unknown): string;
export function formatDateTime(date: unknown): string;
export function formatMiktarWithBirim(miktar: unknown, takipSekli: unknown): string;
export function formatNetBakiye(
  netBakiye: unknown,
  tur: Pick<EmanetType, 'takipSekli'> | string | null | undefined,
): string;
export function calculateMusteriEmanetToplami(
  emanetler: EmanetRecord[],
  musteriId: string,
): Record<string, number>;
export function calculateMusteriBorcToplami(
  borclar: DebtRecord[],
  musteriId: string,
): Record<string, number>;
export function calculateNetBakiye(
  emanetler: EmanetRecord[],
  borclar: DebtRecord[],
  musteriId?: string | null,
): Record<string, number>;
export function getMusteriNetBakiyeDurumu(
  emanetler: EmanetRecord[],
  borclar: DebtRecord[],
  musteriId: string,
): NetDurumSummary;
export function calculateGenelEmanetToplami(emanetler: EmanetRecord[]): Record<string, number>;
export function calculateGenelBorcToplami(borclar: DebtRecord[]): Record<string, number>;
export function calculateMusteriBakiye(
  emanetler: EmanetRecord[],
  borclar: DebtRecord[],
  musteriId: string,
): {
  emanet: Record<string, number>;
  borc: Record<string, number>;
  net: Record<string, number>;
  durum: NetDurumSummary;
};
export function calculateGenelNetBakiye(
  emanetler: EmanetRecord[],
  borclar: DebtRecord[],
  musteriler: Array<{ id: string }>,
): Record<string, number>;
