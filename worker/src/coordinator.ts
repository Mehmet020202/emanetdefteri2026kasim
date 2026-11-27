import { validateActionAgainstLiveSnapshot } from './katipCore';
import type {
  DurableObjectStateLike,
  PendingActionInput,
  RtdbAdapter,
  TelegramUpdateRecord,
  WalEntry,
} from './types';
import { SqliteWalStore, type WalStore } from './walStore';

export class StaleEpochError extends Error {
  constructor(message = 'Eski işlem dönemi (fencing epoch) geçersiz kılındı.') {
    super(message);
    this.name = 'StaleEpochError';
  }
}

export class UncertainWriteBarrierError extends Error {
  constructor(message = 'Önceki belirsiz yazım henüz kesinleşmediği için yeni işlem bekletildi.') {
    super(message);
    this.name = 'UncertainWriteBarrierError';
  }
}

export interface ConfirmActionOutcome {
  ok: boolean;
  idempotentReplay?: boolean;
  status: 'completed' | 'rejected' | 'expired' | 'cancelled' | 'aborted_revoked' | 'barrier_blocked';
  message: string;
  recordId?: string;
  epoch?: number;
}

export interface TelegramUpdateOutcome {
  status: 'completed' | 'duplicate_ignored' | 'in_flight_ignored' | 'failed';
  message: string;
  actionOutcome?: ConfirmActionOutcome;
}

export interface CoordinatorHooks {
  /**
   * Test/diagnostic hook invoked right after RTDB financial record PUT succeeds
   * and before audit log / WAL completion, enabling deterministic crash simulation.
   */
  onAfterFinancialPutBeforeLog?: (entry: WalEntry) => Promise<void> | void;
  /**
   * Optional hook invoked right before RTDB financial PUT (after epoch check)
   * to test stale epoch races safely without changing production behavior.
   */
  onBeforeFinancialPut?: (entry: WalEntry, assertValid: () => void) => Promise<void> | void;
}

/**
 * Single-authority serialized transaction coordinator intended to run inside
 * Cloudflare SQLite-backed Durable Object (KatipCoordinatorDO) keyed per UID.
 */
export class KatipCoordinator {
  private readonly uid: string;
  private readonly wal: WalStore;
  private readonly rtdb: RtdbAdapter;
  private readonly getAuthToken: (uid: string, signal?: AbortSignal) => Promise<string>;
  private readonly writeTimeoutMs: number;
  private readonly nowFn: () => number;
  private readonly hooks: CoordinatorHooks;

  /**
   * Explicit FIFO promise chain prevents request interleaving when awaiting
   * external fetch() calls inside a Cloudflare Durable Object.
   */
  private queueTail: Promise<unknown> = Promise.resolve();

  constructor(params: {
    uid: string;
    wal: WalStore;
    rtdb: RtdbAdapter;
    getAuthToken: (uid: string, signal?: AbortSignal) => Promise<string>;
    writeTimeoutMs?: number;
    nowFn?: () => number;
    hooks?: CoordinatorHooks;
    doState?: DurableObjectStateLike;
  }) {
    this.uid = params.uid;
    this.wal = params.wal;
    this.rtdb = params.rtdb;
    this.getAuthToken = params.getAuthToken;
    this.writeTimeoutMs = params.writeTimeoutMs ?? 10_000;
    this.nowFn = params.nowFn ?? (() => Date.now());
    this.hooks = params.hooks ?? {};

    if (params.doState) {
      void params.doState.blockConcurrencyWhile(async () => {
        this.wal.initSchema();
      });
    } else {
      this.wal.initSchema();
    }
  }

  /**
   * Chains async tasks synchronously before any await so concurrent calls
   * across external fetch() are strictly serialized.
   */
  public enqueueExclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queueTail.then(task, task);
    this.queueTail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  public assertActiveEpoch(actionId: string, expectedEpoch: number): void {
    const currentEpoch = this.wal.getCurrentFencingEpoch();
    const entry = this.wal.getWalEntry(actionId);
    if (!entry) {
      throw new StaleEpochError(`WAL kaydı bulunamadı (${actionId}).`);
    }
    if (entry.epoch !== expectedEpoch || currentEpoch !== expectedEpoch) {
      throw new StaleEpochError(
        `Eski epoch reddedildi (beklenen=${expectedEpoch}, güncel=${currentEpoch}).`,
      );
    }
    if (
      entry.status === 'ABORTED_REVOKED' ||
      entry.status === 'FAILED' ||
      entry.status === 'COMPLETED'
    ) {
      throw new StaleEpochError(`İşlem artık aktif yazım aşamasında değil (${entry.status}).`);
    }
  }

