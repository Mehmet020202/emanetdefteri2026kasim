import { normalizeTakipSekli, toPositiveAmount } from '../../src/lib/calculations.js';
import {
  getNextCustomerSira,
  isDuplicateCustomerName,
  toIsoStringSafe,
  validateDebtPaymentAmount,
  validateReturnAmount,
} from '../../src/lib/validators';
import { validateActionAgainstLiveSnapshot } from './katipCore';
import type { LedgerCommand, LedgerCommandResult } from './ledgerContract';
import type {
  Customer,
  DebtRecord,
  DurableObjectStateLike,
  EmanetRecord,
  EmanetType,
  LedgerSnapshot,
  PendingActionInput,
  RtdbAdapter,
  TargetCollection,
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

        // Step 2: Only AFTER katipRevoked = true succeeded, check whether the old write
        // had already landed on Firebase prior to revocation.
        let parsedPayload: Record<string, unknown> | null = null;
        try {
          parsedPayload = JSON.parse(entry.payloadJson) as Record<string, unknown>;
        } catch {
          parsedPayload = null;
        }

        const existingRecord =
          parsedPayload?.__writeMode === 'patch' &&
          typeof parsedPayload.__mutationSentinelKey === 'string'
            ? await this.rtdb.getRecord(
                this.uid,
                'katipMutations',
                parsedPayload.__mutationSentinelKey,
                authToken,
                controller.signal,
              )
            : await this.rtdb.getRecord(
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

        // Old PUT/PATCH did land before revocation: finalize audit log & mark completed (never write twice)
        this.wal.updateWalStatus(entry.actionId, 'RECORD_WRITTEN', undefined, this.nowFn());
      }

      if (entry.status === 'RECORD_WRITTEN' || this.wal.getWalEntry(entry.actionId)?.status === 'RECORD_WRITTEN') {
        await this.rtdb.writeAuditLog(
          this.uid,
          sanitizeRtdbKey(entry.actionId),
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

  /**
   * Executes a read-and-preview task after clearing the uncertain-write barrier and fetching a fresh snapshot.
   * Passes an in-lock `registerPendingAction` helper so callers do not re-enter `enqueueExclusive`.
   */
  public async readWithBarrier<T>(
    task: (
      snapshot: LedgerSnapshot,
      inLock: { registerPendingAction: (input: PendingActionInput) => void },
    ) => Promise<T> | T,
  ): Promise<T> {
    return this.enqueueExclusive(async () => {
      await this.reconcileUncertainTransactions();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.writeTimeoutMs);
      try {
        const authToken = await this.getAuthToken(this.uid, controller.signal);
        const snapshot = await this.rtdb.fetchSnapshot(this.uid, authToken, controller.signal);
        return await task(snapshot, {
          registerPendingAction: (input: PendingActionInput) => {
            if (input.uid !== this.uid) {
              throw new Error('Pending action UID uyuşmazlığı.');
            }
            this.wal.savePendingAction(input, this.nowFn());
          },
        });
      } finally {
        clearTimeout(timer);
      }
    });
  }

  /**
   * Executes a direct Option B ledger mutation command through the same serialized queue,
   * WAL, fencing epoch, live-snapshot validator, and uncertain-write barrier as KÂTİP.
   */
  public async executeLedgerCommand(command: LedgerCommand): Promise<LedgerCommandResult> {
    const rawMutId = (command.clientMutationId || '').trim();
    if (!rawMutId) {
      return {
        ok: false,
        status: 'rejected',
        message: 'İşlem kimliği (clientMutationId) zorunludur.',
      };
    }

    const actionId = `ledger_${sanitizeRtdbKey(rawMutId)}`;

    return this.enqueueExclusive(async () => {
      try {
        await this.reconcileUncertainTransactions();
      } catch (err) {
        if (err instanceof UncertainWriteBarrierError) {
          return { ok: false, status: 'barrier_blocked', message: err.message };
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
          message: 'Bu işlem daha önce tamamlandı (mükerrer yazım engellendi).',
        };
      }
      if (existingWal?.status === 'ABORTED_REVOKED') {
        return {
          ok: false,
          status: 'aborted_revoked',
          epoch: existingWal.epoch,
          message: existingWal.errorMessage || 'Bu işlem zaman aşımı bariyeri ile durdurulmuş.',
        };
      }

      const epoch = this.wal.nextFencingEpoch(this.nowFn());
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.writeTimeoutMs);

      try {
        const authToken = await this.getAuthToken(this.uid, controller.signal);
        const snapshot = await this.rtdb.fetchSnapshot(this.uid, authToken, controller.signal);
        const nowMs = this.nowFn();
        const plan = buildLedgerWritePlan({
          command,
          snapshot,
          actionId,
          epoch,
          nowMs,
        });

        if (!plan.valid) {
          const walFail: WalEntry = {
            actionId,
            uid: this.uid,
            musteriId: plan.musteriId || '__global__',
            epoch,
            operationType: command.kind,
            targetCollection: plan.targetCollection || 'customers',
            deterministicRecordId: plan.deterministicRecordId || actionId,
            payloadJson: JSON.stringify({ commandKind: command.kind }),
            status: 'FAILED',
            errorMessage: plan.reason,
            createdAt: nowMs,
            updatedAt: nowMs,
          };
          this.wal.upsertWalEntry(walFail);
          return {
            ok: false,
            status: 'rejected',
            epoch,
            message: plan.reason,
          };
        }

        const storedWalPayload =
          plan.writeMode === 'put'
            ? (plan.recordPayload as Record<string, unknown>)
            : {
                __writeMode: 'patch',
                __mutationSentinelKey: plan.mutationSentinelKey,
                updates: plan.patchUpdates,
              };

        const walEntry: WalEntry = {
          actionId,
          uid: this.uid,
          musteriId: plan.musteriId,
          epoch,
          operationType: command.kind,
          targetCollection: plan.targetCollection,
          deterministicRecordId: plan.deterministicRecordId,
          payloadJson: JSON.stringify(storedWalPayload),
          status: 'WRITING_RTDB',
          createdAt: nowMs,
          updatedAt: nowMs,
        };
        this.wal.upsertWalEntry(walEntry);
        this.assertActiveEpoch(actionId, epoch);

        if (this.hooks.onBeforeFinancialPut) {
          await this.hooks.onBeforeFinancialPut(walEntry, () =>
            this.assertActiveEpoch(actionId, epoch),
          );
        }

        try {
          if (plan.writeMode === 'put') {
            await this.rtdb.putRecord(
              this.uid,
              plan.targetCollection,
              plan.deterministicRecordId,
              plan.recordPayload,
              authToken,
              controller.signal,
            );
          } else {
            await this.rtdb.patchUserPaths(
              this.uid,
              plan.patchUpdates,
              authToken,
              controller.signal,
            );
          }
        } catch (writeErr) {
          this.wal.updateWalStatus(
            actionId,
            'UNCERTAIN_RECONCILING',
            writeErr instanceof Error ? writeErr.message : String(writeErr),
            this.nowFn(),
          );
          await this.reconcileSingleEntry(this.wal.getWalEntry(actionId)!);
          const settled = this.wal.getWalEntry(actionId);
          if (settled?.status === 'COMPLETED') {
            return {
              ok: true,
              status: 'completed',
              recordId: plan.deterministicRecordId,
              epoch,
              message: plan.successMessage,
              data: plan.responseData,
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
            musteriId: plan.musteriId,
            operationType: command.kind,
            targetCollection: plan.targetCollection,
            recordId: plan.deterministicRecordId,
            source: 'web_ledger',
            epoch,
            createdAt: new Date(this.nowFn()).toISOString(),
          },
          authToken,
          controller.signal,
        );

        this.wal.updateWalStatus(actionId, 'LOGGED', undefined, this.nowFn());
        this.wal.updateWalStatus(actionId, 'COMPLETED', undefined, this.nowFn());

        return {
          ok: true,
          status: 'completed',
          recordId: plan.deterministicRecordId,
          epoch,
          message: plan.successMessage,
          data: plan.responseData,
        };
      } catch (err) {
        if (err instanceof StaleEpochError) {
          return { ok: false, status: 'rejected', epoch, message: err.message };
        }
        if (err instanceof UncertainWriteBarrierError) {
          return { ok: false, status: 'barrier_blocked', epoch, message: err.message };
        }
        const msg = err instanceof Error ? err.message : String(err);
        this.wal.updateWalStatus(actionId, 'FAILED', msg, this.nowFn());
        return { ok: false, status: 'rejected', epoch, message: msg };
      } finally {
        clearTimeout(timer);
      }
    });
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

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function sanitizeRtdbKey(raw: string): string {
  return raw.replace(/[/.#$[\]]/g, '_').trim();
}

type WritePlan =
  | {
      valid: false;
      reason: string;
      musteriId?: string;
      targetCollection?: TargetCollection;
      deterministicRecordId?: string;
    }
  | {
      valid: true;
      writeMode: 'put';
      targetCollection: TargetCollection;
      deterministicRecordId: string;
      musteriId: string;
      recordPayload: unknown;
      successMessage: string;
      responseData?: unknown;
    }
  | {
      valid: true;
      writeMode: 'patch';
      targetCollection: TargetCollection;
      deterministicRecordId: string;
      musteriId: string;
      mutationSentinelKey: string;
      patchUpdates: Record<string, unknown>;
      successMessage: string;
      responseData?: unknown;
    };

function buildLedgerWritePlan(params: {
  command: LedgerCommand;
  snapshot: LedgerSnapshot;
  actionId: string;
  epoch: number;
  nowMs: number;
}): WritePlan {
  const { command, snapshot, actionId, epoch, nowMs } = params;
  const nowIso = new Date(nowMs).toISOString();
  const sentinelKey = sanitizeRtdbKey(actionId);

  switch (command.kind) {
    case 'customer_save': {
      const ad = (command.customer.ad || '').trim();
      const soyad = (command.customer.soyad || '').trim();
      if (!ad || !soyad) {
        return { valid: false, reason: 'Müşteri ad ve soyadı zorunludur.' };
      }

      if (command.mode === 'update') {
        const id = (command.customer.id || '').trim();
        const existing = snapshot.customers.find((c) => c.id === id);
        if (!existing) {
          return { valid: false, reason: 'Güncellenecek müşteri bulunamadı.' };
        }
        if (isDuplicateCustomerName(snapshot.customers, ad, soyad, id)) {
          return {
            valid: false,
            reason: `"${ad} ${soyad}" adında başka bir müşteri zaten mevcut.`,
          };
        }
        const clean: Customer = {
          ...existing,
          ad,
          soyad,
          telefon: (command.customer.telefon ?? existing.telefon ?? '').trim(),
          email: (command.customer.email ?? existing.email ?? '').trim(),
          adres: (command.customer.adres ?? existing.adres ?? '').trim(),
          not: (command.customer.not ?? existing.not ?? '').trim(),
          updatedAt: nowIso,
        };
        return {
          valid: true,
          writeMode: 'put',
          targetCollection: 'customers',
          deterministicRecordId: id,
          musteriId: id,
          recordPayload: clean,
          successMessage: 'Müşteri bilgileri güncellendi.',
          responseData: clean,
        };
      }

      if (isDuplicateCustomerName(snapshot.customers, ad, soyad)) {
        return {
          valid: false,
          reason: `"${ad} ${soyad}" adında kayıtlı bir müşteri zaten mevcut.`,
        };
      }
      const id = sanitizeRtdbKey(command.customer.id || `cust_${command.clientMutationId}`);
      const clean: Customer = {
        id,
        ad,
        soyad,
        telefon: (command.customer.telefon || '').trim(),
        email: (command.customer.email || '').trim(),
        adres: (command.customer.adres || '').trim(),
        not: (command.customer.not || '').trim(),
        sira: getNextCustomerSira(snapshot.customers),
        createdAt: toIsoStringSafe(command.customer.createdAt, nowIso),
        updatedAt: nowIso,
      };
      return {
        valid: true,
        writeMode: 'put',
        targetCollection: 'customers',
        deterministicRecordId: id,
        musteriId: id,
        recordPayload: clean,
        successMessage: 'Müşteri kaydedildi.',
        responseData: clean,
      };
    }

    case 'customer_delete': {
      const customer = snapshot.customers.find((c) => c.id === command.customerId);
      if (!customer) {
        return { valid: false, reason: 'Silinecek müşteri bulunamadı.' };
      }
      const relatedEmanets = snapshot.emanets.filter((e) => e.musteriId === customer.id);
      const relatedDebts = snapshot.debts.filter((d) => d.musteriId === customer.id);
      const expiresAt = new Date(nowMs + TRASH_RETENTION_MS).toISOString();

      const updates: Record<string, unknown> = {
        [`customers/${customer.id}`]: null,
        [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
      };
      const relatedTrashIds: string[] = [];

      relatedEmanets.forEach((e, idx) => {
        const trashId = `trash_e_${idx}_${sentinelKey}`;
        relatedTrashIds.push(trashId);
        updates[`emanets/${e.id}`] = null;
        updates[`trash/${trashId}`] = {
          id: trashId,
          originalId: e.id,
          type: 'emanet',
          data: e,
          parentCustomerId: customer.id,
          deletedAt: nowIso,
          expiresAt,
        };
      });

      relatedDebts.forEach((d, idx) => {
        const trashId = `trash_d_${idx}_${sentinelKey}`;
        relatedTrashIds.push(trashId);
        updates[`debts/${d.id}`] = null;
        updates[`trash/${trashId}`] = {
          id: trashId,
          originalId: d.id,
          type: 'debt',
          data: d,
          parentCustomerId: customer.id,
          deletedAt: nowIso,
          expiresAt,
        };
      });

      const customerTrashId = `trash_c_${sentinelKey}`;
      updates[`trash/${customerTrashId}`] = {
        id: customerTrashId,
        originalId: customer.id,
        type: 'customer',
        data: customer,
        relatedTrashIds,
        relatedSummary: { emanets: relatedEmanets.length, debts: relatedDebts.length },
        deletedAt: nowIso,
        expiresAt,
      };

      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'customers',
        deterministicRecordId: customer.id,
        musteriId: customer.id,
        mutationSentinelKey: sentinelKey,
        patchUpdates: updates,
        successMessage: 'Müşteri ve ilişkili kayıtlar çöp kutusuna taşındı.',
      };
    }

    case 'emanet_save': {
      const amount = toPositiveAmount(command.record.miktar);
      if (amount === null) {
        return { valid: false, reason: 'Miktar sıfırdan büyük geçerli bir sayı olmalıdır.' };
      }
      const customer = snapshot.customers.find((c) => c.id === command.record.musteriId);
      if (!customer) {
        return { valid: false, reason: 'Seçilen müşteri aktif müşteri listesinde bulunamadı.' };
      }
      const tur = snapshot.emanetTypes.find((t) => t.id === command.record.turId);
      if (!tur) {
        return { valid: false, reason: 'Seçilen emanet türü bulunamadı.' };
      }

      const excludeId = command.mode === 'update' ? command.record.id : undefined;
      if (command.mode === 'update') {
        if (!excludeId || !snapshot.emanets.some((e) => e.id === excludeId)) {
          return { valid: false, reason: 'Güncellenecek emanet kaydı bulunamadı.' };
        }
      }
      if (command.record.islemTipi === 'emanet-al') {
        const check = validateReturnAmount(
          snapshot.emanets,
          customer.id,
          tur.id,
          amount,
          excludeId,
        );
        if (!check.valid) {
          return { valid: false, reason: check.message || 'İade tutarı geçersiz.' };
        }
      }

      const existing = excludeId ? snapshot.emanets.find((e) => e.id === excludeId) : undefined;
      const recordId = sanitizeRtdbKey(
        excludeId || command.record.id || `eman_${command.clientMutationId}`,
      );
      const clean: EmanetRecord = {
        id: recordId,
        musteriId: customer.id,
        turId: tur.id,
        islemTipi: command.record.islemTipi,
        miktar: amount,
        aciklama: (command.record.aciklama ?? existing?.aciklama ?? '').trim(),
        tarih: toIsoStringSafe(command.record.tarih, existing?.tarih || nowIso),
        createdAt: existing?.createdAt || toIsoStringSafe(command.record.createdAt, nowIso),
        updatedAt: nowIso,
      };
      return {
        valid: true,
        writeMode: 'put',
        targetCollection: 'emanets',
        deterministicRecordId: recordId,
        musteriId: customer.id,
        recordPayload: clean,
        successMessage: command.mode === 'update' ? 'Emanet kaydı güncellendi.' : 'Emanet kaydı oluşturuldu.',
        responseData: clean,
      };
    }

    case 'emanet_delete': {
      const target = snapshot.emanets.find((e) => e.id === command.recordId);
      if (!target) {
        return { valid: false, reason: 'Silinecek emanet kaydı bulunamadı.' };
      }
      const trashId = `trash_e_${sentinelKey}`;
      const expiresAt = new Date(nowMs + TRASH_RETENTION_MS).toISOString();
      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'emanets',
        deterministicRecordId: target.id,
        musteriId: target.musteriId,
        mutationSentinelKey: sentinelKey,
        patchUpdates: {
          [`emanets/${target.id}`]: null,
          [`trash/${trashId}`]: {
            id: trashId,
            originalId: target.id,
            type: 'emanet',
            data: target,
            deletedAt: nowIso,
            expiresAt,
          },
          [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
        },
        successMessage: 'Emanet kaydı çöp kutusuna taşındı.',
      };
    }

    case 'debt_save': {
      const amount = toPositiveAmount(command.record.miktar);
      if (amount === null) {
        return { valid: false, reason: 'Miktar sıfırdan büyük geçerli bir sayı olmalıdır.' };
      }
      const customer = snapshot.customers.find((c) => c.id === command.record.musteriId);
      if (!customer) {
        return { valid: false, reason: 'Seçilen müşteri aktif müşteri listesinde bulunamadı.' };
      }
      const tur = snapshot.emanetTypes.find((t) => t.id === command.record.turId);
      if (!tur) {
        return { valid: false, reason: 'Seçilen emanet/borç türü bulunamadı.' };
      }

      const excludeId = command.mode === 'update' ? command.record.id : undefined;
      if (command.mode === 'update') {
        if (!excludeId || !snapshot.debts.some((d) => d.id === excludeId)) {
          return { valid: false, reason: 'Güncellenecek borç kaydı bulunamadı.' };
        }
      }
      if (command.record.islemTipi === 'borc-ode') {
        const check = validateDebtPaymentAmount(
          snapshot.debts,
          customer.id,
          tur.id,
          amount,
          excludeId,
        );
        if (!check.valid) {
          return { valid: false, reason: check.message || 'Ödeme tutarı geçersiz.' };
        }
      }

      const existing = excludeId ? snapshot.debts.find((d) => d.id === excludeId) : undefined;
      const recordId = sanitizeRtdbKey(
        excludeId || command.record.id || `debt_${command.clientMutationId}`,
      );
      const clean: DebtRecord = {
        id: recordId,
        musteriId: customer.id,
        turId: tur.id,
        islemTipi: command.record.islemTipi,
        miktar: amount,
        aciklama: (command.record.aciklama ?? existing?.aciklama ?? '').trim(),
        tarih: toIsoStringSafe(command.record.tarih, existing?.tarih || nowIso),
        createdAt: existing?.createdAt || toIsoStringSafe(command.record.createdAt, nowIso),
        updatedAt: nowIso,
      };
      return {
        valid: true,
        writeMode: 'put',
        targetCollection: 'debts',
        deterministicRecordId: recordId,
        musteriId: customer.id,
        recordPayload: clean,
        successMessage: command.mode === 'update' ? 'Borç kaydı güncellendi.' : 'Borç kaydı oluşturuldu.',
        responseData: clean,
      };
    }

    case 'debt_delete': {
      const target = snapshot.debts.find((d) => d.id === command.recordId);
      if (!target) {
        return { valid: false, reason: 'Silinecek borç kaydı bulunamadı.' };
      }
      const trashId = `trash_d_${sentinelKey}`;
      const expiresAt = new Date(nowMs + TRASH_RETENTION_MS).toISOString();
      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'debts',
        deterministicRecordId: target.id,
        musteriId: target.musteriId,
        mutationSentinelKey: sentinelKey,
        patchUpdates: {
          [`debts/${target.id}`]: null,
          [`trash/${trashId}`]: {
            id: trashId,
            originalId: target.id,
            type: 'debt',
            data: target,
            deletedAt: nowIso,
            expiresAt,
          },
          [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
        },
        successMessage: 'Borç kaydı çöp kutusuna taşındı.',
      };
    }

    case 'type_save': {
      const isim = (command.emanetType.isim || '').trim();
      if (!isim) {
        return { valid: false, reason: 'Tür adı boş olamaz.' };
      }
      const existing =
        command.mode === 'update'
          ? snapshot.emanetTypes.find((t) => t.id === command.emanetType.id)
          : undefined;
      if (command.mode === 'update' && !existing) {
        return { valid: false, reason: 'Güncellenecek emanet türü bulunamadı.' };
      }
      const recordId = sanitizeRtdbKey(
        existing?.id || command.emanetType.id || `type_${command.clientMutationId}`,
      );
      const clean: EmanetType = {
        id: recordId,
        isim,
        takipSekli: normalizeTakipSekli(command.emanetType.takipSekli),
        sembol: (command.emanetType.sembol || existing?.sembol || 'Au').trim(),
        renk: (command.emanetType.renk || existing?.renk || '#B38B3F').trim(),
        aciklama: (command.emanetType.aciklama ?? existing?.aciklama ?? '').trim(),
        createdAt: existing?.createdAt || toIsoStringSafe(command.emanetType.createdAt, nowIso),
        updatedAt: nowIso,
      };
      return {
        valid: true,
        writeMode: 'put',
        targetCollection: 'emanetTypes',
        deterministicRecordId: recordId,
        musteriId: '__types__',
        recordPayload: clean,
        successMessage: command.mode === 'update' ? 'Emanet türü güncellendi.' : 'Emanet türü oluşturuldu.',
        responseData: clean,
      };
    }

    case 'type_delete': {
      const target = snapshot.emanetTypes.find((t) => t.id === command.typeId);
      if (!target) {
        return { valid: false, reason: 'Silinecek emanet türü bulunamadı.' };
      }
      const trashId = `trash_t_${sentinelKey}`;
      const expiresAt = new Date(nowMs + TRASH_RETENTION_MS).toISOString();
      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'emanetTypes',
        deterministicRecordId: target.id,
        musteriId: '__types__',
        mutationSentinelKey: sentinelKey,
        patchUpdates: {
          [`emanetTypes/${target.id}`]: null,
          [`trash/${trashId}`]: {
            id: trashId,
            originalId: target.id,
            type: 'emanetType',
            data: target,
            deletedAt: nowIso,
            expiresAt,
          },
          [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
        },
        successMessage: 'Emanet türü çöp kutusuna taşındı.',
      };
    }

    case 'trash_restore': {
      const trashList = snapshot.trash || [];
      const item = trashList.find((t) => t.id === command.trashId);
      if (!item) {
        return { valid: false, reason: 'Bu kayıt zaten geri yüklenmiş veya kalıcı olarak silinmiş.' };
      }
      const expMs = new Date(item.expiresAt).getTime();
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        return { valid: false, reason: 'Süresi dolmuş kayıt geri yüklenemez.' };
      }

      const updates: Record<string, unknown> = {
        [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
      };
      let restoredEmanets = 0;
      let restoredDebts = 0;

      if (item.type === 'customer') {
        if (snapshot.customers.some((c) => c.id === item.originalId)) {
          return { valid: false, reason: 'Bu müşteri zaten aktif müşteri listesinde mevcut.' };
        }
        updates[`customers/${item.originalId}`] = {
          ...item.data,
          id: item.originalId,
          updatedAt: nowIso,
        };
        updates[`trash/${item.id}`] = null;

        const relatedSet = new Set(item.relatedTrashIds || []);
        for (const t of trashList) {
          if (t.id === item.id) continue;
          const isRelated =
            relatedSet.has(t.id) ||
            t.parentCustomerId === item.originalId ||
            ((t.type === 'emanet' || t.type === 'debt') && t.data?.musteriId === item.originalId);
          if (!isRelated) continue;
          const tExp = new Date(t.expiresAt).getTime();
          if (Number.isFinite(tExp) && tExp <= nowMs) continue;
          if (t.type === 'emanet') {
            updates[`emanets/${t.originalId}`] = { ...t.data, id: t.originalId };
            updates[`trash/${t.id}`] = null;
            restoredEmanets++;
          } else if (t.type === 'debt') {
            updates[`debts/${t.originalId}`] = { ...t.data, id: t.originalId };
            updates[`trash/${t.id}`] = null;
            restoredDebts++;
          }
        }
      } else if (item.type === 'emanet') {
        const musteriId = String(item.data?.musteriId || '');
        if (!snapshot.customers.some((c) => c.id === musteriId)) {
          return {
            valid: false,
            reason: 'Bu emanet kaydının müşterisi aktif değil. Önce müşteriyi geri yüklemelisiniz.',
          };
        }
        if (snapshot.emanets.some((e) => e.id === item.originalId)) {
          return { valid: false, reason: 'Bu emanet hareketi zaten geri yüklenmiş.' };
        }
        updates[`emanets/${item.originalId}`] = { ...item.data, id: item.originalId };
        updates[`trash/${item.id}`] = null;
        restoredEmanets = 1;
      } else if (item.type === 'debt') {
        const musteriId = String(item.data?.musteriId || '');
        if (!snapshot.customers.some((c) => c.id === musteriId)) {
          return {
            valid: false,
            reason: 'Bu borç kaydının müşterisi aktif değil. Önce müşteriyi geri yüklemelisiniz.',
          };
        }
        if (snapshot.debts.some((d) => d.id === item.originalId)) {
          return { valid: false, reason: 'Bu borç hareketi zaten geri yüklenmiş.' };
        }
        updates[`debts/${item.originalId}`] = { ...item.data, id: item.originalId };
        updates[`trash/${item.id}`] = null;
        restoredDebts = 1;
      } else if (item.type === 'emanetType') {
        if (snapshot.emanetTypes.some((t) => t.id === item.originalId)) {
          return { valid: false, reason: 'Bu emanet türü zaten aktif türlerde mevcut.' };
        }
        updates[`emanetTypes/${item.originalId}`] = { ...item.data, id: item.originalId };
        updates[`trash/${item.id}`] = null;
      }

      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'trash',
        deterministicRecordId: item.id,
        musteriId: String(item.data?.musteriId || item.originalId || '__trash__'),
        mutationSentinelKey: sentinelKey,
        patchUpdates: updates,
        successMessage: 'Kayıt çöp kutusundan geri yüklendi.',
        responseData: { restoredEmanets, restoredDebts },
      };
    }

    case 'trash_delete_permanent': {
      const ids = command.trashIds.map((id) => id.trim()).filter(Boolean);
      if (ids.length === 0) {
        return { valid: false, reason: 'Silinecek çöp kutusu öğesi belirtilmedi.' };
      }
      const updates: Record<string, unknown> = {
        [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
      };
      for (const id of ids) {
        updates[`trash/${id}`] = null;
      }
      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'trash',
        deterministicRecordId: sentinelKey,
        musteriId: '__trash__',
        mutationSentinelKey: sentinelKey,
        patchUpdates: updates,
        successMessage: 'Seçili çöp kutusu kayıtları kalıcı olarak silindi.',
      };
    }

    case 'trash_empty': {
      const updates: Record<string, unknown> = {
        [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
      };
      for (const t of snapshot.trash || []) {
        updates[`trash/${t.id}`] = null;
      }
      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'trash',
        deterministicRecordId: sentinelKey,
        musteriId: '__trash__',
        mutationSentinelKey: sentinelKey,
        patchUpdates: updates,
        successMessage: 'Çöp kutusu boşaltıldı.',
      };
    }

    case 'settings_save': {
      const updates: Record<string, unknown> = {
        [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
      };
      for (const [key, val] of Object.entries(command.settings || {})) {
        if (val !== undefined) {
          updates[`settings/${key}`] = val;
        }
      }
      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'customers',
        deterministicRecordId: sentinelKey,
        musteriId: '__settings__',
        mutationSentinelKey: sentinelKey,
        patchUpdates: updates,
        successMessage: 'Ayarlar güncellendi.',
      };
    }

    case 'backup_import': {
      const { payload } = command;
      const updates: Record<string, unknown> = {
        [`katipMutations/${sentinelKey}`]: { actionId, epoch, completedAt: nowIso },
      };

      for (const oldC of snapshot.customers) updates[`customers/${oldC.id}`] = null;
      for (const oldE of snapshot.emanets) updates[`emanets/${oldE.id}`] = null;
      for (const oldD of snapshot.debts) updates[`debts/${oldD.id}`] = null;
      for (const oldT of snapshot.emanetTypes) updates[`emanetTypes/${oldT.id}`] = null;

      for (const [id, c] of Object.entries(payload.customers || {})) {
        updates[`customers/${id}`] = c;
      }
      for (const [id, e] of Object.entries(payload.emanets || {})) {
        updates[`emanets/${id}`] = e;
      }
      for (const [id, d] of Object.entries(payload.debts || {})) {
        updates[`debts/${id}`] = d;
      }
      for (const [id, t] of Object.entries(payload.emanetTypes || {})) {
        updates[`emanetTypes/${id}`] = t;
      }
      if (payload.settings && typeof payload.settings === 'object') {
        for (const [key, val] of Object.entries(payload.settings)) {
          if (val !== undefined) updates[`settings/${key}`] = val;
        }
      }

      return {
        valid: true,
        writeMode: 'patch',
        targetCollection: 'customers',
        deterministicRecordId: sentinelKey,
        musteriId: '__backup_import__',
        mutationSentinelKey: sentinelKey,
        patchUpdates: updates,
        successMessage: 'Yedek başarıyla geri yüklendi.',
      };
    }
  }
}
