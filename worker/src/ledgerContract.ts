import type {
  AppSettings,
  BorcIslemTipi,
  Customer,
  DebtRecord,
  EmanetIslemTipi,
  EmanetRecord,
  EmanetType,
} from '../../src/types';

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

export interface LedgerCommandResult {
  ok: boolean;
  idempotentReplay?: boolean;
  status: 'completed' | 'rejected' | 'aborted_revoked' | 'barrier_blocked';
  message: string;
  recordId?: string;
  epoch?: number;
  data?: unknown;
}

export interface KatipMessageRequest {
  message: string;
  source?: 'web';
}

export interface KatipActionDecisionRequest {
  actionId: string;
}

export interface KatipApiResponse {
  ok: boolean;
  kind: 'query_result' | 'needs_confirmation' | 'clarification_needed' | 'validation_error' | 'completed' | 'cancelled' | 'error';
  message: string;
  actionId?: string;
  summary?: string;
  details?: Record<string, unknown>;
}
