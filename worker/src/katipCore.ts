import {
  calculateGenelBorcToplami,
  calculateGenelEmanetToplami,
  calculateMusteriBakiye,
  formatDate,
  formatMiktarWithBirim,
  formatNetBakiye,
  normalizeTakipSekli,
  parseSafeDate,
  roundAmount,
  toPositiveAmount,
} from '../../src/lib/calculations.js';
import {
  getNextCustomerSira,
  isDuplicateCustomerName,
  normalizeCustomerName,
  toIsoStringSafe,
  validateDebtPaymentAmount,
  validateReturnAmount,
} from '../../src/lib/validators';
import type {
  BorcIslemTipi,
  Customer,
  CustomerStatementData,
  CustomerStatementRow,
  DebtRecord,
  EmanetIslemTipi,
  EmanetRecord,
  EmanetType,
  KatipDateFilter,
  KatipPreviewResult,
  KatipSource,
  LedgerSnapshot,
  ParsedKatipIntent,
  PendingActionInput,
} from './types';

export function foldTurkishForSearch(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c');
}

export function resolveCustomerMatches(customers: Customer[], query: string): Customer[] {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const exactLower = cleanQuery.replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
  const foldedQuery = foldTurkishForSearch(cleanQuery);

  const exactMatches = customers.filter(
    (c) => normalizeCustomerName(c.ad || '', c.soyad || '') === exactLower,
  );
  if (exactMatches.length > 0) return exactMatches;

  const foldedExact = customers.filter(
    (c) => foldTurkishForSearch(`${c.ad || ''} ${c.soyad || ''}`) === foldedQuery,
  );
  if (foldedExact.length > 0) return foldedExact;

  const firstNameExact = customers.filter(
    (c) => foldTurkishForSearch(c.ad || '') === foldedQuery,
  );
  if (firstNameExact.length > 0) return firstNameExact;

  return customers.filter((c) => {
    const full = foldTurkishForSearch(`${c.ad || ''} ${c.soyad || ''}`);
    return full.includes(foldedQuery);
  });
}

export function resolveTypeMatches(types: EmanetType[], query: string): EmanetType[] {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const foldedQuery = foldTurkishForSearch(cleanQuery);

  const exact = types.filter(
    (t) =>
      foldTurkishForSearch(t.isim) === foldedQuery ||
      foldTurkishForSearch(t.sembol) === foldedQuery,
  );
  if (exact.length > 0) return exact;

  return types.filter((t) => foldTurkishForSearch(t.isim).includes(foldedQuery));
}

export function resolveDateBounds(
  filter?: KatipDateFilter,
  now = new Date(),
): { startMs: number | null; endMs: number | null; label: string } {
  if (!filter || filter.preset === 'all') {
    return { startMs: null, endMs: null, label: 'Tüm Zamanlar' };
  }
  if (filter.preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime(), label: 'Bugün' };
  }
  if (filter.preset === 'this_week') {
    const day = now.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffToMonday,
      0,
      0,
      0,
      0,
    );
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime(), label: 'Bu Hafta' };
  }
  if (filter.preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime(), label: 'Bu Ay' };
  }

  const fromDate = filter.from ? parseSafeDate(filter.from) : null;
  const toDate = filter.to ? parseSafeDate(filter.to) : null;
  const startMs = fromDate ? fromDate.getTime() : null;
  const endMs = toDate
    ? new Date(
        toDate.getFullYear(),
        toDate.getMonth(),
        toDate.getDate(),
        23,
        59,
        59,
        999,
      ).getTime()
    : null;
  const label = `${filter.from ? formatDate(filter.from) : '...'} - ${filter.to ? formatDate(filter.to) : '...'}`;
  return { startMs, endMs, label };
}

