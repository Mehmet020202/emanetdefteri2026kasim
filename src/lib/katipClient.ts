import type {
  AppSettings,
  BorcIslemTipi,
  Customer,
  DebtRecord,
  EmanetIslemTipi,
  EmanetRecord,
  EmanetType,
  TakipSekli,
} from '../types';
import { auth } from './firebase';

export type LedgerCommand =
  | {
      kind: 'customer_save';
      clientMutationId: string;
      mode: 'create' | 'update';
      customer: {
        id?: string;
        ad: string;
        soyad: string;
        telefon?: string;
        email?: string;
        adres?: string;
        not?: string;
        createdAt?: string;
      };
    }
  | {
      kind: 'customer_delete';
      clientMutationId: string;
      customerId: string;
    }
  | {
      kind: 'emanet_save';
      clientMutationId: string;
      mode: 'create' | 'update';
      record: {
        id?: string;
        musteriId: string;
        turId: string;
        islemTipi: EmanetIslemTipi;
        miktar: number;
        aciklama?: string;
        tarih?: string;
        createdAt?: string;
      };
    }
  | {
      kind: 'emanet_delete';
      clientMutationId: string;
      recordId: string;
    }
  | {
      kind: 'debt_save';
      clientMutationId: string;
      mode: 'create' | 'update';
      record: {
        id?: string;
        musteriId: string;
        turId: string;
        islemTipi: BorcIslemTipi;
        miktar: number;
        aciklama?: string;
        tarih?: string;
        createdAt?: string;
      };
    }
  | {
      kind: 'debt_delete';
      clientMutationId: string;
      recordId: string;
    }
  | {
      kind: 'type_save';
      clientMutationId: string;
      mode: 'create' | 'update';
      emanetType: {
        id?: string;
        isim: string;
        takipSekli: 'gram' | 'adet' | 'TL';
        sembol: string;
        renk: string;
        aciklama?: string;
        createdAt?: string;
      };
    }
  | {
      kind: 'type_delete';
      clientMutationId: string;
      typeId: string;
    }
  | {
      kind: 'trash_restore';
      clientMutationId: string;
      trashId: string;
    }
  | {
      kind: 'trash_delete_permanent';
      clientMutationId: string;
      trashIds: string[];
    }
  | {
      kind: 'trash_empty';
      clientMutationId: string;
    }
  | {
      kind: 'settings_save';
      clientMutationId: string;
      settings: Partial<AppSettings>;
    }
  | {
      kind: 'backup_import';
      clientMutationId: string;
      payload: {
        customers: Record<string, Customer>;
        emanets: Record<string, EmanetRecord>;
        debts: Record<string, DebtRecord>;
        emanetTypes: Record<string, EmanetType>;
        settings: AppSettings;
      };
    };

export interface LedgerCommandResult<TData = unknown> {
  ok: boolean;
  idempotentReplay?: boolean;
  status: 'completed' | 'rejected' | 'aborted_revoked' | 'barrier_blocked';
  message: string;
  recordId?: string;
  epoch?: number;
  data?: TData;
}

export interface KatipStatementRow {
  id: string;
  tarih: string;
  kategori: 'emanet' | 'borc';
  islemTipi: string;
  turId: string;
  turIsmi: string;
  takipSekli: TakipSekli;
  miktar: number;
  aciklama: string;
}

export interface KatipStatementPayload {
  customer: Customer;
  generatedAt: string;
  dateFilter?: {
    preset?: string;
    from?: string;
    to?: string;
  };
  balancesByType: Array<{
    turId: string;
    turIsmi: string;
    takipSekli: TakipSekli;
    emanet: number;
    borc: number;
    net: number;
  }>;
  rows: KatipStatementRow[];
}

export interface KatipApiResponse {
  ok: boolean;
  kind:
    | 'query_result'
    | 'needs_confirmation'
    | 'clarification_needed'
    | 'validation_error'
    | 'completed'
    | 'cancelled'
    | 'error';
  message: string;
  actionId?: string;
  summary?: string;
  details?: {
    operationType?: string;
    expiresAt?: number;
    status?: string;
    recordId?: string;
    idempotentReplay?: boolean;
    epoch?: number;
    statementPayload?: KatipStatementPayload;
    [key: string]: unknown;
  };
}

export interface KatipClientOptions {
  baseUrl?: string;
  getIdToken?: () => Promise<string>;
  fetchFn?: typeof fetch;
}

export class KatipClientError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'KatipClientError';
    this.statusCode = statusCode;
  }
}

export function getWorkerBaseUrl(explicitBaseUrl?: string): string {
  const fromArg = typeof explicitBaseUrl === 'string' ? explicitBaseUrl : undefined;
  const fromEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_KATIP_WORKER_URL as string | undefined)
      : undefined;
  return (fromArg ?? fromEnv ?? '').trim().replace(/\/+$/g, '');
}

export function isWorkerCoordinatorEnabled(explicitBaseUrl?: string): boolean {
  return Boolean(getWorkerBaseUrl(explicitBaseUrl));
}

