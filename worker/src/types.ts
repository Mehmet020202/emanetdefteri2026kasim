import type {
  BorcIslemTipi,
  Customer,
  DebtRecord,
  EmanetIslemTipi,
  EmanetRecord,
  EmanetType,
  TakipSekli,
  TrashRecord,
} from '../../src/types';

export type {
  BorcIslemTipi,
  Customer,
  DebtRecord,
  EmanetIslemTipi,
  EmanetRecord,
  EmanetType,
  TakipSekli,
  TrashRecord,
};

export interface LedgerSnapshot {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  trash?: TrashRecord[];
}

export type KatipSource = 'web' | 'telegram';

export type KatipIntentType =
  | 'query_customer_balance'
  | 'query_customer_transactions'
  | 'query_date_transactions'
  | 'query_type_balance'
  | 'query_debt_report'
  | 'statement_request'
  | 'mutate_emanet'
  | 'mutate_debt'
  | 'mutate_customer_add'
  | 'mutate_type_add';

export type DateRangePreset = 'today' | 'this_week' | 'this_month' | 'all' | 'custom';

export interface KatipDateFilter {
  preset: DateRangePreset;
  from?: string;
  to?: string;
}

export interface ParsedKatipIntent {
  intent: KatipIntentType;
  customerQuery?: string;
  typeQuery?: string;
  emanetIslemTipi?: EmanetIslemTipi;
  borcIslemTipi?: BorcIslemTipi;
  amount?: number;
  note?: string;
  dateFilter?: KatipDateFilter;
  limit?: number;
  newCustomer?: {
    ad: string;
    soyad: string;
    telefon?: string;
    email?: string;
    adres?: string;
    not?: string;
  };
  newType?: {
    isim: string;
    takipSekli?: TakipSekli;
    sembol?: string;
    renk?: string;
    aciklama?: string;
  };
}

export interface KatipPreviewResult {
  kind: 'query_result' | 'needs_confirmation' | 'clarification_needed' | 'validation_error';
  message: string;
  pendingAction?: PendingActionInput;
  statementPayload?: CustomerStatementData;
  details?: Record<string, unknown>;
}

export interface CustomerStatementRow {
  id: string;
  tarih: string;
  kategori: 'emanet' | 'borc';
  islemTipi: EmanetIslemTipi | BorcIslemTipi;
  turId: string;
  turIsmi: string;
  takipSekli: TakipSekli;
  miktar: number;
  aciklama: string;
}

export interface CustomerStatementData {
  customer: Customer;
  generatedAt: string;
  dateFilter?: KatipDateFilter;
  balancesByType: Array<{
    turId: string;
    turIsmi: string;
    takipSekli: TakipSekli;
    emanet: number;
    borc: number;
    net: number;
  }>;
  rows: CustomerStatementRow[];
}

export type TargetCollection = 'emanets' | 'debts' | 'customers' | 'emanetTypes' | 'trash';

export interface PendingActionInput {
  actionId: string;
  uid: string;
  source: KatipSource;
  summary: string;
  musteriId: string;
  targetCollection: TargetCollection;
  deterministicRecordId: string;
  operationType:
    | 'emanet-birak'
    | 'emanet-al'
    | 'borc-ver'
    | 'borc-ode'
    | 'customer-add'
    | 'type-add';
  payload: Record<string, unknown>;
  expiresAt: number;
}

export type WalStatus =
  | 'PENDING'
  | 'VALIDATING'
  | 'WRITING_RTDB'
  | 'UNCERTAIN_RECONCILING'
  | 'RECORD_WRITTEN'
  | 'LOGGED'
  | 'COMPLETED'
  | 'ABORTED_REVOKED'
  | 'FAILED';

export interface WalEntry {
  actionId: string;
  uid: string;
  musteriId: string;
  epoch: number;
  operationType: string;
  targetCollection: TargetCollection;
  deterministicRecordId: string;
  payloadJson: string;
  status: WalStatus;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

export type PendingActionStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'failed';

export interface StoredPendingAction {
  actionId: string;
  uid: string;
  source: KatipSource;
  summary: string;
  musteriId: string;
  targetCollection: TargetCollection;
  deterministicRecordId: string;
  operationType: string;
  payloadJson: string;
  status: PendingActionStatus;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
  resultMessage?: string;
}

export type TelegramUpdateStatus = 'received' | 'processing' | 'completed' | 'failed';

export interface TelegramUpdateRecord {
  updateId: number;
  uid: string;
  fromId: string;
  chatId: string;
  status: TelegramUpdateStatus;
  attemptCount: number;
  linkedActionId?: string;
  leaseExpiresAt: number;
  errorMessage?: string;
  retryable: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export interface RtdbAdapter {
  fetchSnapshot(uid: string, authToken: string, signal?: AbortSignal): Promise<LedgerSnapshot>;
  getRecord<T = Record<string, unknown>>(
    uid: string,
    collection: string,
    recordId: string,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<T | null>;
  putRecord(
    uid: string,
    collection: string,
    recordId: string,
    data: unknown,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void>;
  patchUserPaths(
    uid: string,
    updates: Record<string, unknown>,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void>;
  revokeRecordId(
    uid: string,
    recordId: string,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void>;
  writeAuditLog(
    uid: string,
    actionId: string,
    logEntry: Record<string, unknown>,
    authToken: string,
    signal?: AbortSignal,
  ): Promise<void>;
}

export interface SqlCursorLike<T = Record<string, unknown>> {
  toArray(): T[];
  one(): T | null;
}

export interface SqlStorageLike {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlCursorLike<T>;
}

export interface DurableObjectStateLike {
  id: { toString(): string };
  storage: {
    sql?: SqlStorageLike;
  };
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}