function isWithinDateBounds(
  tarih: string,
  bounds: { startMs: number | null; endMs: number | null },
): boolean {
  if (bounds.startMs === null && bounds.endMs === null) return true;
  const parsed = parseSafeDate(tarih);
  if (!parsed) return false;
  const ms = parsed.getTime();
  if (bounds.startMs !== null && ms < bounds.startMs) return false;
  if (bounds.endMs !== null && ms > bounds.endMs) return false;
  return true;
}

export function buildCustomerStatementData(params: {
  customer: Customer;
  snapshot: LedgerSnapshot;
  dateFilter?: KatipDateFilter;
  now?: Date;
}): CustomerStatementData {
  const { customer, snapshot, dateFilter, now = new Date() } = params;
  const typeMap = new Map(snapshot.emanetTypes.map((t) => [t.id, t]));
  const bakiye = calculateMusteriBakiye(snapshot.emanets, snapshot.debts, customer.id);

  const turIds = new Set([
    ...Object.keys(bakiye.emanet),
    ...Object.keys(bakiye.borc),
    ...Object.keys(bakiye.net),
  ]);

  const balancesByType = Array.from(turIds)
    .map((turId) => {
      const tur = typeMap.get(turId);
      return {
        turId,
        turIsmi: tur?.isim || 'Bilinmeyen Tür',
        takipSekli: normalizeTakipSekli(tur?.takipSekli),
        emanet: bakiye.emanet[turId] ?? 0,
        borc: bakiye.borc[turId] ?? 0,
        net: bakiye.net[turId] ?? 0,
      };
    })
    .filter((x) => x.emanet > 0 || x.borc > 0 || x.net !== 0);

  const bounds = resolveDateBounds(dateFilter, now);
  const rows: CustomerStatementRow[] = [];

  for (const e of snapshot.emanets) {
    if (e.musteriId !== customer.id) continue;
    if (!isWithinDateBounds(e.tarih, bounds)) continue;
    const tur = typeMap.get(e.turId);
    rows.push({
      id: e.id,
      tarih: e.tarih,
      kategori: 'emanet',
      islemTipi: e.islemTipi,
      turId: e.turId,
      turIsmi: tur?.isim || 'Bilinmeyen Tür',
      takipSekli: normalizeTakipSekli(tur?.takipSekli),
      miktar: e.miktar,
      aciklama: e.aciklama || '',
    });
  }

  for (const d of snapshot.debts) {
    if (d.musteriId !== customer.id) continue;
    if (!isWithinDateBounds(d.tarih, bounds)) continue;
    const tur = typeMap.get(d.turId);
    rows.push({
      id: d.id,
      tarih: d.tarih,
      kategori: 'borc',
      islemTipi: d.islemTipi,
      turId: d.turId,
      turIsmi: tur?.isim || 'Bilinmeyen Tür',
      takipSekli: normalizeTakipSekli(tur?.takipSekli),
      miktar: d.miktar,
      aciklama: d.aciklama || '',
    });
  }

  rows.sort((a, b) => {
    const ta = parseSafeDate(a.tarih)?.getTime() ?? 0;
    const tb = parseSafeDate(b.tarih)?.getTime() ?? 0;
    return tb - ta;
  });

  return {
    customer,
    generatedAt: now.toISOString(),
    dateFilter,
    balancesByType,
    rows,
  };
}

