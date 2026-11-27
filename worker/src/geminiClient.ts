import type { EmanetType, ParsedKatipIntent } from './types';
import type { FetchLike } from './rtdbRestClient';

export const DEFAULT_GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export class GeminiClientError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'GeminiClientError';
    this.statusCode = statusCode;
  }
}

const KATIP_INTENT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['intent'],
  properties: {
    intent: {
      type: 'STRING',
      enum: [
        'query_customer_balance',
        'query_customer_transactions',
        'query_date_transactions',
        'query_type_balance',
        'query_debt_report',
        'statement_request',
        'mutate_emanet',
        'mutate_debt',
        'mutate_customer_add',
        'mutate_type_add',
      ],
    },
    customerQuery: { type: 'STRING' },
    typeQuery: { type: 'STRING' },
    emanetIslemTipi: { type: 'STRING', enum: ['emanet-birak', 'emanet-al'] },
    borcIslemTipi: { type: 'STRING', enum: ['borc-ver', 'borc-ode'] },
    amount: { type: 'NUMBER' },
    note: { type: 'STRING' },
    limit: { type: 'INTEGER' },
    dateFilter: {
      type: 'OBJECT',
      properties: {
        preset: {
          type: 'STRING',
          enum: ['today', 'this_week', 'this_month', 'all', 'custom'],
        },
        from: { type: 'STRING' },
        to: { type: 'STRING' },
      },
    },
    newCustomer: {
      type: 'OBJECT',
      properties: {
        ad: { type: 'STRING' },
        soyad: { type: 'STRING' },
        telefon: { type: 'STRING' },
        email: { type: 'STRING' },
        adres: { type: 'STRING' },
        not: { type: 'STRING' },
      },
    },
    newType: {
      type: 'OBJECT',
      properties: {
        isim: { type: 'STRING' },
        takipSekli: { type: 'STRING', enum: ['gram', 'adet', 'TL'] },
        sembol: { type: 'STRING' },
        renk: { type: 'STRING' },
        aciklama: { type: 'STRING' },
      },
    },
  },
};

export interface ParseIntentWithGeminiParams {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  userMessage: string;
  activeTypes: Array<Pick<EmanetType, 'isim' | 'takipSekli' | 'sembol'>>;
  nowIso?: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}

/**
 * Modular server-side Gemini intent extractor.
 * Privacy rule: NEVER sends customer balances or transaction ledger data to Gemini —
 * sends only the user's Turkish prompt and active type catalog names/units.
 */
export async function parseKatipIntentWithGemini(
  params: ParseIntentWithGeminiParams,
): Promise<ParsedKatipIntent> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new GeminiClientError('GEMINI_API_KEY sunucu sırrı yapılandırılmamış.', 500);
  }

  const message = params.userMessage.trim();
  if (!message) {
    throw new GeminiClientError('Komut metni boş olamaz.', 400);
  }

  const model = (params.model || DEFAULT_GEMINI_MODEL).trim();
  const baseUrl = (params.baseUrl || DEFAULT_GEMINI_API_BASE_URL).trim().replace(/\/+$/g, '');
  const fetchFn = params.fetchFn ?? fetch;
  const nowIso = params.nowIso ?? new Date().toISOString();

  const typesSummary =
    params.activeTypes.length > 0
      ? params.activeTypes.map((t) => `${t.isim} (${t.takipSekli}, ${t.sembol})`).join('; ')
      : 'Henüz tanımlı tür yok';

  const systemInstruction = [
    'Sen KÂTİP isimli Türkçe kuyumcu emanet ve borç defteri asistanının niyet çıkarım modülüsün.',
    'Görevin yalnızca kullanıcının Türkçe cümlesini yapılandırılmış JSON niyet nesnesine dönüştürmektir.',
    'Asla bakiye hesaplama veya uydurma değer ekleme.',
    `Bugünün tarihi (ISO): ${nowIso}`,
    `Aktif emanet/borç türleri: ${typesSummary}`,
    'Emanet bırakma/ekleme için intent="mutate_emanet", emanetIslemTipi="emanet-birak" kullan.',
    'Emanet iade/geri alma için intent="mutate_emanet", emanetIslemTipi="emanet-al" kullan.',
    'Borç verme için intent="mutate_debt", borcIslemTipi="borc-ver" kullan.',
    'Borç ödeme/tahsilat için intent="mutate_debt", borcIslemTipi="borc-ode" kullan.',
    'Hesap ekstresi / PDF raporu istekleri için intent="statement_request" kullan.',
    'Yeni müşteri ekleme için intent="mutate_customer_add" ve newCustomer alanlarını doldur.',
    'Yeni altın/emanet türü oluşturma için intent="mutate_type_add" ve newType (isim, takipSekli: gram|adet|TL) alanlarını doldur; takipSekli belirtilmemişse altın türlerinde varsayılan "gram" kullan.',
    'Bir müşterinin toplam emanet veya borç bakiyesi sorulduğunda intent="query_customer_balance" ve customerQuery doldur.',
  ].join('\n');

  const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      'User-Agent': 'aistudio-build',
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: message }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: KATIP_INTENT_RESPONSE_SCHEMA,
      },
    }),
    signal: params.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new GeminiClientError(
      `Gemini API isteği başarısız (${response.status}): ${errText}`,
      response.status === 429 ? 429 : 502,
    );
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new GeminiClientError('Gemini API geçerli JSON yanıtı döndürmedi.', 502);
  }

  let parsed: ParsedKatipIntent;
  try {
    parsed = JSON.parse(rawText) as ParsedKatipIntent;
  } catch {
    throw new GeminiClientError('Gemini JSON yanıtı ayrıştırılamadı.', 502);
  }

  if (!parsed || typeof parsed.intent !== 'string') {
    throw new GeminiClientError('Gemini yanıtında niyet (intent) alanı eksik.', 502);
  }

  return parsed;
}
