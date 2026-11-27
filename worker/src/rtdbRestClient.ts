import {
  sanitizeCustomerRecord,
  sanitizeDebtRecord,
  sanitizeEmanetRecord,
  sanitizeEmanetTypeRecord,
  toIsoStringSafe,
} from '../../src/lib/validators';
import type {
  Customer,
  DebtRecord,
  EmanetRecord,
  EmanetType,
  LedgerSnapshot,
  RtdbAdapter,
  TrashRecord,
} from './types';

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class RtdbRestError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'RtdbRestError';
    this.statusCode = statusCode;
  }
}

export class FirebaseRtdbRestClient implements RtdbAdapter {
  private readonly databaseUrl: string;
  private readonly fetchFn: FetchLike;

  constructor(databaseUrl: string, fetchFn?: FetchLike) {
    const cleanUrl = databaseUrl.trim().replace(/\/+$/g, '');
    if (!cleanUrl) {
      throw new Error('FIREBASE_DATABASE_URL yapılandırılmamış.');
    }
    this.databaseUrl = cleanUrl;
    this.fetchFn = fetchFn ?? ((input, init) => fetch(input, init));
  }

  private buildUrl(path: string, authToken: string): string {
    const cleanPath = path.replace(/^\/+/g, '');
    return `${this.databaseUrl}/${cleanPath}.json?auth=${encodeURIComponent(authToken)}`;
  }

  private async requestJson<T>(
    method: 'GET' | 'PUT' | 'PATCH',
    path: string,
    authToken: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const url = this.buildUrl(path, authToken);
    const response = await this.fetchFn(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new RtdbRestError(
        `Firebase RTDB ${method} ${path} başarısız (${response.status}): ${text}`,
        response.status,
      );
    }

    const text = await response.text();
    if (!text) return null as T;
    return JSON.parse(text) as T;
  }

  public async fetchSnapshot(
    uid: string,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<LedgerSnapshot> {
    const [rawCustomers, rawEmanets, rawDebts, rawTypes, rawTrash] = await Promise.all([
      this.requestJson<Record<string, Record<string, unknown>> | null>(
        'GET',
        `users/${uid}/customers`,
        authToken,
        undefined,
        signal,
      ),
      this.requestJson<Record<string, Record<string, unknown>> | null>(
        'GET',
        `users/${uid}/emanets`,
        authToken,
        undefined,
        signal,
      ),
      this.requestJson<Record<string, Record<string, unknown>> | null>(
        'GET',
        `users/${uid}/debts`,
        authToken,
        undefined,
        signal,
      ),
      this.requestJson<Record<string, Record<string, unknown>> | null>(
        'GET',
        `users/${uid}/emanetTypes`,
        authToken,
        undefined,
        signal,
      ),
      this.requestJson<Record<string, Record<string, unknown>> | null>(
        'GET',
        `users/${uid}/trash`,
        authToken,
        undefined,
        signal,
      ),
    ]);

    const customers: Customer[] = [];
    if (rawCustomers && typeof rawCustomers === 'object') {
      let fallbackSira = 1;
      for (const [key, raw] of Object.entries(rawCustomers)) {
        if (!raw || typeof raw !== 'object') continue;
        const c = sanitizeCustomerRecord(key, raw, fallbackSira);
        customers.push(c);
        fallbackSira = Math.max(fallbackSira + 1, c.sira + 1);
      }
      customers.sort((a, b) => a.sira - b.sira);
    }

    const emanets: EmanetRecord[] = [];
    if (rawEmanets && typeof rawEmanets === 'object') {
      for (const [key, raw] of Object.entries(rawEmanets)) {
        if (!raw || typeof raw !== 'object') continue;
        const clean = sanitizeEmanetRecord(key, raw);
        if (clean) emanets.push(clean);
      }
    }

    const debts: DebtRecord[] = [];
    if (rawDebts && typeof rawDebts === 'object') {
      for (const [key, raw] of Object.entries(rawDebts)) {
        if (!raw || typeof raw !== 'object') continue;
        const clean = sanitizeDebtRecord(key, raw);
        if (clean) debts.push(clean);
      }
    }

    const emanetTypes: EmanetType[] = [];
    if (rawTypes && typeof rawTypes === 'object') {
      for (const [key, raw] of Object.entries(rawTypes)) {
        if (!raw || typeof raw !== 'object') continue;
        emanetTypes.push(sanitizeEmanetTypeRecord(key, raw));
      }
      emanetTypes.sort((a, b) => a.isim.localeCompare(b.isim, 'tr-TR'));
    }

    const trash: TrashRecord[] = [];
    if (rawTrash && typeof rawTrash === 'object') {
      for (const [key, raw] of Object.entries(rawTrash)) {
        if (!raw || typeof raw !== 'object') continue;
        const type = raw.type;
        if (
          type !== 'customer' &&
          type !== 'emanet' &&
          type !== 'debt' &&
          type !== 'emanetType'
        ) {
          continue;
        }
        trash.push({
          id: typeof raw.id === 'string' && raw.id ? raw.id : key,
          originalId: typeof raw.originalId === 'string' ? raw.originalId : key,
          type,
          data:
            raw.data && typeof raw.data === 'object'
              ? (raw.data as Record<string, unknown>)
              : {},
          relatedTrashIds: Array.isArray(raw.relatedTrashIds)
            ? raw.relatedTrashIds.filter((x): x is string => typeof x === 'string')
            : undefined,
          relatedSummary:
            raw.relatedSummary && typeof raw.relatedSummary === 'object'
              ? (raw.relatedSummary as { emanets: number; debts: number })
              : undefined,
          parentCustomerId:
            typeof raw.parentCustomerId === 'string' ? raw.parentCustomerId : undefined,
          deletedAt: toIsoStringSafe(raw.deletedAt),
          expiresAt: toIsoStringSafe(raw.expiresAt),
        });
      }
    }

    return { customers, emanets, debts, emanetTypes, trash };
  }

  public async getRecord<T = Record<string, unknown>>(
    uid: string,
    collection: string,
    recordId: string,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<T | null> {
    return this.requestJson<T | null>(
      'GET',
      `users/${uid}/${collection}/${recordId}`,
      authToken,
      undefined,
      signal,
    );
  }

  public async putRecord(
    uid: string,
    collection: string,
    recordId: string,
    data: unknown,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.requestJson(
      'PUT',
      `users/${uid}/${collection}/${recordId}`,
      authToken,
      data,
      signal,
    );
  }

  public async patchUserPaths(
    uid: string,
    updates: Record<string, unknown>,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.requestJson('PATCH', `users/${uid}`, authToken, updates, signal);
  }

  public async revokeRecordId(
    uid: string,
    recordId: string,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.requestJson(
      'PUT',
      `users/${uid}/katipRevoked/${recordId}`,
      authToken,
      true,
      signal,
    );
  }

  public async writeAuditLog(
    uid: string,
    actionId: string,
    logEntry: Record<string, unknown>,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.requestJson(
      'PUT',
      `users/${uid}/katipLogs/${actionId}`,
      authToken,
      logEntry,
      signal,
    );
  }

  /**
   * Non-mutating read probe to verify RTDB endpoint reachability & security rule enforcement
   * without touching any live customer data.
   */
  public async probeSecurityRulesEnforced(signal?: AbortSignal): Promise<{
    reachable: boolean;
    status: number;
  }> {
    const response = await this.fetchFn(
      `${this.databaseUrl}/users/__katip_readonly_probe__.json`,
      { method: 'GET', signal },
    );
    return {
      reachable: response.status === 401 || response.status === 403 || response.ok,
      status: response.status,
    };
  }
}