export function evaluateKatipIntent(params: {
  intent: ParsedKatipIntent;
  snapshot: LedgerSnapshot;
  uid: string;
  source: KatipSource;
  actionId: string;
  now?: Date;
}): KatipPreviewResult {
  const { intent, snapshot, uid, source, actionId, now = new Date() } = params;
  const typeMap = new Map(snapshot.emanetTypes.map((t) => [t.id, t]));
  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));

  if (intent.intent === 'query_type_balance') {
    if (intent.typeQuery) {
      const matchedTypes = resolveTypeMatches(snapshot.emanetTypes, intent.typeQuery);
      if (matchedTypes.length === 0) {
        return {
          kind: 'clarification_needed',
          message: `"${intent.typeQuery}" adlı bir emanet/borç türü bulunamadı.`,
        };
      }
      if (matchedTypes.length > 1) {
        return {
          kind: 'clarification_needed',
          message: `Birden fazla tür eşleşti: ${matchedTypes.map((t) => t.isim).join(', ')}. Lütfen tam adını belirtin.`,
        };
      }
      const tur = matchedTypes[0];
      const genelEmanet = calculateGenelEmanetToplami(snapshot.emanets)[tur.id] ?? 0;
      const genelBorc = calculateGenelBorcToplami(snapshot.debts)[tur.id] ?? 0;
      const net = roundAmount(genelEmanet - genelBorc);
      return {
        kind: 'query_result',
        message: `${tur.isim} Toplam Durumu:\n• Toplam Emanet: ${formatMiktarWithBirim(genelEmanet, tur.takipSekli)}\n• Toplam Borç: ${formatMiktarWithBirim(genelBorc, tur.takipSekli)}\n• Net: ${formatNetBakiye(net, tur)}`,
        details: { turId: tur.id, emanet: genelEmanet, borc: genelBorc, net },
      };
    }

    const genelEmanet = calculateGenelEmanetToplami(snapshot.emanets);
    const genelBorc = calculateGenelBorcToplami(snapshot.debts);
    const lines = snapshot.emanetTypes.map((tur) => {
      const e = genelEmanet[tur.id] ?? 0;
      const b = genelBorc[tur.id] ?? 0;
      return `• ${tur.isim}: Emanet ${formatMiktarWithBirim(e, tur.takipSekli)} | Borç ${formatMiktarWithBirim(b, tur.takipSekli)}`;
    });
    return {
      kind: 'query_result',
      message: lines.length > 0 ? lines.join('\n') : 'Tanımlı emanet türü bulunmuyor.',
    };
  }

  if (intent.intent === 'query_date_transactions') {
    const bounds = resolveDateBounds(intent.dateFilter ?? { preset: 'today' }, now);
    const combined: CustomerStatementRow[] = [];

    for (const e of snapshot.emanets) {
      if (!isWithinDateBounds(e.tarih, bounds)) continue;
      const tur = typeMap.get(e.turId);
      combined.push({
        id: e.id,
        tarih: e.tarih,
        kategori: 'emanet',
        islemTipi: e.islemTipi,
        turId: e.turId,
        turIsmi: tur?.isim || 'Bilinmeyen Tür',
        takipSekli: normalizeTakipSekli(tur?.takipSekli),
        miktar: e.miktar,
        aciklama: `${customerMap.get(e.musteriId)?.ad || ''} ${customerMap.get(e.musteriId)?.soyad || ''}`.trim(),
      });
    }

    for (const d of snapshot.debts) {
      if (!isWithinDateBounds(d.tarih, bounds)) continue;
      const tur = typeMap.get(d.turId);
      combined.push({
        id: d.id,
        tarih: d.tarih,
        kategori: 'borc',
        islemTipi: d.islemTipi,
        turId: d.turId,
        turIsmi: tur?.isim || 'Bilinmeyen Tür',
        takipSekli: normalizeTakipSekli(tur?.takipSekli),
        miktar: d.miktar,
        aciklama: `${customerMap.get(d.musteriId)?.ad || ''} ${customerMap.get(d.musteriId)?.soyad || ''}`.trim(),
      });
    }

    combined.sort(
      (a, b) => (parseSafeDate(b.tarih)?.getTime() ?? 0) - (parseSafeDate(a.tarih)?.getTime() ?? 0),
    );
    const slice = combined.slice(0, intent.limit ?? 20);
    if (slice.length === 0) {
      return {
        kind: 'query_result',
        message: `${bounds.label} için kayıtlı işlem bulunamadı.`,
        details: { count: 0, label: bounds.label },
      };
    }

    const lines = slice.map((r) => {
      const tipLabel =
        r.islemTipi === 'emanet-birak'
          ? 'Emanet Giriş'
          : r.islemTipi === 'emanet-al'
            ? 'Emanet İade'
            : r.islemTipi === 'borc-ver'
              ? 'Borç Verme'
              : 'Borç Ödeme';
      return `• ${formatDate(r.tarih)} | ${r.aciklama} | ${tipLabel}: ${formatMiktarWithBirim(r.miktar, r.takipSekli)} ${r.turIsmi}`;
    });
    return {
      kind: 'query_result',
      message: `${bounds.label} İşlemleri (${combined.length} kayıt):\n${lines.join('\n')}`,
      details: { count: combined.length, items: slice },
    };
  }

  if (intent.intent === 'query_debt_report') {
    const bounds = resolveDateBounds(intent.dateFilter ?? { preset: 'this_month' }, now);
    const periodTotalsByType: Record<string, number> = {};
    let count = 0;
    for (const d of snapshot.debts) {
      if (d.islemTipi !== 'borc-ver') continue;
      if (!isWithinDateBounds(d.tarih, bounds)) continue;
      const amt = toPositiveAmount(d.miktar);
      if (amt === null) continue;
      periodTotalsByType[d.turId] = roundAmount((periodTotalsByType[d.turId] || 0) + amt);
      count++;
    }

    const lines = Object.entries(periodTotalsByType).map(([turId, total]) => {
      const tur = typeMap.get(turId);
      return `• ${tur?.isim || 'Tür'}: ${formatMiktarWithBirim(total, tur?.takipSekli)}`;
    });

    return {
      kind: 'query_result',
      message:
        count === 0
          ? `${bounds.label} döneminde verilen borç kaydı bulunmuyor.`
          : `${bounds.label} Borç Raporu (${count} işlem):\n${lines.join('\n')}`,
      details: { count, periodTotalsByType },
    };
  }

  if (intent.intent === 'mutate_customer_add') {
    const ad = (intent.newCustomer?.ad || '').trim();
    const soyad = (intent.newCustomer?.soyad || '').trim();
    if (!ad || !soyad) {
      return {
        kind: 'clarification_needed',
        message: 'Yeni müşteri eklemek için ad ve soyad bilgilerini birlikte belirtin.',
      };
    }
    if (isDuplicateCustomerName(snapshot.customers, ad, soyad)) {
      return {
        kind: 'validation_error',
        message: `"${ad} ${soyad}" adında kayıtlı bir müşteri zaten mevcut.`,
      };
    }

    const nowIso = now.toISOString();
    const recordId = `katip_${actionId}`;
    const nextSira = getNextCustomerSira(snapshot.customers);
    const customerPayload: Customer = {
      id: recordId,
      ad,
      soyad,
      telefon: (intent.newCustomer?.telefon || '').trim(),
      email: (intent.newCustomer?.email || '').trim(),
      adres: (intent.newCustomer?.adres || '').trim(),
      not: (intent.newCustomer?.not || '').trim(),
      sira: nextSira,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const summary = `Müşteri: ${ad} ${soyad}\nİşlem: Yeni müşteri kaydı`;
    return {
      kind: 'needs_confirmation',
      message: `${summary}\n\nBu müşteriyi kaydetmemi onaylıyor musunuz?`,
      pendingAction: {
        actionId,
        uid,
        source,
        summary,
        musteriId: `new_customer:${normalizeCustomerName(ad, soyad)}`,
        targetCollection: 'customers',
        deterministicRecordId: recordId,
        operationType: 'customer-add',
        payload: customerPayload as unknown as Record<string, unknown>,
        expiresAt: now.getTime() + 5 * 60 * 1000,
      },
    };
  }

  if (intent.intent === 'mutate_type_add') {
    const isim = (intent.newType?.isim || intent.typeQuery || '').trim();
    if (!isim) {
      return {
        kind: 'clarification_needed',
        message: 'Yeni altın/emanet türü oluşturmak için tür adını belirtin (ör. "22 ayar Trabzon hasır").',
      };
    }

    const foldedNew = foldTurkishForSearch(isim);
    const duplicate = snapshot.emanetTypes.some(
      (t) => foldTurkishForSearch(t.isim) === foldedNew,
    );
    if (duplicate) {
      return {
        kind: 'validation_error',
        message: `"${isim}" adında bir emanet/altın türü zaten tanımlı.`,
      };
    }

    const takipSekli = normalizeTakipSekli(intent.newType?.takipSekli || 'gram');
    const sembol =
      (intent.newType?.sembol || '').trim() ||
      (takipSekli === 'TL' ? '₺' : takipSekli === 'adet' ? '🪙' : 'Au');
    const renk = (intent.newType?.renk || '').trim() || '#B38B3F';
    const nowIso = now.toISOString();
    const recordId = `katip_${actionId}`;

    const typePayload: EmanetType = {
      id: recordId,
      isim,
      takipSekli,
      sembol,
      renk,
      aciklama: (intent.newType?.aciklama || '').trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const summary = `Tür Adı: ${isim}\nTakip Şekli: ${takipSekli}\nSembol: ${sembol}\nİşlem: Yeni emanet/altın türü kaydı`;
    return {
      kind: 'needs_confirmation',
      message: `${summary}\n\nBu türü oluşturmamı onaylıyor musunuz?`,
      pendingAction: {
        actionId,
        uid,
        source,
        summary,
        musteriId: `new_type:${foldedNew}`,
        targetCollection: 'emanetTypes',
        deterministicRecordId: recordId,
        operationType: 'type-add',
        payload: typePayload as unknown as Record<string, unknown>,
        expiresAt: now.getTime() + 5 * 60 * 1000,
      },
    };
  }

  // Remaining intents require resolving an existing customer
  const customerMatches = resolveCustomerMatches(snapshot.customers, intent.customerQuery || '');
  if (customerMatches.length === 0) {
    return {
      kind: 'clarification_needed',
      message: `"${intent.customerQuery || ''}" ile eşleşen bir müşteri bulunamadı.`,
    };
  }
  if (customerMatches.length > 1) {
    return {
      kind: 'clarification_needed',
      message: `Birden fazla müşteri bulundu: ${customerMatches.map((c) => `${c.ad} ${c.soyad}`).join(', ')}. Lütfen tam adı belirtin.`,
    };
  }

  const customer = customerMatches[0];
  const fullName = `${customer.ad} ${customer.soyad}`.trim();

  if (intent.intent === 'query_customer_balance') {
    const bakiye = calculateMusteriBakiye(snapshot.emanets, snapshot.debts, customer.id);
    const turIds = Array.from(
      new Set([...Object.keys(bakiye.emanet), ...Object.keys(bakiye.borc), ...Object.keys(bakiye.net)]),
    );
    const lines: string[] = [];
    for (const turId of turIds) {
      const tur = typeMap.get(turId);
      const e = bakiye.emanet[turId] ?? 0;
      const b = bakiye.borc[turId] ?? 0;
      const n = bakiye.net[turId] ?? 0;
      if (e === 0 && b === 0 && n === 0) continue;
      lines.push(
        `• ${tur?.isim || 'Tür'}: Emanet ${formatMiktarWithBirim(e, tur?.takipSekli)}, Borç ${formatMiktarWithBirim(b, tur?.takipSekli)}, Net ${formatNetBakiye(n, tur)}`,
      );
    }

    return {
      kind: 'query_result',
      message:
        lines.length === 0
          ? `${fullName} için aktif emanet veya borç bakiyesi bulunmuyor (Dengede).`
          : `${fullName} Bakiye Özeti (${bakiye.durum.genelDurum}):\n${lines.join('\n')}`,
      details: { customerId: customer.id, bakiye },
    };
  }

  if (intent.intent === 'query_customer_transactions') {
    const stmt = buildCustomerStatementData({
      customer,
      snapshot,
      dateFilter: intent.dateFilter,
      now,
    });
    const rows = stmt.rows.slice(0, intent.limit ?? 10);
    if (rows.length === 0) {
      return {
        kind: 'query_result',
        message: `${fullName} için işlem geçmişi bulunamadı.`,
      };
    }
    const lines = rows.map(
      (r) =>
        `• ${formatDate(r.tarih)} | ${r.islemTipi} | ${formatMiktarWithBirim(r.miktar, r.takipSekli)} ${r.turIsmi}`,
    );
    return {
      kind: 'query_result',
      message: `${fullName} Son İşlemleri:\n${lines.join('\n')}`,
      details: { customerId: customer.id, rows },
    };
  }

  if (intent.intent === 'statement_request') {
    const stmt = buildCustomerStatementData({
      customer,
      snapshot,
      dateFilter: intent.dateFilter,
      now,
    });
    return {
      kind: 'query_result',
      message: `${fullName} için hesap ekstresi hazırlandı (${stmt.rows.length} işlem).`,
      statementPayload: stmt,
    };
  }

  // Financial mutations: mutate_emanet | mutate_debt
  const amount = toPositiveAmount(intent.amount);
  if (amount === null) {
    return {
      kind: 'validation_error',
      message: 'İşlem miktarı sıfırdan büyük geçerli bir sayı olmalıdır.',
    };
  }

  const matchedTypes = resolveTypeMatches(snapshot.emanetTypes, intent.typeQuery || '');
  if (matchedTypes.length === 0) {
    return {
      kind: 'clarification_needed',
      message: `"${intent.typeQuery || ''}" ile eşleşen bir tür bulunamadı. Lütfen geçerli bir tür adı belirtin.`,
    };
  }
  if (matchedTypes.length > 1) {
    return {
      kind: 'clarification_needed',
      message: `Birden fazla tür eşleşti: ${matchedTypes.map((t) => t.isim).join(', ')}. Lütfen tam tür adını yazın.`,
    };
  }

  const tur = matchedTypes[0];
  const nowIso = now.toISOString();
  const recordId = `katip_${actionId}`;

  if (intent.intent === 'mutate_emanet') {
    const islemTipi: EmanetIslemTipi = intent.emanetIslemTipi ?? 'emanet-birak';
    if (islemTipi === 'emanet-al') {
      const check = validateReturnAmount(snapshot.emanets, customer.id, tur.id, amount);
      if (!check.valid) {
        return {
          kind: 'validation_error',
          message: `${check.message} (Mevcut emanet: ${formatMiktarWithBirim(check.available, tur.takipSekli)})`,
        };
      }
    }

    const record: EmanetRecord = {
      id: recordId,
      musteriId: customer.id,
      turId: tur.id,
      islemTipi,
      miktar: amount,
      aciklama:
        (intent.note || '').trim() ||
        (islemTipi === 'emanet-birak'
          ? 'KÂTİP ile emanet girişi'
          : 'KÂTİP ile emanet iadesi'),
      tarih: toIsoStringSafe(undefined, nowIso),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const actionLabel = islemTipi === 'emanet-birak' ? 'Emanet girişi' : 'Emanet iadesi';
    const summary = `Müşteri: ${fullName}\nTür: ${tur.isim}\nMiktar: ${formatMiktarWithBirim(amount, tur.takipSekli)}\nİşlem: ${actionLabel}`;

    const pending: PendingActionInput = {
      actionId,
      uid,
      source,
      summary,
      musteriId: customer.id,
      targetCollection: 'emanets',
      deterministicRecordId: recordId,
      operationType: islemTipi,
      payload: record as unknown as Record<string, unknown>,
      expiresAt: now.getTime() + 5 * 60 * 1000,
    };

    return {
      kind: 'needs_confirmation',
      message: `${summary}\n\nBu işlemi kaydetmemi onaylıyor musunuz?`,
      pendingAction: pending,
    };
  }

  // mutate_debt
  const islemTipi: BorcIslemTipi = intent.borcIslemTipi ?? 'borc-ver';
  if (islemTipi === 'borc-ode') {
    const check = validateDebtPaymentAmount(snapshot.debts, customer.id, tur.id, amount);
    if (!check.valid) {
      return {
        kind: 'validation_error',
        message: `${check.message} (Mevcut borç: ${formatMiktarWithBirim(check.available, tur.takipSekli)})`,
      };
    }
  }

  const record: DebtRecord = {
    id: recordId,
    musteriId: customer.id,
    turId: tur.id,
    islemTipi,
    miktar: amount,
    aciklama:
      (intent.note || '').trim() ||
      (islemTipi === 'borc-ver' ? 'KÂTİP ile borç verildi' : 'KÂTİP ile borç ödemesi'),
    tarih: toIsoStringSafe(undefined, nowIso),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const actionLabel = islemTipi === 'borc-ver' ? 'Borç verme' : 'Borç ödeme';
  const summary = `Müşteri: ${fullName}\nTür: ${tur.isim}\nMiktar: ${formatMiktarWithBirim(amount, tur.takipSekli)}\nİşlem: ${actionLabel}`;

  return {
    kind: 'needs_confirmation',
    message: `${summary}\n\nBu işlemi kaydetmemi onaylıyor musunuz?`,
    pendingAction: {
      actionId,
      uid,
      source,
      summary,
      musteriId: customer.id,
      targetCollection: 'debts',
      deterministicRecordId: recordId,
      operationType: islemTipi,
      payload: record as unknown as Record<string, unknown>,
      expiresAt: now.getTime() + 5 * 60 * 1000,
    },
  };
}

/**
 * Authoritative snapshot validation executed inside the serial DO queue
 * right before committing any financial record to RTDB.
 */
export function validateActionAgainstLiveSnapshot(params: {
  operationType: string;
  musteriId: string;
  payload: Record<string, unknown>;
  snapshot: LedgerSnapshot;
}): { valid: boolean; reason?: string } {
  const { operationType, musteriId, payload, snapshot } = params;

  if (operationType === 'customer-add') {
    const ad = String(payload.ad || '').trim();
    const soyad = String(payload.soyad || '').trim();
    if (!ad || !soyad) {
      return { valid: false, reason: 'Müşteri ad ve soyadı zorunludur.' };
    }
    if (isDuplicateCustomerName(snapshot.customers, ad, soyad)) {
      return {
        valid: false,
        reason: `"${ad} ${soyad}" adında kayıtlı bir müşteri zaten mevcut.`,
      };
    }
    return { valid: true };
  }

  if (operationType === 'type-add') {
    const isim = String(payload.isim || '').trim();
    if (!isim) {
      return { valid: false, reason: 'Emanet/altın türü adı zorunludur.' };
    }
    const folded = foldTurkishForSearch(isim);
    if (snapshot.emanetTypes.some((t) => foldTurkishForSearch(t.isim) === folded)) {
      return { valid: false, reason: `"${isim}" adında bir emanet/altın türü zaten mevcut.` };
    }
    return { valid: true };
  }

  const amount = toPositiveAmount(payload.miktar);
  const turId = String(payload.turId || '');
  if (amount === null || !turId) {
    return { valid: false, reason: 'Geçersiz işlem tutarı veya türü.' };
  }

  const customerExists = snapshot.customers.some((c) => c.id === musteriId);
  if (!customerExists) {
    return { valid: false, reason: 'Hedef müşteri aktif müşteri listesinde bulunamadı.' };
  }

  if (operationType === 'emanet-al') {
    const check = validateReturnAmount(snapshot.emanets, musteriId, turId, amount);
    return check.valid ? { valid: true } : { valid: false, reason: check.message };
  }

  if (operationType === 'borc-ode') {
    const check = validateDebtPaymentAmount(snapshot.debts, musteriId, turId, amount);
    return check.valid ? { valid: true } : { valid: false, reason: check.message };
  }

  if (operationType === 'emanet-birak' || operationType === 'borc-ver') {
    return { valid: true };
  }

  return { valid: false, reason: `Desteklenmeyen işlem tipi: ${operationType}` };
}
