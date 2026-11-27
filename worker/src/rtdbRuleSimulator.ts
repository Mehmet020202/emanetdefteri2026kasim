import { decodeJwtPart } from './firebaseAuth';
import type {
  Customer,
  DebtRecord,
  EmanetRecord,
  EmanetType,
  LedgerSnapshot,
  RtdbAdapter,
} from './types';

export class RtdbPermissionDeniedError extends Error {
  public readonly statusCode = 401;

  constructor(message = 'PERMISSION_DENIED: Firebase güvenlik kuralı yazımı reddetti.') {
    super(message);
    this.name = 'RtdbPermissionDeniedError';
  }
}

export class RtdbTimeoutError extends Error {
  constructor(message = 'Firebase RTDB isteği zaman aşımına uğradı.') {
    super(message);
    this.name = 'RtdbTimeoutError';
  }
}

/**
 * Evaluates the planned leaf-level database.rules.json policy faithfully for Stage 1 tests:
 * - No shallower .write on users/$uid
 * - Leaf write on customers/$id, emanets/$id, debts/$id requires:
 *   auth != null && auth.uid === $uid && auth.token.katipCoordinator === true
 *   && !root.child('users').child($uid).child('katipRevoked').child($recordId).exists()
 * - katipRevoked / katipLogs / emanetTypes / trash require katipCoordinator === true
 */
export function evaluatePlannedRtdbWriteRule(params: {
  authToken: string;
  targetUid: string;
  collection: string;
  recordId: string;
  katipRevokedMap: Record<string, boolean>;
}): { allowed: boolean; reason?: string } {
  const parts = params.authToken.split('.');
  if (parts.length !== 3) {
    return { allowed: false, reason: 'Geçersiz veya eksik Firebase ID Token.' };
  }

  let claims: Record<string, unknown>;
  try {
    claims = decodeJwtPart<Record<string, unknown>>(parts[1]);
  } catch {
    return { allowed: false, reason: 'Token çözümlenemedi.' };
  }

  const tokenUid = typeof claims.sub === 'string' ? claims.sub : typeof claims.uid === 'string' ? claims.uid : '';
  if (!tokenUid || tokenUid !== params.targetUid) {
    return { allowed: false, reason: 'auth.uid !== $uid' };
  }

  if (params.collection === 'settings') {
    return { allowed: true };
  }

  if (claims.katipCoordinator !== true) {
    return { allowed: false, reason: 'auth.token.katipCoordinator !== true (doğrudan istemci yazımı engellendi)' };
  }

  if (
    params.collection === 'customers' ||
    params.collection === 'emanets' ||
    params.collection === 'debts'
  ) {
    if (params.katipRevokedMap[params.recordId] === true) {
      return {
        allowed: false,
        reason: `katipRevoked/${params.recordId} mevcut olduğu için geç kalmış PUT reddedildi`,
      };
    }
  }

  return { allowed: true };
}

export interface DelayedPutSimulation {
  collection: string;
  recordId: string;
  data: unknown;
  authToken: string;
  landOnServerAfterRevoke: boolean;
}

/**
 * In-memory Firebase RTDB mock adapter with security-rule enforcement and
 * controllable timeout/late-packet/crash injection for Stage 1 verification.
 */
export class MockRtdbAdapter implements RtdbAdapter {
  private readonly usersData = new Map<
    string,
    {
      customers: Record<string, Customer>;
      emanets: Record<string, EmanetRecord>;
      debts: Record<string, DebtRecord>;
      emanetTypes: Record<string, EmanetType>;
      katipRevoked: Record<string, boolean>;
      katipLogs: Record<string, Record<string, unknown>>;
    }
  >();

  public putCallCount = 0;
  public revokeFailMode = false;
  public nextPutBehavior: 'normal' | 'timeout_and_drop' | 'timeout_and_land_before_revoke' | 'timeout_and_arrive_after_revoke' = 'normal';
  public lateRejectedAttempts: Array<{ recordId: string; reason: string }> = [];
  public lateSucceededAttempts: Array<{ recordId: string }> = [];
  private pendingDelayedPut: DelayedPutSimulation | null = null;

  public seedUser(uid: string, snapshot: LedgerSnapshot): void {
    const customers: Record<string, Customer> = {};
    for (const c of snapshot.customers) customers[c.id] = { ...c };
    const emanets: Record<string, EmanetRecord> = {};
    for (const e of snapshot.emanets) emanets[e.id] = { ...e };
    const debts: Record<string, DebtRecord> = {};
    for (const d of snapshot.debts) debts[d.id] = { ...d };
    const emanetTypes: Record<string, EmanetType> = {};
    for (const t of snapshot.emanetTypes) emanetTypes[t.id] = { ...t };

    this.usersData.set(uid, {
      customers,
      emanets,
      debts,
      emanetTypes,
      katipRevoked: {},
      katipLogs: {},
    });
  }

  private getUserStore(uid: string) {
    let store = this.usersData.get(uid);
    if (!store) {
      store = {
        customers: {},
        emanets: {},
        debts: {},
        emanetTypes: {},
        katipRevoked: {},
        katipLogs: {},
      };
      this.usersData.set(uid, store);
    }
    return store;
  }

  public getRawUserStore(uid: string) {
    return this.getUserStore(uid);
  }

  public async fetchSnapshot(uid: string): Promise<LedgerSnapshot> {
    const store = this.getUserStore(uid);
    return {
      customers: Object.values(store.customers).map((c) => ({ ...c })),
      emanets: Object.values(store.emanets).map((e) => ({ ...e })),
      debts: Object.values(store.debts).map((d) => ({ ...d })),
      emanetTypes: Object.values(store.emanetTypes).map((t) => ({ ...t })),
    };
  }

