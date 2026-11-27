import {
  calculateGenelBorcToplami,
  calculateGenelEmanetToplami,
  calculateMusteriBorcToplami,
  calculateMusteriEmanetToplami,
  calculateNetBakiye,
  formatDate,
  formatDateTime,
  formatMiktarWithBirim,
  formatNumber,
  getMusteriNetBakiyeDurumu,
  getShortBirim,
  parseSafeDate,
} from './calculations';
import { getTypeMap } from './export';
import type { Customer, DebtRecord, EmanetRecord, EmanetType } from '../types';

export function escapeHtml(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getBasePrintStyles(): string {
  return `
    * { box-sizing: border-box; }
    body {
      font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, sans-serif;
      color: #1A1917;
      background: #FAF8F4;
      margin: 0;
      padding: 24px;
      line-height: 1.5;
    }
    .sheet {
      max-width: 960px;
      margin: 0 auto;
      background: #FFFFFF;
      border: 1px solid #E5DFD3;
      padding: 32px;
    }
    .toolbar {
      max-width: 960px;
      margin: 0 auto 16px auto;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .btn {
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      padding: 9px 16px;
      border-radius: 6px;
      cursor: pointer;
      border: 1px solid #D5CEC0;
      background: #FFFFFF;
      color: #1A1917;
    }
    .btn-primary {
      background: #1A1917;
      color: #FAF8F4;
      border-color: #1A1917;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #1A1917;
      padding-bottom: 16px;
      margin-bottom: 24px;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #8B6924;
      font-weight: 700;
      margin-bottom: 4px;
    }
    h1 {
      font-size: 22px;
      margin: 0;
      color: #1A1917;
    }
    .meta {
      font-size: 12px;
      color: #6B665D;
      text-align: right;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }
    .stat-box {
      border: 1px solid #E5DFD3;
      background: #FAF8F4;
      padding: 12px 14px;
    }
    .stat-label {
      font-size: 11px;
      color: #6B665D;
      margin-bottom: 4px;
    }
    .stat-val {
      font-size: 18px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    h2 {
      font-size: 15px;
      margin: 24px 0 10px 0;
      padding-bottom: 6px;
      border-bottom: 1px solid #E5DFD3;
      color: #1A1917;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
      margin-bottom: 16px;
    }
    th {
      text-align: left;
      font-weight: 600;
      color: #6B665D;
      border-bottom: 1px solid #D5CEC0;
      padding: 8px 10px;
      background: #FAF8F4;
    }
    td {
      padding: 8px 10px;
      border-bottom: 1px solid #EFEAE0;
      vertical-align: top;
    }
    .num {
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .pos { color: #15803D; font-weight: 600; }
    .neg { color: #B91C1C; font-weight: 600; }
    .muted { color: #6B665D; }
    .empty {
      padding: 14px;
      border: 1px dashed #D5CEC0;
      color: #6B665D;
      font-size: 13px;
    }
    @media (max-width: 640px) {
      body { padding: 12px; }
      .sheet { padding: 16px; }
      table { font-size: 11.5px; }
      th, td { padding: 6px; }
    }
    @media print {
      body { background: #FFFFFF; padding: 0; }
      .toolbar { display: none !important; }
      .sheet { border: none; padding: 0; max-width: 100%; }
    }
  `;
}

function openHtmlReportWindow(title: string, bodyHtml: string): { ok: boolean; error?: string } {
  const win = window.open('', '_blank');
  if (!win) {
    return {
      ok: false,
      error: 'Rapor penceresi tarayıcı tarafından engellendi. Lütfen açılır pencerelere izin verin.',
    };
  }

  const html = `<!doctype html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>${getBasePrintStyles()}</style>
</head>
<body>
  <div class="toolbar">
    <button class="btn btn-primary" onclick="window.print()">Yazdır / PDF Olarak Kaydet</button>
    <button class="btn" onclick="window.close()">Kapat</button>
  </div>
  <main class="sheet">
    ${bodyHtml}
  </main>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return { ok: true };
}

export function openGeneralReportPrint(params: {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  archivedTypes?: EmanetType[];
}): { ok: boolean; error?: string } {
  const { customers, emanets, debts, emanetTypes, archivedTypes = [] } = params;
  const typeMap = getTypeMap(emanetTypes, archivedTypes);
  const genelEmanet = calculateGenelEmanetToplami(emanets);
  const genelBorc = calculateGenelBorcToplami(debts);

  const emanetSummaryRows = Object.entries(genelEmanet)
    .filter(([, v]) => v > 0)
    .map(([turId, val]) => {
      const t = typeMap.get(turId);
      return `<tr>
        <td>${escapeHtml(t ? t.isim : 'Silinmiş Tür')}</td>
        <td class="num pos">${escapeHtml(formatMiktarWithBirim(val, t?.takipSekli || 'gram'))}</td>
      </tr>`;
    })
    .join('');

  const borcSummaryRows = Object.entries(genelBorc)
    .filter(([, v]) => v > 0)
    .map(([turId, val]) => {
      const t = typeMap.get(turId);
      return `<tr>
        <td>${escapeHtml(t ? t.isim : 'Silinmiş Tür')}</td>
        <td class="num neg">${escapeHtml(formatMiktarWithBirim(val, t?.takipSekli || 'gram'))}</td>
      </tr>`;
    })
    .join('');

  const customerRows = [...customers]
    .sort((a, b) => a.sira - b.sira)
    .map((c) => {
      const durum = getMusteriNetBakiyeDurumu(emanets, debts, c.id);
      const cls =
        durum.durum === 'alacakli'
          ? 'pos'
          : durum.durum === 'borclu' || durum.durum === 'karma'
            ? 'neg'
            : 'muted';
      return `<tr>
        <td class="num">#${escapeHtml(c.sira)}</td>
        <td><strong>${escapeHtml(`${c.ad} ${c.soyad}`.trim())}</strong></td>
        <td>${escapeHtml(c.telefon || '-')}</td>
        <td class="${cls}">${escapeHtml(durum.genelDurum)}</td>
        <td>${escapeHtml(c.not || '-')}</td>
      </tr>`;
    })
    .join('');

  const nowStr = formatDateTime(new Date().toISOString());

  const body = `
    <div class="header">
      <div>
        <div class="brand">Emanet Defteri</div>
        <h1>Genel İşletme Raporu</h1>
      </div>
      <div class="meta">
        <div>Rapor Tarihi: ${escapeHtml(nowStr)}</div>
        <div>Kayıtlı Müşteri: ${escapeHtml(customers.length)}</div>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-box">
        <div class="stat-label">Toplam Müşteri</div>
        <div class="stat-val">${escapeHtml(customers.length)}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Tanımlı Tür</div>
        <div class="stat-val">${escapeHtml(emanetTypes.length)}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Emanet İşlemi</div>
        <div class="stat-val">${escapeHtml(emanets.length)}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Borç İşlemi</div>
        <div class="stat-val">${escapeHtml(debts.length)}</div>
      </div>
    </div>

    <h2>Tür Bazında Toplam Emanet Bakiyeleri</h2>
    ${
      emanetSummaryRows
        ? `<table><thead><tr><th>Tür</th><th class="num">Toplam Emanet</th></tr></thead><tbody>${emanetSummaryRows}</tbody></table>`
        : `<div class="empty">Aktif emanet bakiyesi bulunmamaktadır.</div>`
    }

    <h2>Tür Bazında Toplam Borç Bakiyeleri</h2>
    ${
      borcSummaryRows
        ? `<table><thead><tr><th>Tür</th><th class="num">Toplam Borç</th></tr></thead><tbody>${borcSummaryRows}</tbody></table>`
        : `<div class="empty">Aktif borç bakiyesi bulunmamaktadır.</div>`
    }

    <h2>Müşteri Listesi</h2>
    ${
      customerRows
        ? `<table><thead><tr><th class="num">Sıra</th><th>Ad Soyad</th><th>Telefon</th><th>Net Durum</th><th>Not</th></tr></thead><tbody>${customerRows}</tbody></table>`
        : `<div class="empty">Henüz kayıtlı müşteri bulunmamaktadır.</div>`
    }
  `;

  return openHtmlReportWindow('Genel İşletme Raporu — Emanet Defteri', body);
}

export function openCustomerReportPrint(params: {
  customer: Customer;
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  archivedTypes?: EmanetType[];
}): { ok: boolean; error?: string } {
  const { customer, emanets, debts, emanetTypes, archivedTypes = [] } = params;
  const typeMap = getTypeMap(emanetTypes, archivedTypes);

  const custEmanets = emanets
    .filter((e) => e.musteriId === customer.id)
    .sort((a, b) => (parseSafeDate(b.tarih)?.getTime() ?? 0) - (parseSafeDate(a.tarih)?.getTime() ?? 0));

  const custDebts = debts
    .filter((d) => d.musteriId === customer.id)
    .sort((a, b) => (parseSafeDate(b.tarih)?.getTime() ?? 0) - (parseSafeDate(a.tarih)?.getTime() ?? 0));

  const emanetTotals = calculateMusteriEmanetToplami(emanets, customer.id);
  const borcTotals = calculateMusteriBorcToplami(debts, customer.id);
  const netTotals = calculateNetBakiye(emanets, debts, customer.id);

  const balanceRows = Array.from(
    new Set([...Object.keys(emanetTotals), ...Object.keys(borcTotals), ...Object.keys(netTotals)]),
  )
    .map((turId) => {
      const tur = typeMap.get(turId);
      const birim = tur?.takipSekli || 'gram';
      const em = emanetTotals[turId] || 0;
      const bo = borcTotals[turId] || 0;
      const net = netTotals[turId] || 0;
      if (em === 0 && bo === 0 && net === 0) return '';
      const netCls = net > 0 ? 'pos' : net < 0 ? 'neg' : 'muted';
      const netLabel = net > 0 ? 'Alacaklı' : net < 0 ? 'Borçlu' : 'Dengede';
      return `<tr>
        <td><strong>${escapeHtml(tur ? tur.isim : 'Silinmiş Tür')}</strong></td>
        <td class="num pos">${escapeHtml(formatMiktarWithBirim(em, birim))}</td>
        <td class="num neg">${escapeHtml(formatMiktarWithBirim(bo, birim))}</td>
        <td class="num ${netCls}">${net > 0 ? '+' : net < 0 ? '-' : ''}${escapeHtml(formatNumber(Math.abs(net), birim === 'adet' && Number.isInteger(net) ? 0 : 2))} ${escapeHtml(getShortBirim(birim))} (${escapeHtml(netLabel)})</td>
      </tr>`;
    })
    .filter(Boolean)
    .join('');

  const emanetRows = custEmanets
    .map((e) => {
      const tur = typeMap.get(e.turId);
      const isAdd = e.islemTipi === 'emanet-birak';
      return `<tr>
        <td>${escapeHtml(formatDate(e.tarih))}</td>
        <td>${escapeHtml(formatDateTime(e.tarih).split(' ')[1] || '-')}</td>
        <td class="${isAdd ? 'pos' : 'muted'}">${escapeHtml(isAdd ? 'Emanet Bırak' : 'Emanet İade')}</td>
        <td>${escapeHtml(tur ? tur.isim : 'Silinmiş Tür')}</td>
        <td class="num">${escapeHtml(formatMiktarWithBirim(e.miktar, tur?.takipSekli || 'gram'))}</td>
        <td>${escapeHtml(e.aciklama || '-')}</td>
      </tr>`;
    })
    .join('');

  const debtRows = custDebts
    .map((d) => {
      const tur = typeMap.get(d.turId);
      const isDebt = d.islemTipi === 'borc-ver';
      return `<tr>
        <td>${escapeHtml(formatDate(d.tarih))}</td>
        <td>${escapeHtml(formatDateTime(d.tarih).split(' ')[1] || '-')}</td>
        <td class="${isDebt ? 'neg' : 'pos'}">${escapeHtml(isDebt ? 'Borç Ver' : 'Borç Öde')}</td>
        <td>${escapeHtml(tur ? tur.isim : 'Silinmiş Tür')}</td>
        <td class="num">${escapeHtml(formatMiktarWithBirim(d.miktar, tur?.takipSekli || 'gram'))}</td>
        <td>${escapeHtml(d.aciklama || '-')}</td>
      </tr>`;
    })
    .join('');

  const fullName = `${customer.ad} ${customer.soyad}`.trim();

  const body = `
    <div class="header">
      <div>
        <div class="brand">Emanet Defteri · Müşteri Detay Raporu</div>
        <h1>#${escapeHtml(customer.sira)} — ${escapeHtml(fullName)}</h1>
      </div>
      <div class="meta">
        <div>Rapor Tarihi: ${escapeHtml(formatDateTime(new Date().toISOString()))}</div>
        <div>Kayıt Tarihi: ${escapeHtml(formatDate(customer.createdAt))}</div>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-box">
        <div class="stat-label">Telefon</div>
        <div style="font-size:14px;font-weight:600">${escapeHtml(customer.telefon || '-')}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">E-posta</div>
        <div style="font-size:14px;font-weight:600">${escapeHtml(customer.email || '-')}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Adres</div>
        <div style="font-size:13px">${escapeHtml(customer.adres || '-')}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Not</div>
        <div style="font-size:13px">${escapeHtml(customer.not || '-')}</div>
      </div>
    </div>

    <h2>Güncel Emanet, Borç ve Net Bakiye Özeti</h2>
    ${
      balanceRows
        ? `<table>
            <thead><tr><th>Tür</th><th class="num">Emanet Bakiyesi</th><th class="num">Borç Bakiyesi</th><th class="num">Net Bakiye</th></tr></thead>
            <tbody>${balanceRows}</tbody>
          </table>`
        : `<div class="empty">Bu müşteriye ait aktif bakiye bulunmamaktadır.</div>`
    }

    <h2>Emanet Hareketleri (${escapeHtml(custEmanets.length)})</h2>
    ${
      emanetRows
        ? `<table>
            <thead><tr><th>Tarih</th><th>Saat</th><th>İşlem</th><th>Tür</th><th class="num">Miktar</th><th>Açıklama</th></tr></thead>
            <tbody>${emanetRows}</tbody>
          </table>`
        : `<div class="empty">Emanet hareketi bulunmamaktadır.</div>`
    }

    <h2>Borç Hareketleri (${escapeHtml(custDebts.length)})</h2>
    ${
      debtRows
        ? `<table>
            <thead><tr><th>Tarih</th><th>Saat</th><th>İşlem</th><th>Tür</th><th class="num">Miktar</th><th>Açıklama</th></tr></thead>
            <tbody>${debtRows}</tbody>
          </table>`
        : `<div class="empty">Borç hareketi bulunmamaktadır.</div>`
    }
  `;

  return openHtmlReportWindow(`${fullName} — Müşteri Raporu`, body);
}