  public async registerPendingAction(input: PendingActionInput): Promise<void> {
    if (input.uid !== this.uid) {
      throw new Error('Pending action UID uyuşmazlığı.');
    }
    await this.enqueueExclusive(async () => {
      this.wal.savePendingAction(input, this.nowFn());
    });
  }

  /**
   * Reconciles any uncertain or interrupted WAL entries left behind by a timeout or crash.
   * Must succeed before allowing any subsequent balance-changing operation to read or write.
   */
  public async reconcileUncertainTransactions(): Promise<void> {
    const pendingList = this.wal.listUnreconciledWalEntries();
    if (pendingList.length === 0) return;

    for (const entry of pendingList) {
      await this.reconcileSingleEntry(entry);
    }
  }

  private async reconcileSingleEntry(entry: WalEntry): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.writeTimeoutMs);
    try {
      const authToken = await this.getAuthToken(this.uid, controller.signal);

      if (entry.status === 'WRITING_RTDB' || entry.status === 'UNCERTAIN_RECONCILING') {
        this.wal.updateWalStatus(entry.actionId, 'UNCERTAIN_RECONCILING', undefined, this.nowFn());

        // Step 1: Commit server-side revocation barrier FIRST so any delayed in-flight PUT
        // that has not yet landed on Firebase will be atomically rejected by RTDB rules.
        try {
          await this.rtdb.revokeRecordId(
            this.uid,
            entry.deterministicRecordId,
            authToken,
            controller.signal,
          );
        } catch (err) {
          throw new UncertainWriteBarrierError(
            `Belirsiz işlem (${entry.actionId}) iptal bariyeri Firebase'e yazılamadığı için yeni işlem bekletildi: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }

        // Step 2: Only AFTER katipRevoked = true succeeded, check whether the old PUT
        // had already landed on Firebase prior to revocation.
        const existingRecord = await this.rtdb.getRecord(
          this.uid,
          entry.targetCollection,
          entry.deterministicRecordId,
          authToken,
          controller.signal,
        );

        if (!existingRecord) {
          this.wal.updateWalStatus(
            entry.actionId,
            'ABORTED_REVOKED',
            'Zaman aşımına uğrayan yazım Firebase üzerinde kalıcılaşmadan iptal bariyeriyle durduruldu.',
            this.nowFn(),
          );
          this.wal.updatePendingActionStatus(
            entry.actionId,
            'failed',
            'İşlem zaman aşımı nedeniyle güvenle iptal edildi; tekrar deneyebilirsiniz.',
            this.nowFn(),
          );
          return;
        }

        // Old PUT did land before revocation: finalize audit log & mark completed (never write twice)
        this.wal.updateWalStatus(entry.actionId, 'RECORD_WRITTEN', undefined, this.nowFn());
      }

      if (entry.status === 'RECORD_WRITTEN' || this.wal.getWalEntry(entry.actionId)?.status === 'RECORD_WRITTEN') {
        await this.rtdb.writeAuditLog(
          this.uid,
          entry.actionId,
          {
            actionId: entry.actionId,
            musteriId: entry.musteriId,
            operationType: entry.operationType,
            targetCollection: entry.targetCollection,
            recordId: entry.deterministicRecordId,
            status: 'completed',
            recoveredAt: new Date(this.nowFn()).toISOString(),
          },
          authToken,
          controller.signal,
        );
        this.wal.updateWalStatus(entry.actionId, 'LOGGED', undefined, this.nowFn());
      }

      this.wal.updateWalStatus(entry.actionId, 'COMPLETED', undefined, this.nowFn());
      this.wal.updatePendingActionStatus(
        entry.actionId,
        'completed',
        'İşlem kurtarma sonrası güvenle tamamlandı.',
        this.nowFn(),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  public async cancelPendingAction(actionId: string): Promise<ConfirmActionOutcome> {
    return this.enqueueExclusive(async () => {
      const pending = this.wal.getPendingAction(actionId);
      if (!pending) {
        return { ok: false, status: 'rejected', message: 'İptal edilecek bekleyen işlem bulunamadı.' };
      }
      if (pending.status === 'completed') {
        return {
          ok: false,
          status: 'completed',
          message: 'Bu işlem zaten onaylanıp kaydedilmiş; iptal edilemez.',
        };
      }
      if (pending.status === 'cancelled') {
        return { ok: true, idempotentReplay: true, status: 'cancelled', message: 'İşlem zaten iptal edilmişti.' };
      }
      this.wal.updatePendingActionStatus(actionId, 'cancelled', 'Kullanıcı tarafından iptal edildi.', this.nowFn());
      return { ok: true, status: 'cancelled', message: 'İşlem iptal edildi, hiçbir kayıt yapılmadı.' };
    });
  }

  public async confirmPendingAction(actionId: string): Promise<ConfirmActionOutcome> {
    return this.enqueueExclusive(async () => {
      // Barrier: resolve any prior interrupted or timed-out writes before reading balances
      try {
        await this.reconcileUncertainTransactions();
      } catch (err) {
        if (err instanceof UncertainWriteBarrierError) {
          return {
            ok: false,
            status: 'barrier_blocked',
            message: err.message,
          };
        }
        throw err;
      }

      const existingWal = this.wal.getWalEntry(actionId);
      if (existingWal?.status === 'COMPLETED') {
        return {
          ok: true,
          idempotentReplay: true,
          status: 'completed',
          recordId: existingWal.deterministicRecordId,
          epoch: existingWal.epoch,
          message: 'Bu işlem daha önce onaylanıp kaydedildi (mükerrer kayıt engellendi).',
        };
      }
      if (existingWal?.status === 'ABORTED_REVOKED') {
        return {
          ok: false,
          status: 'aborted_revoked',
          message: existingWal.errorMessage || 'Bu işlem zaman aşımı bariyeri ile iptal edilmiş.',
        };
      }

      const pending = this.wal.getPendingAction(actionId);
      if (!pending) {
        return { ok: false, status: 'rejected', message: 'Onaylanacak bekleyen işlem bulunamadı.' };
      }
      if (pending.status === 'completed') {
        return {
          ok: true,
          idempotentReplay: true,
          status: 'completed',
          recordId: pending.deterministicRecordId,
          message: pending.resultMessage || 'Bu işlem zaten tamamlandı.',
        };
      }
      if (pending.status === 'cancelled') {
        return { ok: false, status: 'cancelled', message: 'İptal edilmiş bir işlem onaylanamaz.' };
      }
      if (this.nowFn() > pending.expiresAt) {
        this.wal.updatePendingActionStatus(actionId, 'expired', 'Onay süresi doldu.', this.nowFn());
        return {
          ok: false,
          status: 'expired',
          message: 'Bu işlemin onay süresi dolmuş. Lütfen komutu yeniden verin.',
        };
      }

      this.wal.updatePendingActionStatus(actionId, 'processing', undefined, this.nowFn());

      const epoch = this.wal.nextFencingEpoch(this.nowFn());
      const nowMs = this.nowFn();
      const walEntry: WalEntry = {
        actionId,
        uid: this.uid,
        musteriId: pending.musteriId,
        epoch,
        operationType: pending.operationType,
        targetCollection: pending.targetCollection,
        deterministicRecordId: pending.deterministicRecordId,
        payloadJson: pending.payloadJson,
        status: 'VALIDATING',
        createdAt: nowMs,
        updatedAt: nowMs,
      };
      this.wal.upsertWalEntry(walEntry);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.writeTimeoutMs);

      try {
        const authToken = await this.getAuthToken(this.uid, controller.signal);

        // Read fresh live RTDB snapshot INSIDE serialized queue
        const snapshot = await this.rtdb.fetchSnapshot(this.uid, authToken, controller.signal);
        const payload = JSON.parse(pending.payloadJson) as Record<string, unknown>;

        const validation = validateActionAgainstLiveSnapshot({
          operationType: pending.operationType,
          musteriId: pending.musteriId,
          payload,
          snapshot,
        });

        if (!validation.valid) {
          this.wal.updateWalStatus(actionId, 'FAILED', validation.reason, this.nowFn());
          this.wal.updatePendingActionStatus(actionId, 'failed', validation.reason, this.nowFn());
          return {
            ok: false,
            status: 'rejected',
            epoch,
            message: validation.reason || 'Güncel bakiye doğrulaması başarısız.',
          };
        }

        // Persist WRITING_RTDB synchronously to WAL before outbound PUT
        this.wal.updateWalStatus(actionId, 'WRITING_RTDB', undefined, this.nowFn());
        this.assertActiveEpoch(actionId, epoch);

        if (this.hooks.onBeforeFinancialPut) {
          await this.hooks.onBeforeFinancialPut(
            this.wal.getWalEntry(actionId)!,
            () => this.assertActiveEpoch(actionId, epoch),
          );
        }

        try {
          await this.rtdb.putRecord(
            this.uid,
            pending.targetCollection,
            pending.deterministicRecordId,
            payload,
            authToken,
            controller.signal,
          );
        } catch (putErr) {
          // Uncertain write (timeout / network error / abort): enter UNCERTAIN_RECONCILING barrier
          this.wal.updateWalStatus(
            actionId,
            'UNCERTAIN_RECONCILING',
            putErr instanceof Error ? putErr.message : String(putErr),
            this.nowFn(),
          );
          await this.reconcileSingleEntry(this.wal.getWalEntry(actionId)!);
          const settled = this.wal.getWalEntry(actionId);
          if (settled?.status === 'COMPLETED') {
            return {
              ok: true,
              status: 'completed',
              recordId: pending.deterministicRecordId,
              epoch,
              message: 'İşlem zaman aşımı sonrası Firebase üzerinde doğrulandı ve tamamlandı.',
            };
          }
          return {
            ok: false,
            status: 'aborted_revoked',
            epoch,
            message:
              settled?.errorMessage ||
              'Yazım zaman aşımına uğradı ve iptal bariyeriyle güvenle durduruldu.',
          };
        }

        this.wal.updateWalStatus(actionId, 'RECORD_WRITTEN', undefined, this.nowFn());

        if (this.hooks.onAfterFinancialPutBeforeLog) {
          await this.hooks.onAfterFinancialPutBeforeLog(this.wal.getWalEntry(actionId)!);
        }

        await this.rtdb.writeAuditLog(
          this.uid,
          actionId,
          {
            actionId,
            musteriId: pending.musteriId,
            operationType: pending.operationType,
            targetCollection: pending.targetCollection,
            recordId: pending.deterministicRecordId,
            source: pending.source,
            epoch,
            createdAt: new Date(this.nowFn()).toISOString(),
          },
          authToken,
          controller.signal,
        );
        this.wal.updateWalStatus(actionId, 'LOGGED', undefined, this.nowFn());
        this.wal.updateWalStatus(actionId, 'COMPLETED', undefined, this.nowFn());
        this.wal.updatePendingActionStatus(
          actionId,
          'completed',
          'İşlem doğrulandı ve güvenle kaydedildi.',
          this.nowFn(),
        );

        return {
          ok: true,
          status: 'completed',
          recordId: pending.deterministicRecordId,
          epoch,
          message: 'İşlem doğrulandı ve güvenle kaydedildi.',
        };
      } catch (err) {
        if (err instanceof StaleEpochError) {
          return {
            ok: false,
            status: 'rejected',
            epoch,
            message: err.message,
          };
        }
        if (err instanceof UncertainWriteBarrierError) {
          return {
            ok: false,
            status: 'barrier_blocked',
            epoch,
            message: err.message,
          };
        }
        const msg = err instanceof Error ? err.message : String(err);
        this.wal.updateWalStatus(actionId, 'FAILED', msg, this.nowFn());
        this.wal.updatePendingActionStatus(actionId, 'failed', msg, this.nowFn());
        return {
          ok: false,
          status: 'rejected',
          epoch,
          message: msg,
        };
      } finally {
        clearTimeout(timer);
      }
    });
  }

  /**
   * 4-state Telegram update lifecycle (`received -> processing -> completed | failed`)
   * with lease-based crash recovery and linkedActionId deduplication.
   */
  public async processTelegramUpdate(params: {
    updateId: number;
    fromId: string;
    chatId: string;
    linkedActionId?: string;
    leaseDurationMs?: number;
    handler: (record: TelegramUpdateRecord) => Promise<ConfirmActionOutcome | string>;
  }): Promise<TelegramUpdateOutcome> {
    const leaseMs = params.leaseDurationMs ?? 25_000;

    // Step 1: Acquire or evaluate updateId state under serialized queue
    const stateCheck = await this.enqueueExclusive(async () => {
      const now = this.nowFn();
      const existing = this.wal.getTelegramUpdate(params.updateId);

      if (existing) {
        if (existing.status === 'completed') {
          return { proceed: false as const, reason: 'completed' as const, record: existing };
        }
        if (existing.status === 'failed' && !existing.retryable) {
          return { proceed: false as const, reason: 'failed_terminal' as const, record: existing };
        }
        if (existing.status === 'processing' && now < existing.leaseExpiresAt) {
          return { proceed: false as const, reason: 'in_flight' as const, record: existing };
        }

        // Recovering from crashed processing (expired lease) or received/retryable failed
        const updated: TelegramUpdateRecord = {
          ...existing,
          status: 'processing',
          attemptCount: existing.attemptCount + 1,
          linkedActionId: params.linkedActionId ?? existing.linkedActionId,
          leaseExpiresAt: now + leaseMs,
          updatedAt: now,
        };
        this.wal.upsertTelegramUpdate(updated);
        return { proceed: true as const, record: updated };
      }

      const received: TelegramUpdateRecord = {
        updateId: params.updateId,
        uid: this.uid,
        fromId: params.fromId,
        chatId: params.chatId,
        status: 'received',
        attemptCount: 1,
        linkedActionId: params.linkedActionId,
        leaseExpiresAt: now + leaseMs,
        retryable: true,
        createdAt: now,
        updatedAt: now,
      };
      this.wal.upsertTelegramUpdate(received);

      const processing: TelegramUpdateRecord = {
        ...received,
        status: 'processing',
        updatedAt: now,
      };
      this.wal.upsertTelegramUpdate(processing);
      return { proceed: true as const, record: processing };
    });

    if (!stateCheck.proceed) {
      if (stateCheck.reason === 'completed') {
        return {
          status: 'duplicate_ignored',
          message: 'Aynı updateId daha önce tamamlandığı için yoksayıldı.',
        };
      }
      if (stateCheck.reason === 'in_flight') {
        return {
          status: 'in_flight_ignored',
          message: 'Aynı updateId hâlihazırda işleniyor.',
        };
      }
      return {
        status: 'failed',
        message: stateCheck.record.errorMessage || 'Kalıcı hata nedeniyle tekrar denenmedi.',
      };
    }

    // Step 2: Execute handler (handlers needing serialized writes invoke confirmPendingAction inside)
    try {
      const result = await params.handler(stateCheck.record);
      const now = this.nowFn();
      const latest = this.wal.getTelegramUpdate(params.updateId) ?? stateCheck.record;

      if (typeof result === 'string') {
        this.wal.upsertTelegramUpdate({
          ...latest,
          status: 'completed',
          retryable: false,
          updatedAt: now,
        });
        return { status: 'completed', message: result };
      }

      const isTerminalSuccess = result.ok || result.status === 'rejected' || result.status === 'expired' || result.status === 'cancelled' || result.status === 'aborted_revoked';
      this.wal.upsertTelegramUpdate({
        ...latest,
        status: isTerminalSuccess ? 'completed' : 'failed',
        linkedActionId: params.linkedActionId ?? latest.linkedActionId,
        errorMessage: result.ok ? undefined : result.message,
        retryable: result.status === 'barrier_blocked',
        updatedAt: now,
      });

      return {
        status: isTerminalSuccess ? 'completed' : 'failed',
        message: result.message,
        actionOutcome: result,
      };
    } catch (err) {
      const now = this.nowFn();
      const latest = this.wal.getTelegramUpdate(params.updateId) ?? stateCheck.record;
      this.wal.upsertTelegramUpdate({
        ...latest,
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
        retryable: true,
        updatedAt: now,
      });
      throw err;
    }
  }
}

export function createSqliteCoordinator(params: {
  uid: string;
  doState: DurableObjectStateLike;
  rtdb: RtdbAdapter;
  getAuthToken: (uid: string, signal?: AbortSignal) => Promise<string>;
}): KatipCoordinator {
  if (!params.doState.storage.sql) {
    throw new Error('Cloudflare Durable Object SQLite depolaması yapılandırılmamış.');
  }
  const wal = new SqliteWalStore(params.doState.storage.sql);
  return new KatipCoordinator({
    uid: params.uid,
    wal,
    rtdb: params.rtdb,
    getAuthToken: params.getAuthToken,
    doState: params.doState,
  });
}
