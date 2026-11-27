const EPSILON = 1e-6;

export function roundAmount(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round((num + Number.EPSILON) * 1e6) / 1e6;
  return Math.abs(rounded) < EPSILON ? 0 : rounded;
}

export function toSafeNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Handle comma decimal if no dot is present (e.g. "12,5")
    const normalized =
      trimmed.includes(',') && !trimmed.includes('.')
        ? trimmed.replace(',', '.')
        : trimmed;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function toPositiveAmount(value) {
  const num = toSafeNumber(value);
  if (num === null || num <= 0) return null;
  return num;
}

export function normalizeTakipSekli(takipSekli) {
  if (typeof takipSekli !== 'string') return 'gram';
  const normalized = takipSekli.trim().toLocaleLowerCase('tr-TR');
  if (normalized === 'tl' || normalized === 'try' || normalized === '₺') {
    return 'TL';
  }
  if (normalized === 'adet' || normalized === 'ad') {
    return 'adet';
  }
  if (normalized === 'gram' || normalized === 'gr' || normalized === 'g') {
    return 'gram';
  }
  return 'gram';
}

export function getShortBirim(takipSekli) {
  const norm = normalizeTakipSekli(takipSekli);
  if (norm === 'gram') return 'gr';
  if (norm === 'adet') return 'adet';
  return 'TL';
}

export function parseSafeDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // Support seconds timestamps from legacy data if smaller than 1e11
    const ms = value > 0 && value < 1e11 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      return parseSafeDate(Number(trimmed));
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function formatNumber(number, decimals = 2) {
  const safeDecimals =
    typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 && decimals <= 10
      ? decimals
      : 2;
  const num = toSafeNumber(number);
  const safeValue = num === null ? 0 : roundAmount(num);
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: safeDecimals,
    maximumFractionDigits: safeDecimals,
  }).format(safeValue);
}

export function formatDate(date) {
  const parsed = parseSafeDate(date);
  if (!parsed) return '-';
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(parsed);
}

