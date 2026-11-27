import type {
  PendingActionInput,
  PendingActionStatus,
  SqlStorageLike,
  StoredPendingAction,
  TargetCollection,
  TelegramUpdateRecord,
  TelegramUpdateStatus,
  WalEntry,
  WalStatus,
} from './types';

export interface WalStore {
  initSchema(): void;
  nextFencingEpoch(now?: number): number;
  getCurrentFencingEpoch(): number;

  savePendingAction(input: PendingActionInput, now?: number): StoredPendingAction;
  getPendingAction(actionId: string): StoredPendingAction | null;
  updatePendingActionStatus(
    actionId: string,
    status: PendingActionStatus,
    resultMessage?: string,
    now?: number,
  ): void;

  upsertWalEntry(entry: WalEntry): void;
  getWalEntry(actionId: string): WalEntry | null;
  updateWalStatus(
    actionId: string,
    status: WalStatus,
    errorMessage?: string,
    now?: number,
  ): void;
  listUnreconciledWalEntries(): WalEntry[];

  getTelegramUpdate(updateId: number): TelegramUpdateRecord | null;
  upsertTelegramUpdate(record: TelegramUpdateRecord): void;
}

/**
 * Durable Object SQLite storage implementation using parameterized SQL queries.
 */
export class SqliteWalStore implements WalStore {
  private readonly sql: SqlStorageLike;

  constructor(sql: SqlStorageLike) {
    this.sql = sql;
  }