export function createClientMutationId(prefix = 'mut'): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${raw.slice(0, 24)}`;
}

export function getLedgerEndpointForCommand(kind: LedgerCommand['kind']): string {
  switch (kind) {
    case 'customer_save':
      return '/api/ledger/customer/save';
    case 'customer_delete':
      return '/api/ledger/customer/delete';
    case 'emanet_save':
      return '/api/ledger/emanet/save';
    case 'emanet_delete':
      return '/api/ledger/emanet/delete';
    case 'debt_save':
      return '/api/ledger/debt/save';
    case 'debt_delete':
      return '/api/ledger/debt/delete';
    case 'type_save':
      return '/api/ledger/type/save';
    case 'type_delete':
      return '/api/ledger/type/delete';
    case 'trash_restore':
      return '/api/ledger/trash/restore';
    case 'trash_delete_permanent':
      return '/api/ledger/trash/delete-permanent';
    case 'trash_empty':
      return '/api/ledger/trash/empty';
    case 'settings_save':
      return '/api/ledger/settings/save';
    case 'backup_import':
      return '/api/ledger/backup/import';
  }
}

async function resolveBearerToken(options?: KatipClientOptions): Promise<string> {
  if (options?.getIdToken) {
    const token = (await options.getIdToken()).trim();
    if (!token) {
      throw new KatipClientError('Oturum doğrulama jetonu alınamadı.', 401);
    }
    return token;
  }

  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new KatipClientError('Oturum açık değil. Lütfen tekrar giriş yapın.', 401);
  }
  const token = (await currentUser.getIdToken()).trim();
  if (!token) {
    throw new KatipClientError('Firebase kimlik doğrulama jetonu alınamadı.', 401);
  }
  return token;
}

async function postWorkerJson<T>(
  path: string,
  body: Record<string, unknown>,
  options?: KatipClientOptions,
): Promise<{ status: number; data: T }> {
  const baseUrl = getWorkerBaseUrl(options?.baseUrl);
  if (!baseUrl) {
    throw new KatipClientError(
      'KÂTİP Worker sunucu adresi (VITE_KATIP_WORKER_URL) henüz yapılandırılmamış.',
      503,
    );
  }

  const token = await resolveBearerToken(options);
  const rawFetch = options?.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  let response: Response;
  try {
    response = await rawFetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new KatipClientError(
      `KÂTİP Worker sunucusuna bağlanılamadı: ${err instanceof Error ? err.message : 'Ağ hatası'}`,
      503,
    );
  }

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    throw new KatipClientError(
      `Sunucudan geçersiz yanıt alındı (HTTP ${response.status}).`,
      response.status,
    );
  }

  if (response.status === 401 || response.status === 403) {
    const msg =
      (parsed as { message?: string; error?: string } | null)?.message ||
      (parsed as { error?: string } | null)?.error ||
      'Oturum doğrulaması başarısız. Lütfen tekrar giriş yapın.';
    throw new KatipClientError(msg, response.status);
  }

  return { status: response.status, data: parsed as T };
}

export async function executeLedgerCommand<TData = unknown>(
  command: LedgerCommand,
  options?: KatipClientOptions,
): Promise<LedgerCommandResult<TData>> {
  const endpoint = getLedgerEndpointForCommand(command.kind);

  // Never include client UID in payload; Worker derives UID strictly from verified Firebase ID Token.
  let payloadBody: Record<string, unknown>;
  switch (command.kind) {
    case 'customer_save':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        mode: command.mode,
        customer: command.customer,
      };
      break;
    case 'customer_delete':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        customerId: command.customerId,
      };
      break;
    case 'emanet_save':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        mode: command.mode,
        record: command.record,
      };
      break;
    case 'emanet_delete':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        recordId: command.recordId,
      };
      break;
    case 'debt_save':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        mode: command.mode,
        record: command.record,
      };
      break;
    case 'debt_delete':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        recordId: command.recordId,
      };
      break;
    case 'type_save':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        mode: command.mode,
        emanetType: command.emanetType,
      };
      break;
    case 'type_delete':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        typeId: command.typeId,
      };
      break;
    case 'trash_restore':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        trashId: command.trashId,
      };
      break;
    case 'trash_delete_permanent':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        trashIds: command.trashIds,
      };
      break;
    case 'trash_empty':
      payloadBody = {
        clientMutationId: command.clientMutationId,
      };
      break;
    case 'settings_save':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        settings: command.settings,
      };
      break;
    case 'backup_import':
      payloadBody = {
        clientMutationId: command.clientMutationId,
        payload: command.payload,
      };
      break;
  }

  const { status, data } = await postWorkerJson<LedgerCommandResult<TData>>(
    endpoint,
    payloadBody,
    options,
  );

  if (!data.ok) {
    throw new KatipClientError(
      data.message || 'İşlem sunucu koordinatörü tarafından reddedildi.',
      status >= 400 ? status : 400,
    );
  }

  return data;
}

export async function sendKatipMessage(
  message: string,
  options?: KatipClientOptions,
): Promise<KatipApiResponse> {
  const { status, data } = await postWorkerJson<KatipApiResponse>(
    '/api/katip/message',
    { message, source: 'web' },
    options,
  );
  if (status >= 500 && !data.ok) {
    throw new KatipClientError(data.message || 'KÂTİP yanıt verirken bir hata oluştu.', status);
  }
  return data;
}

export async function confirmKatipAction(
  actionId: string,
  options?: KatipClientOptions,
): Promise<KatipApiResponse> {
  const { status, data } = await postWorkerJson<KatipApiResponse>(
    '/api/katip/confirm',
    { actionId },
    options,
  );
  if (status >= 500 && !data.ok) {
    throw new KatipClientError(data.message || 'Onay işlemi sırasında sunucu hatası oluştu.', status);
  }
  return data;
}

export async function cancelKatipAction(
  actionId: string,
  options?: KatipClientOptions,
): Promise<KatipApiResponse> {
  const { status, data } = await postWorkerJson<KatipApiResponse>(
    '/api/katip/cancel',
    { actionId },
    options,
  );
  if (status >= 500 && !data.ok) {
    throw new KatipClientError(data.message || 'İptal işlemi sırasında sunucu hatası oluştu.', status);
  }
  return data;
}
