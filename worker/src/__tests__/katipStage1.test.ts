import { describe, expect, it } from 'vitest';
import { calculateMusteriEmanetToplami } from '../../../src/lib/calculations.js';
import { KatipCoordinator, StaleEpochError } from '../coordinator';
import { base64UrlEncodeJson } from '../firebaseAuth';
import { evaluateKatipIntent } from '../katipCore';
import { MockRtdbAdapter } from '../rtdbRuleSimulator';
import type { LedgerSnapshot, SqlStorageLike } from '../types';
import { InMemoryWalBacking, InMemoryWalStore, SqliteWalStore } from '../walStore';

function makeServerCoordinatorToken(uid: string): string {
  const h = base64UrlEncodeJson({ alg: 'RS256', typ: 'JWT' });
  const p = base64UrlEncodeJson({ sub: uid, uid, katipCoordinator: true });
  return `${h}.${p}.mock_sig`;
}

function makeBrowserToken(uid: string): string {
  const h = base64UrlEncodeJson({ alg: 'RS256', typ: 'JWT' });
  const p = base64UrlEncodeJson({ sub: uid, uid });
  return `${h}.${p}.mock_sig`;
}

function createSampleSnapshot(): LedgerSnapshot {
  const now = '2026-11-27T10:00:00.000Z';
  return {
    customers: [
      {
        id: 'c1',
        ad: 'Ahmet',
        soyad: 'Yılmaz',
        telefon: '05551112233',
        email: '',
        adres: '',
        not: '',
        sira: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'c2',
        ad: 'Mehmet',
        soyad: 'Kaya',
        telefon: '05554445566',
        email: '',
        adres: '',
        not: '',
        sira: 2,
        createdAt: now,
        updatedAt: now,
      },
    ],
    emanetTypes: [
      {
        id: 't_22k',
        isim: '22 Ayar Altın',
        takipSekli: 'gram',
        sembol: '22K',
        renk: '#B38B3F',
        aciklama: '',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 't_tl',
        isim: 'Türk Lirası',
        takipSekli: 'TL',
        sembol: '₺',
        renk: '#2F6F4E',
        aciklama: '',
        createdAt: now,
        updatedAt: now,
      },
    ],
    emanets: [
      {
        id: 'e_init_1',
        musteriId: 'c1',
        turId: 't_22k',
        islemTipi: 'emanet-birak',
        miktar: 10,
        aciklama: 'Başlangıç emanet',
        tarih: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'e_init_2',
        musteriId: 'c2',
        turId: 't_22k',
        islemTipi: 'emanet-birak',
        miktar: 8,
        aciklama: 'Mehmet emanet',
        tarih: now,
        createdAt: now,
        updatedAt: now,
      },
    ],
    debts: [
      {
        id: 'd_init_1',
        musteriId: 'c1',
        turId: 't_tl',
        islemTipi: 'borc-ver',
        miktar: 1500,
        aciklama: 'İşçilik borcu',
        tarih: now,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

describe('KÂTİP Shared Core, Durable Object Queue, WAL Recovery & Security Tests', () => {
  it('evaluates read queries and mutation previews using real calculations.js and validators.ts', () => {
    const snapshot = createSampleSnapshot();
    const now = new Date('2026-11-27T12:00:00.000Z');

    const balanceQuery = evaluateKatipIntent({
      intent: { intent: 'query_customer_balance', customerQuery: 'Ahmet Yilmaz' },
      snapshot,
      uid: 'u1',
      source: 'web',
      actionId: 'q1',
      now,
    });
    expect(balanceQuery.kind).toBe('query_result');
    expect(balanceQuery.message).toContain('22 Ayar Altın');
    expect(balanceQuery.message).toContain('10,00 gram');
    expect(balanceQuery.message).toContain('1.500,00 TL');

    const invalidReturn = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 ayar',
        emanetIslemTipi: 'emanet-al',
        amount: 15,
      },
      snapshot,
      uid: 'u1',
      source: 'telegram',
      actionId: 'act_over',
      now,
    });
    expect(invalidReturn.kind).toBe('validation_error');

    const validReturn = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 ayar',
        emanetIslemTipi: 'emanet-al',
        amount: 6,
      },
      snapshot,
      uid: 'u1',
      source: 'telegram',
      actionId: 'act_valid',
      now,
    });
    expect(validReturn.kind).toBe('needs_confirmation');
    expect(validReturn.pendingAction?.deterministicRecordId).toBe('katip_act_valid');
  });

  it('serializes two concurrent returns for the same customer (6g + 6g on 10g balance): first succeeds, second fails', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    const backing = new InMemoryWalBacking();
    const wal = new InMemoryWalStore(backing);
    const coordinator = new KatipCoordinator({
      uid,
      wal,
      rtdb,
      getAuthToken: async () => makeServerCoordinatorToken(uid),
    });

    const snapshot = await rtdb.fetchSnapshot(uid);
    const p1 = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-al',
        amount: 6,
      },
      snapshot,
      uid,
      source: 'web',
      actionId: 'a1',
    });
    const p2 = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-al',
        amount: 6,
      },
      snapshot,
      uid,
      source: 'telegram',
      actionId: 'a2',
    });

    await coordinator.registerPendingAction(p1.pendingAction!);
    await coordinator.registerPendingAction(p2.pendingAction!);

    // Fire both concurrently
    const [res1, res2] = await Promise.all([
      coordinator.confirmPendingAction('a1'),
      coordinator.confirmPendingAction('a2'),
    ]);

    expect(res1.ok).toBe(true);
    expect(res1.status).toBe('completed');
    expect(res2.ok).toBe(false);
    expect(res2.status).toBe('rejected');

    const after = await rtdb.fetchSnapshot(uid);
    const remaining = calculateMusteriEmanetToplami(after.emanets, 'c1')['t_22k'];
    expect(remaining).toBe(4);
    expect(Object.keys(rtdb.getRawUserStore(uid).katipLogs)).toEqual(['a1']);
  });

  it('blocks late timed-out PUT via katipRevoked barrier when PUT arrives after revocation', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    const coordinator = new KatipCoordinator({
      uid,
      wal: new InMemoryWalStore(),
      rtdb,
      getAuthToken: async () => makeServerCoordinatorToken(uid),
    });

    const snapshot = await rtdb.fetchSnapshot(uid);
    const pA = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-al',
        amount: 6,
      },
      snapshot,
      uid,
      source: 'telegram',
      actionId: 'late_A',
    });
    const pB = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-al',
        amount: 6,
      },
      snapshot,
      uid,
      source: 'web',
      actionId: 'next_B',
    });

    await coordinator.registerPendingAction(pA.pendingAction!);
    await coordinator.registerPendingAction(pB.pendingAction!);

    // Simulate PUT for A timing out on client while packet arrives later
    rtdb.nextPutBehavior = 'timeout_and_arrive_after_revoke';
    const resA = await coordinator.confirmPendingAction('late_A');

    expect(resA.ok).toBe(false);
    expect(resA.status).toBe('aborted_revoked');
    expect(rtdb.getRawUserStore(uid).katipRevoked['katip_late_A']).toBe(true);

    // Delayed PUT finally reaches Firebase servers AFTER revoke -> MUST be rejected by RTDB rules!
    const delayedDelivery = rtdb.deliverPendingDelayedPut(uid);
    expect(delayedDelivery.allowed).toBe(false);
    expect(rtdb.lateRejectedAttempts).toHaveLength(1);
    expect(rtdb.lateSucceededAttempts).toHaveLength(0);

    // Now B runs safely against uncorrupted 10g balance
    const resB = await coordinator.confirmPendingAction('next_B');
    expect(resB.ok).toBe(true);
    const after = await rtdb.fetchSnapshot(uid);
    expect(calculateMusteriEmanetToplami(after.emanets, 'c1')['t_22k']).toBe(4);
  });

  it('settles timed-out PUT that DID land before katipRevoked so next operation sees the updated balance', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    const coordinator = new KatipCoordinator({
      uid,
      wal: new InMemoryWalStore(),
      rtdb,
      getAuthToken: async () => makeServerCoordinatorToken(uid),
    });

    const snapshot = await rtdb.fetchSnapshot(uid);
    const pA = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-al',
        amount: 6,
      },
      snapshot,
      uid,
      source: 'web',
      actionId: 'landed_A',
    });
    const pB = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-al',
        amount: 6,
      },
      snapshot,
      uid,
      source: 'telegram',
      actionId: 'after_A',
    });

    await coordinator.registerPendingAction(pA.pendingAction!);
    await coordinator.registerPendingAction(pB.pendingAction!);

    rtdb.nextPutBehavior = 'timeout_and_land_before_revoke';
    const resA = await coordinator.confirmPendingAction('landed_A');
    expect(resA.ok).toBe(true);
    expect(resA.status).toBe('completed');

    // B sees only 4g left and MUST be rejected
    const resB = await coordinator.confirmPendingAction('after_A');
    expect(resB.ok).toBe(false);
    expect(resB.status).toBe('rejected');

    const after = await rtdb.fetchSnapshot(uid);
    expect(calculateMusteriEmanetToplami(after.emanets, 'c1')['t_22k']).toBe(4);
  });

  it('blocks next operation when previous uncertain write cannot be settled via katipRevoked', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    const backing = new InMemoryWalBacking();
    const wal = new InMemoryWalStore(backing);
    // Inject leftover WRITING_RTDB crash state
    wal.upsertWalEntry({
      actionId: 'stuck_1',
      uid,
      musteriId: 'c1',
      epoch: wal.nextFencingEpoch(),
      operationType: 'emanet-al',
      targetCollection: 'emanets',
      deterministicRecordId: 'katip_stuck_1',
      payloadJson: '{}',
      status: 'WRITING_RTDB',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const coordinator = new KatipCoordinator({
      uid,
      wal,
      rtdb,
      getAuthToken: async () => makeServerCoordinatorToken(uid),
    });

    const snapshot = await rtdb.fetchSnapshot(uid);
    const pB = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-al',
        amount: 2,
      },
      snapshot,
      uid,
      source: 'web',
      actionId: 'blocked_B',
    });
    await coordinator.registerPendingAction(pB.pendingAction!);

    // Revocation barrier cannot reach Firebase -> next transaction MUST be blocked
    rtdb.revokeFailMode = true;
    const blockedRes = await coordinator.confirmPendingAction('blocked_B');
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.status).toBe('barrier_blocked');

    // Once Firebase recovers, barrier resolves stuck_1 safely and blocked_B executes cleanly
    rtdb.revokeFailMode = false;
    const okRes = await coordinator.confirmPendingAction('blocked_B');
    expect(okRes.ok).toBe(true);
    expect(wal.getWalEntry('stuck_1')?.status).toBe('ABORTED_REVOKED');
  });

  it('rejects stale epoch before RTDB PUT if current epoch advanced', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    const backing = new InMemoryWalBacking();
    const wal = new InMemoryWalStore(backing);
    const coordinator = new KatipCoordinator({
      uid,
      wal,
      rtdb,
      getAuthToken: async () => makeServerCoordinatorToken(uid),
      hooks: {
        onBeforeFinancialPut: (_entry, assertValid) => {
          // Simulate newer epoch taking over before PUT
          wal.nextFencingEpoch();
          assertValid();
        },
      },
    });

    const snapshot = await rtdb.fetchSnapshot(uid);
    const p = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-birak',
        amount: 5,
      },
      snapshot,
      uid,
      source: 'web',
      actionId: 'stale_act',
    });
    await coordinator.registerPendingAction(p.pendingAction!);

    const res = await coordinator.confirmPendingAction('stale_act');
    expect(res.ok).toBe(false);
    expect(res.message).toContain('Eski epoch reddedildi');
    expect(rtdb.putCallCount).toBe(0);
    expect(() => coordinator.assertActiveEpoch('stale_act', 1)).toThrow(StaleEpochError);
  });

  it('recovers safely when Worker/DO crashes right after financial PUT before audit log, without duplicate record', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    const sharedPersistentBacking = new InMemoryWalBacking();
    const crashingCoordinator = new KatipCoordinator({
      uid,
      wal: new InMemoryWalStore(sharedPersistentBacking),
      rtdb,
      getAuthToken: async () => makeServerCoordinatorToken(uid),
      hooks: {
        onAfterFinancialPutBeforeLog: () => {
          throw new Error('SIMULATED_DO_CRASH_AFTER_PUT');
        },
      },
    });

    const snapshot = await rtdb.fetchSnapshot(uid);
    const p = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-birak',
        amount: 5,
      },
      snapshot,
      uid,
      source: 'telegram',
      actionId: 'crash_act',
    });
    await crashingCoordinator.registerPendingAction(p.pendingAction!);

    // Notice confirmPendingAction catches non-barrier error after RECORD_WRITTEN;
    // simulate sudden hard crash by inspecting persisted WAL before recovery:
    await expect(crashingCoordinator.confirmPendingAction('crash_act')).resolves.toBeDefined();
    // Force WAL back to RECORD_WRITTEN as if process terminated abruptly at hook before catch block
    sharedPersistentBacking.walEntries.get('crash_act')!.status = 'RECORD_WRITTEN';
    sharedPersistentBacking.pendingActions.get('crash_act')!.status = 'processing';
    const putsBeforeRestart = rtdb.putCallCount;

    // Restart new Coordinator instance on same persistent WAL backing
    const restartedCoordinator = new KatipCoordinator({
      uid,
      wal: new InMemoryWalStore(sharedPersistentBacking),
      rtdb,
      getAuthToken: async () => makeServerCoordinatorToken(uid),
    });

    await restartedCoordinator.enqueueExclusive(async () => {
      await restartedCoordinator.reconcileUncertainTransactions();
    });

    // Must NOT write a second financial PUT; must complete log and WAL!
    expect(rtdb.putCallCount).toBe(putsBeforeRestart);
    expect(sharedPersistentBacking.walEntries.get('crash_act')?.status).toBe('COMPLETED');
    expect(rtdb.getRawUserStore(uid).katipLogs['crash_act']).toBeDefined();

    const after = await rtdb.fetchSnapshot(uid);
    expect(calculateMusteriEmanetToplami(after.emanets, 'c1')['t_22k']).toBe(15);
  });

  it('handles Telegram updateId 4-state lifecycle: ignores duplicates and recovers crashed update without second financial write', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    const backing = new InMemoryWalBacking();
    let clockMs = 1_800_000_000_000;
    const makeCoord = () =>
      new KatipCoordinator({
        uid,
        wal: new InMemoryWalStore(backing),
        rtdb,
        getAuthToken: async () => makeServerCoordinatorToken(uid),
        nowFn: () => clockMs,
      });

    const coord1 = makeCoord();
    const snapshot = await rtdb.fetchSnapshot(uid);
    const p = evaluateKatipIntent({
      intent: {
        intent: 'mutate_emanet',
        customerQuery: 'Ahmet',
        typeQuery: '22 Ayar Altın',
        emanetIslemTipi: 'emanet-birak',
        amount: 3,
      },
      snapshot,
      uid,
      source: 'telegram',
      actionId: 'tg_act_1',
      now: new Date(clockMs),
    });
    await coord1.registerPendingAction(p.pendingAction!);

    // Case A: Simulate worker crash mid-flight while confirmPendingAction already succeeded
    await expect(
      coord1.processTelegramUpdate({
        updateId: 777001,
        fromId: '123456',
        chatId: '123456',
        linkedActionId: 'tg_act_1',
        leaseDurationMs: 25_000,
        handler: async () => {
          const outcome = await coord1.confirmPendingAction('tg_act_1');
          expect(outcome.ok).toBe(true);
          throw new Error('SIMULATED_CRASH_BEFORE_TELEGRAM_REPLY');
        },
      }),
    ).rejects.toThrow('SIMULATED_CRASH_BEFORE_TELEGRAM_REPLY');

    // Lease still valid at +5s -> parallel duplicate ignored while lease active (if manually left processing)
    backing.telegramUpdates.get(777001)!.status = 'processing';
    clockMs += 5_000;
    const inFlightRes = await coord1.processTelegramUpdate({
      updateId: 777001,
      fromId: '123456',
      chatId: '123456',
      linkedActionId: 'tg_act_1',
      handler: async () => coord1.confirmPendingAction('tg_act_1'),
    });
    expect(inFlightRes.status).toBe('in_flight_ignored');

    // Lease expires (+30s) -> Telegram retries webhook on restarted coordinator -> recovers idempotently!
    clockMs += 30_000;
    const coord2 = makeCoord();
    const retryRes = await coord2.processTelegramUpdate({
      updateId: 777001,
      fromId: '123456',
      chatId: '123456',
      linkedActionId: 'tg_act_1',
      handler: async (rec) => coord2.confirmPendingAction(rec.linkedActionId!),
    });
    expect(retryRes.status).toBe('completed');
    expect(retryRes.actionOutcome?.idempotentReplay).toBe(true);

    // Another duplicate webhook after completion -> ignored completely
    const dupRes = await coord2.processTelegramUpdate({
      updateId: 777001,
      fromId: '123456',
      chatId: '123456',
      linkedActionId: 'tg_act_1',
      handler: async (rec) => coord2.confirmPendingAction(rec.linkedActionId!),
    });
    expect(dupRes.status).toBe('duplicate_ignored');

    // Balance increased by 3g ONLY ONCE (10 + 3 = 13)
    const after = await rtdb.fetchSnapshot(uid);
    expect(calculateMusteriEmanetToplami(after.emanets, 'c1')['t_22k']).toBe(13);
  });

  it('rejects unauthorized browser-token writes directly on MockRtdbAdapter and executes SqliteWalStore parameterized SQL', async () => {
    const uid = 'u1';
    const rtdb = new MockRtdbAdapter();
    rtdb.seedUser(uid, createSampleSnapshot());

    await expect(
      rtdb.putRecord(uid, 'emanets', 'hack_1', { id: 'hack_1' }, makeBrowserToken(uid)),
    ).rejects.toThrow('katipCoordinator');

    // Verify SqliteWalStore calls sql.exec with parameterized bindings
    const sqlQueries: Array<{ query: string; bindings: unknown[] }> = [];
    const mockSql: SqlStorageLike = {
      exec(query: string, ...bindings: unknown[]) {
        sqlQueries.push({ query, bindings });
        if (query.includes('SELECT current_epoch')) {
          return { toArray: () => [{ current_epoch: 1 }], one: () => ({ current_epoch: 1 }) } as never;
        }
        return { toArray: () => [], one: () => null } as never;
      },
    };
    const sqliteStore = new SqliteWalStore(mockSql);
    sqliteStore.initSchema();
    const nextEpoch = sqliteStore.nextFencingEpoch(12345);
    expect(nextEpoch).toBe(2);
    expect(sqlQueries.some((q) => q.query.includes('UPDATE fencing_state SET current_epoch = ?'))).toBe(
      true,
    );
  });
});