export function formatDateTime(date) {
  const parsed = parseSafeDate(date);
  if (!parsed) return '-';
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

export function formatMiktarWithBirim(miktar, takipSekli) {
  const birim = normalizeTakipSekli(takipSekli);
  const num = toSafeNumber(miktar);
  const safeNum = num === null ? 0 : roundAmount(num);
  const decimals = birim === 'adet' && Number.isInteger(safeNum) ? 0 : 2;
  return `${formatNumber(safeNum, decimals)} ${birim}`;
}

export function formatNetBakiye(netBakiye, tur) {
  const num = toSafeNumber(netBakiye);
  const safeNum = num === null ? 0 : roundAmount(num);
  const takipSekli =
    typeof tur === 'string'
      ? normalizeTakipSekli(tur)
      : normalizeTakipSekli(tur && tur.takipSekli ? tur.takipSekli : 'gram');
  const decimals = takipSekli === 'adet' && Number.isInteger(safeNum) ? 0 : 2;

  if (safeNum > 0) {
    return `+${formatNumber(safeNum, decimals)} ${takipSekli} (Alacaklı)`;
  }
  if (safeNum < 0) {
    return `-${formatNumber(Math.abs(safeNum), decimals)} ${takipSekli} (Borçlu)`;
  }
  return `${formatNumber(0, decimals)} ${takipSekli} (Dengede)`;
}

export function calculateMusteriEmanetToplami(emanetler, musteriId) {
  const list = Array.isArray(emanetler) ? emanetler : [];
  if (!musteriId) return {};

  const sums = {};
  for (const item of list) {
    if (!item || item.musteriId !== musteriId || !item.turId) continue;
    const miktar = toPositiveAmount(item.miktar);
    if (miktar === null) continue;

    if (item.islemTipi === 'emanet-birak') {
      sums[item.turId] = (sums[item.turId] || 0) + miktar;
    } else if (item.islemTipi === 'emanet-al') {
      sums[item.turId] = (sums[item.turId] || 0) - miktar;
    }
  }

  const result = {};
  for (const [turId, total] of Object.entries(sums)) {
    result[turId] = Math.max(0, roundAmount(total));
  }
  return result;
}

export function calculateMusteriBorcToplami(borclar, musteriId) {
  const list = Array.isArray(borclar) ? borclar : [];
  if (!musteriId) return {};

  const sums = {};
  for (const item of list) {
    if (!item || item.musteriId !== musteriId || !item.turId) continue;
    const miktar = toPositiveAmount(item.miktar);
    if (miktar === null) continue;

    if (item.islemTipi === 'borc-ver') {
      sums[item.turId] = (sums[item.turId] || 0) + miktar;
    } else if (item.islemTipi === 'borc-ode') {
      sums[item.turId] = (sums[item.turId] || 0) - miktar;
    }
  }

  const result = {};
  for (const [turId, total] of Object.entries(sums)) {
    result[turId] = Math.max(0, roundAmount(total));
  }
  return result;
}

export function calculateNetBakiye(emanetler, borclar, musteriId = null) {
  const emanetList = Array.isArray(emanetler) ? emanetler : [];
  const borcList = Array.isArray(borclar) ? borclar : [];
  const sums = {};

  for (const item of emanetList) {
    if (!item || !item.turId) continue;
    if (musteriId !== null && item.musteriId !== musteriId) continue;
    const miktar = toPositiveAmount(item.miktar);
    if (miktar === null) continue;

    if (item.islemTipi === 'emanet-birak') {
      sums[item.turId] = (sums[item.turId] || 0) + miktar;
    } else if (item.islemTipi === 'emanet-al') {
      sums[item.turId] = (sums[item.turId] || 0) - miktar;
    }
  }

  for (const item of borcList) {
    if (!item || !item.turId) continue;
    if (musteriId !== null && item.musteriId !== musteriId) continue;
    const miktar = toPositiveAmount(item.miktar);
    if (miktar === null) continue;

    if (item.islemTipi === 'borc-ver') {
      sums[item.turId] = (sums[item.turId] || 0) - miktar;
    } else if (item.islemTipi === 'borc-ode') {
      sums[item.turId] = (sums[item.turId] || 0) + miktar;
    }
  }

  const result = {};
  for (const [turId, total] of Object.entries(sums)) {
    result[turId] = roundAmount(total);
  }
  return result;
}

export function getMusteriNetBakiyeDurumu(emanetler, borclar, musteriId) {
  const netBakiyeler = calculateNetBakiye(emanetler, borclar, musteriId);
  const alacakliTurler = [];
  const borcluTurler = [];

  for (const [turId, miktar] of Object.entries(netBakiyeler)) {
    if (miktar > 0) {
      alacakliTurler.push({ turId, miktar });
    } else if (miktar < 0) {
      borcluTurler.push({ turId, miktar });
    }
  }

  let durum = 'dengede';
  let genelDurum = 'Dengede';
  if (alacakliTurler.length > 0 && borcluTurler.length > 0) {
    durum = 'karma';
    genelDurum = 'Alacaklı & Borçlu';
  } else if (alacakliTurler.length > 0) {
    durum = 'alacakli';
    genelDurum = 'Alacaklı';
  } else if (borcluTurler.length > 0) {
    durum = 'borclu';
    genelDurum = 'Borçlu';
  }

  return {
    netBakiyeler,
    alacakliTurler,
    borcluTurler,
    durum,
    genelDurum,
  };
}

export function calculateGenelEmanetToplami(emanetler) {
  const list = Array.isArray(emanetler) ? emanetler : [];
  const sums = {};

  for (const item of list) {
    if (!item || !item.turId) continue;
    const miktar = toPositiveAmount(item.miktar);
    if (miktar === null) continue;

    if (item.islemTipi === 'emanet-birak') {
      sums[item.turId] = (sums[item.turId] || 0) + miktar;
    } else if (item.islemTipi === 'emanet-al') {
      sums[item.turId] = (sums[item.turId] || 0) - miktar;
    }
  }

  const result = {};
  for (const [turId, total] of Object.entries(sums)) {
    result[turId] = Math.max(0, roundAmount(total));
  }
  return result;
}

export function calculateGenelBorcToplami(borclar) {
  const list = Array.isArray(borclar) ? borclar : [];
  const sums = {};

  for (const item of list) {
    if (!item || !item.turId) continue;
    const miktar = toPositiveAmount(item.miktar);
    if (miktar === null) continue;

    if (item.islemTipi === 'borc-ver') {
      sums[item.turId] = (sums[item.turId] || 0) + miktar;
    } else if (item.islemTipi === 'borc-ode') {
      sums[item.turId] = (sums[item.turId] || 0) - miktar;
    }
  }

  const result = {};
  for (const [turId, total] of Object.entries(sums)) {
    result[turId] = Math.max(0, roundAmount(total));
  }
  return result;
}

export function calculateMusteriBakiye(emanetler, borclar, musteriId) {
  return {
    emanet: calculateMusteriEmanetToplami(emanetler, musteriId),
    borc: calculateMusteriBorcToplami(borclar, musteriId),
    net: calculateNetBakiye(emanetler, borclar, musteriId),
    durum: getMusteriNetBakiyeDurumu(emanetler, borclar, musteriId),
  };
}

export function calculateGenelNetBakiye(emanetler, borclar, musteriler) {
  const customerList = Array.isArray(musteriler) ? musteriler : [];
  const sums = {};

  for (const musteri of customerList) {
    if (!musteri || !musteri.id) continue;
    const customerNet = calculateNetBakiye(emanetler, borclar, musteri.id);
    for (const [turId, miktar] of Object.entries(customerNet)) {
      sums[turId] = (sums[turId] || 0) + miktar;
    }
  }

  const result = {};
  for (const [turId, total] of Object.entries(sums)) {
    result[turId] = roundAmount(total);
  }
  return result;
}