  public async getRecord<T = Record<string, unknown>>(
    uid: string,
    collection: string,
    recordId: string,
  ): Promise<T | null> {
    const store = this.getUserStore(uid);
    const colMap = (store as Record<string, Record<string, unknown>>)[collection];
    if (!colMap || !(recordId in colMap)) return null;
    return { ...(colMap[recordId] as object) } as T;
  }

  public async putRecord(
    uid: string,
    collection: string,
    recordId: string,
    data: unknown,
    authToken: string,
  ): Promise<void> {
    const store = this.getUserStore(uid);
    const ruleResult = evaluatePlannedRtdbWriteRule({
      authToken,
      targetUid: uid,
      collection,
      recordId,
      katipRevokedMap: store.katipRevoked,
    });
    if (!ruleResult.allowed) {
      throw new RtdbPermissionDeniedError(ruleResult.reason);
    }

    this.putCallCount += 1;
    const behavior = this.nextPutBehavior;
    this.nextPutBehavior = 'normal';

    if (behavior === 'timeout_and_drop') {
      throw new RtdbTimeoutError('Ağ zaman aşımı: istek sunucuya ulaşamadı.');
    }

    if (behavior === 'timeout_and_land_before_revoke') {
      const colMap = (store as Record<string, Record<string, unknown>>)[collection];
      colMap[recordId] = data;
      throw new RtdbTimeoutError('İstemci zaman aşımı (ancak Firebase yazımı tamamladı).');
    }

    if (behavior === 'timeout_and_arrive_after_revoke') {
      this.pendingDelayedPut = {
        collection,
        recordId,
        data,
        authToken,
        landOnServerAfterRevoke: true,
      };
      throw new RtdbTimeoutError('İstemci zaman aşımı (eski PUT paketi yolda gecikti).');
    }

    const colMap = (store as Record<string, Record<string, unknown>>)[collection];
    colMap[recordId] = data;
  }

  /**
   * Simulates the delayed old HTTP PUT finally reaching Firebase servers AFTER revokeRecordId ran.
   */
  public deliverPendingDelayedPut(uid: string): { allowed: boolean; reason?: string } {
    if (!this.pendingDelayedPut) {
      return { allowed: false, reason: 'Gecikmiş PUT bulunamadı.' };
    }
    const delayed = this.pendingDelayedPut;
    this.pendingDelayedPut = null;
    const store = this.getUserStore(uid);
    const rule = evaluatePlannedRtdbWriteRule({
      authToken: delayed.authToken,
      targetUid: uid,
      collection: delayed.collection,
      recordId: delayed.recordId,
      katipRevokedMap: store.katipRevoked,
    });
    if (!rule.allowed) {
      this.lateRejectedAttempts.push({
        recordId: delayed.recordId,
        reason: rule.reason || 'PERMISSION_DENIED',
      });
      return rule;
    }
    const colMap = (store as Record<string, Record<string, unknown>>)[delayed.collection];
    colMap[delayed.recordId] = delayed.data;
    this.lateSucceededAttempts.push({ recordId: delayed.recordId });
    return { allowed: true };
  }

  public async patchUserPaths(
    uid: string,
    updates: Record<string, unknown>,
    authToken: string,
  ): Promise<void> {
    const store = this.getUserStore(uid);
    // Atomic evaluation: check every leaf path before applying any
    for (const pathKey of Object.keys(updates)) {
      const [collection, recordId] = pathKey.split('/');
      if (!collection || !recordId) {
        throw new RtdbPermissionDeniedError(`Üst düzey yazım engellendi: ${pathKey}`);
      }
      const rule = evaluatePlannedRtdbWriteRule({
        authToken,
        targetUid: uid,
        collection,
        recordId,
        katipRevokedMap: store.katipRevoked,
      });
      if (!rule.allowed) {
        throw new RtdbPermissionDeniedError(rule.reason);
      }
    }

    for (const [pathKey, val] of Object.entries(updates)) {
      const [collection, recordId] = pathKey.split('/');
      const colMap = (store as Record<string, Record<string, unknown>>)[collection];
      if (val === null) {
        delete colMap[recordId];
      } else {
        colMap[recordId] = val;
      }
    }
  }

  public async revokeRecordId(uid: string, recordId: string, authToken: string): Promise<void> {
    if (this.revokeFailMode) {
      throw new Error('Firebase ağ kesintisi: katipRevoked yazılamadı.');
    }
    const store = this.getUserStore(uid);
    const rule = evaluatePlannedRtdbWriteRule({
      authToken,
      targetUid: uid,
      collection: 'katipRevoked',
      recordId,
      katipRevokedMap: store.katipRevoked,
    });
    if (!rule.allowed) {
      throw new RtdbPermissionDeniedError(rule.reason);
    }
    store.katipRevoked[recordId] = true;
  }

  public async writeAuditLog(
    uid: string,
    actionId: string,
    logEntry: Record<string, unknown>,
    authToken: string,
  ): Promise<void> {
    const store = this.getUserStore(uid);
    const rule = evaluatePlannedRtdbWriteRule({
      authToken,
      targetUid: uid,
      collection: 'katipLogs',
      recordId: actionId,
      katipRevokedMap: store.katipRevoked,
    });
    if (!rule.allowed) {
      throw new RtdbPermissionDeniedError(rule.reason);
    }
    store.katipLogs[actionId] = logEntry;
  }
}