  public initSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS fencing_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        current_epoch INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.sql.exec(
      'INSERT OR IGNORE INTO fencing_state (id, current_epoch, updated_at) VALUES (1, 0, ?)',
      Date.now(),
    );
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS pending_actions (
        action_id TEXT PRIMARY KEY,
        uid TEXT NOT NULL,
        source TEXT NOT NULL,
        summary TEXT NOT NULL,
        musteri_id TEXT NOT NULL,
        target_collection TEXT NOT NULL,
        deterministic_record_id TEXT NOT NULL,
        operation_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        result_message TEXT
      );
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS tx_wal (
        action_id TEXT PRIMARY KEY,
        uid TEXT NOT NULL,
        musteri_id TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        operation_type TEXT NOT NULL,
        target_collection TEXT NOT NULL,
        deterministic_record_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS telegram_updates (
        update_id INTEGER PRIMARY KEY,
        uid TEXT NOT NULL,
        from_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL,
        linked_action_id TEXT,
        lease_expires_at INTEGER NOT NULL,
        error_message TEXT,
        retryable INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  public getCurrentFencingEpoch(): number {
    const row = this.sql
      .exec<{ current_epoch: number }>('SELECT current_epoch FROM fencing_state WHERE id = 1')
      .toArray()[0];
    return row ? Number(row.current_epoch) : 0;
  }

  public nextFencingEpoch(now = Date.now()): number {
    const next = this.getCurrentFencingEpoch() + 1;
    this.sql.exec(
      'UPDATE fencing_state SET current_epoch = ?, updated_at = ? WHERE id = 1',
      next,
      now,
    );
    return next;
  }

  public savePendingAction(input: PendingActionInput, now = Date.now()): StoredPendingAction {
    const stored: StoredPendingAction = {
      actionId: input.actionId,
      uid: input.uid,
      source: input.source,
      summary: input.summary,
      musteriId: input.musteriId,
      targetCollection: input.targetCollection,
      deterministicRecordId: input.deterministicRecordId,
      operationType: input.operationType,
      payloadJson: JSON.stringify(input.payload),
      status: 'pending',
      expiresAt: input.expiresAt,
      createdAt: now,
      updatedAt: now,
    };

    this.sql.exec(
      `INSERT OR REPLACE INTO pending_actions (
        action_id, uid, source, summary, musteri_id, target_collection,
        deterministic_record_id, operation_type, payload_json, status,
        expires_at, created_at, updated_at, result_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      stored.actionId,
      stored.uid,
      stored.source,
      stored.summary,
      stored.musteriId,
      stored.targetCollection,
      stored.deterministicRecordId,
      stored.operationType,
      stored.payloadJson,
      stored.status,
      stored.expiresAt,
      stored.createdAt,
      stored.updatedAt,
    );

    return stored;
  }

  public getPendingAction(actionId: string): StoredPendingAction | null {
    const row = this.sql
      .exec<Record<string, unknown>>('SELECT * FROM pending_actions WHERE action_id = ?', actionId)
      .toArray()[0];
    if (!row) return null;
    return {
      actionId: String(row.action_id),
      uid: String(row.uid),
      source: row.source === 'telegram' ? 'telegram' : 'web',
      summary: String(row.summary),
      musteriId: String(row.musteri_id),
      targetCollection: row.target_collection as TargetCollection,
      deterministicRecordId: String(row.deterministic_record_id),
      operationType: String(row.operation_type),
      payloadJson: String(row.payload_json),
      status: row.status as PendingActionStatus,
      expiresAt: Number(row.expires_at),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      resultMessage: row.result_message ? String(row.result_message) : undefined,
    };
  }

  public updatePendingActionStatus(
    actionId: string,
    status: PendingActionStatus,
    resultMessage?: string,
    now = Date.now(),
  ): void {
    this.sql.exec(
      'UPDATE pending_actions SET status = ?, result_message = ?, updated_at = ? WHERE action_id = ?',
      status,
      resultMessage ?? null,
      now,
      actionId,
    );
  }

  public upsertWalEntry(entry: WalEntry): void {
    this.sql.exec(
      `INSERT OR REPLACE INTO tx_wal (
        action_id, uid, musteri_id, epoch, operation_type, target_collection,
        deterministic_record_id, payload_json, status, error_message, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.actionId,
      entry.uid,
      entry.musteriId,
      entry.epoch,
      entry.operationType,
      entry.targetCollection,
      entry.deterministicRecordId,
      entry.payloadJson,
      entry.status,
      entry.errorMessage ?? null,
      entry.createdAt,
      entry.updatedAt,
    );
  }

  public getWalEntry(actionId: string): WalEntry | null {
    const row = this.sql
      .exec<Record<string, unknown>>('SELECT * FROM tx_wal WHERE action_id = ?', actionId)
      .toArray()[0];
    return row ? this.mapWalRow(row) : null;
  }

  public updateWalStatus(
    actionId: string,
    status: WalStatus,
    errorMessage?: string,
    now = Date.now(),
  ): void {
    this.sql.exec(
      'UPDATE tx_wal SET status = ?, error_message = ?, updated_at = ? WHERE action_id = ?',
      status,
      errorMessage ?? null,
      now,
      actionId,
    );
  }

  public listUnreconciledWalEntries(): WalEntry[] {
    const rows = this.sql
      .exec<Record<string, unknown>>(
        `SELECT * FROM tx_wal WHERE status IN ('WRITING_RTDB', 'UNCERTAIN_RECONCILING', 'RECORD_WRITTEN', 'LOGGED') ORDER BY created_at ASC`,
      )
      .toArray();
    return rows.map((r) => this.mapWalRow(r));
  }

  private mapWalRow(row: Record<string, unknown>): WalEntry {
    return {
      actionId: String(row.action_id),
      uid: String(row.uid),
      musteriId: String(row.musteri_id),
      epoch: Number(row.epoch),
      operationType: String(row.operation_type),
      targetCollection: row.target_collection as TargetCollection,
      deterministicRecordId: String(row.deterministic_record_id),
      payloadJson: String(row.payload_json),
      status: row.status as WalStatus,
      errorMessage: row.error_message ? String(row.error_message) : undefined,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  public getTelegramUpdate(updateId: number): TelegramUpdateRecord | null {
    const row = this.sql
      .exec<Record<string, unknown>>('SELECT * FROM telegram_updates WHERE update_id = ?', updateId)
      .toArray()[0];
    if (!row) return null;
    return {
      updateId: Number(row.update_id),
      uid: String(row.uid),
      fromId: String(row.from_id),
      chatId: String(row.chat_id),
      status: row.status as TelegramUpdateStatus,
      attemptCount: Number(row.attempt_count),
      linkedActionId: row.linked_action_id ? String(row.linked_action_id) : undefined,
      leaseExpiresAt: Number(row.lease_expires_at),
      errorMessage: row.error_message ? String(row.error_message) : undefined,
      retryable: Boolean(row.retryable),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  public upsertTelegramUpdate(record: TelegramUpdateRecord): void {
    this.sql.exec(
      `INSERT OR REPLACE INTO telegram_updates (
        update_id, uid, from_id, chat_id, status, attempt_count,
        linked_action_id, lease_expires_at, error_message, retryable,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      record.updateId,
      record.uid,
      record.fromId,
      record.chatId,
      record.status,
      record.attemptCount,
      record.linkedActionId ?? null,
      record.leaseExpiresAt,
      record.errorMessage ?? null,
      record.retryable ? 1 : 0,
      record.createdAt,
      record.updatedAt,
    );
  }
}

/**
 * Persistent in-memory backing store used in Stage 1 crash/restart and concurrency tests
 * so a newly instantiated KatipCoordinator can simulate Durable Object restart over the same disk state.
 */
export class InMemoryWalBacking {
  public currentEpoch = 0;
  public readonly pendingActions = new Map<string, StoredPendingAction>();
  public readonly walEntries = new Map<string, WalEntry>();
  public readonly telegramUpdates = new Map<number, TelegramUpdateRecord>();
}

export class InMemoryWalStore implements WalStore {
  private readonly backing: InMemoryWalBacking;

  constructor(backing = new InMemoryWalBacking()) {
    this.backing = backing;
  }

  public getBacking(): InMemoryWalBacking {
    return this.backing;
  }

  public initSchema(): void {
    // No-op for in-memory backing
  }

  public getCurrentFencingEpoch(): number {
    return this.backing.currentEpoch;
  }

  public nextFencingEpoch(): number {
    this.backing.currentEpoch += 1;
    return this.backing.currentEpoch;
  }

  public savePendingAction(input: PendingActionInput, now = Date.now()): StoredPendingAction {
    const stored: StoredPendingAction = {
      actionId: input.actionId,
      uid: input.uid,
      source: input.source,
      summary: input.summary,
      musteriId: input.musteriId,
      targetCollection: input.targetCollection,
      deterministicRecordId: input.deterministicRecordId,
      operationType: input.operationType,
      payloadJson: JSON.stringify(input.payload),
      status: 'pending',
      expiresAt: input.expiresAt,
      createdAt: now,
      updatedAt: now,
    };
    this.backing.pendingActions.set(input.actionId, { ...stored });
    return stored;
  }

  public getPendingAction(actionId: string): StoredPendingAction | null {
    const found = this.backing.pendingActions.get(actionId);
    return found ? { ...found } : null;
  }

  public updatePendingActionStatus(
    actionId: string,
    status: PendingActionStatus,
    resultMessage?: string,
    now = Date.now(),
  ): void {
    const existing = this.backing.pendingActions.get(actionId);
    if (!existing) return;
    this.backing.pendingActions.set(actionId, {
      ...existing,
      status,
      resultMessage,
      updatedAt: now,
    });
  }

  public upsertWalEntry(entry: WalEntry): void {
    this.backing.walEntries.set(entry.actionId, { ...entry });
  }

  public getWalEntry(actionId: string): WalEntry | null {
    const found = this.backing.walEntries.get(actionId);
    return found ? { ...found } : null;
  }

  public updateWalStatus(
    actionId: string,
    status: WalStatus,
    errorMessage?: string,
    now = Date.now(),
  ): void {
    const existing = this.backing.walEntries.get(actionId);
    if (!existing) return;
    this.backing.walEntries.set(actionId, {
      ...existing,
      status,
      errorMessage,
      updatedAt: now,
    });
  }

  public listUnreconciledWalEntries(): WalEntry[] {
    const active: WalEntry[] = [];
    for (const entry of this.backing.walEntries.values()) {
      if (
        entry.status === 'WRITING_RTDB' ||
        entry.status === 'UNCERTAIN_RECONCILING' ||
        entry.status === 'RECORD_WRITTEN' ||
        entry.status === 'LOGGED'
      ) {
        active.push({ ...entry });
      }
    }
    active.sort((a, b) => a.createdAt - b.createdAt);
    return active;
  }

  public getTelegramUpdate(updateId: number): TelegramUpdateRecord | null {
    const found = this.backing.telegramUpdates.get(updateId);
    return found ? { ...found } : null;
  }

  public upsertTelegramUpdate(record: TelegramUpdateRecord): void {
    this.backing.telegramUpdates.set(record.updateId, { ...record });
  }
}
