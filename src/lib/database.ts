import { get, push, ref, remove, set, update } from 'firebase/database';
import { db } from './firebase';
import { normalizeTakipSekli } from './calculations';
import type {
  AppSettings,
  Customer,
  DebtRecord,
  EmanetRecord,
  EmanetType,
  TrashRecord,
} from '../types';
import type { ParsedBackupPayload } from './validators';

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function assertOnlineAndDb(isRtdbConnected: boolean) {
  if (!db) {
    throw new Error('Firebase veritabanı bağlantısı yapılandırılmamış.');
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('İnternet bağlantısı yok. Çevrimdışıyken değişiklik kaydedilemez.');
  }
  if (!isRtdbConnected) {
    throw new Error('Veritabanı sunucusuna şu anda ulaşılamıyor. Lütfen bağlantınızı kontrol edin.');
  }
}

export function generateRecordId(uid: string, collection: string): string {
  if (!db) {
    return `${collection}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  const newRef = push(ref(db, `users/${uid}/${collection}`));
  return newRef.key || `${collection}_${Date.now()}`;
}

export async function saveCustomer(
  uid: string,
  customer: Customer,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  await set(ref(db!, `users/${uid}/customers/${customer.id}`), customer);
}

export async function updateCustomerFields(
  uid: string,
  customerId: string,
  patch: Partial<Customer>,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  await update(ref(db!, `users/${uid}/customers/${customerId}`), {
    ...patch,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteCustomerWithRelatedToTrash(
  uid: string,
  customer: Customer,
  relatedEmanets: EmanetRecord[],
  relatedDebts: DebtRecord[],
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  const now = new Date();
  const deletedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + TRASH_RETENTION_MS).toISOString();

  const updates: Record<string, unknown> = {};
  updates[`customers/${customer.id}`] = null;

  const relatedTrashIds: string[] = [];

  for (const e of relatedEmanets) {
    const trashId = generateRecordId(uid, 'trash');
    relatedTrashIds.push(trashId);
    updates[`emanets/${e.id}`] = null;
    updates[`trash/${trashId}`] = {
      id: trashId,
      originalId: e.id,
      type: 'emanet',
      data: e,
      parentCustomerId: customer.id,
      deletedAt,
      expiresAt,
    };
  }

  for (const d of relatedDebts) {
    const trashId = generateRecordId(uid, 'trash');
    relatedTrashIds.push(trashId);
    updates[`debts/${d.id}`] = null;
    updates[`trash/${trashId}`] = {
      id: trashId,
      originalId: d.id,
      type: 'debt',
      data: d,
      parentCustomerId: customer.id,
      deletedAt,
      expiresAt,
    };
  }

  const customerTrashId = generateRecordId(uid, 'trash');
  updates[`trash/${customerTrashId}`] = {
    id: customerTrashId,
    originalId: customer.id,
    type: 'customer',
    data: customer,
    relatedTrashIds,
    relatedSummary: {
      emanets: relatedEmanets.length,
      debts: relatedDebts.length,
    },
    deletedAt,
    expiresAt,
  };

  await update(ref(db!, `users/${uid}`), updates);
}

export async function saveEmanetType(
  uid: string,
  emanetType: EmanetType,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  const clean: EmanetType = {
    ...emanetType,
    takipSekli: normalizeTakipSekli(emanetType.takipSekli),
  };
  await set(ref(db!, `users/${uid}/emanetTypes/${clean.id}`), clean);
}

export async function deleteEmanetTypeToTrash(
  uid: string,
  emanetType: EmanetType,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  const now = new Date();
  const trashId = generateRecordId(uid, 'trash');
  const updates: Record<string, unknown> = {
    [`emanetTypes/${emanetType.id}`]: null,
    [`trash/${trashId}`]: {
      id: trashId,
      originalId: emanetType.id,
      type: 'emanetType',
      data: emanetType,
      deletedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + TRASH_RETENTION_MS).toISOString(),
    },
  };
  await update(ref(db!, `users/${uid}`), updates);
}

export async function saveEmanetRecord(
  uid: string,
  record: EmanetRecord,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  await set(ref(db!, `users/${uid}/emanets/${record.id}`), {
    ...record,
    miktar: Number(record.miktar),
  });
}

export async function deleteEmanetToTrash(
  uid: string,
  record: EmanetRecord,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  const now = new Date();
  const trashId = generateRecordId(uid, 'trash');
  const updates: Record<string, unknown> = {
    [`emanets/${record.id}`]: null,
    [`trash/${trashId}`]: {
      id: trashId,
      originalId: record.id,
      type: 'emanet',
      data: record,
      deletedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + TRASH_RETENTION_MS).toISOString(),
    },
  };
  await update(ref(db!, `users/${uid}`), updates);
}

export async function saveDebtRecord(
  uid: string,
  record: DebtRecord,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  await set(ref(db!, `users/${uid}/debts/${record.id}`), {
    ...record,
    miktar: Number(record.miktar),
  });
}

export async function deleteDebtToTrash(
  uid: string,
  record: DebtRecord,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  const now = new Date();
  const trashId = generateRecordId(uid, 'trash');
  const updates: Record<string, unknown> = {
    [`debts/${record.id}`]: null,
    [`trash/${trashId}`]: {
      id: trashId,
      originalId: record.id,
      type: 'debt',
      data: record,
      deletedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + TRASH_RETENTION_MS).toISOString(),
    },
  };
  await update(ref(db!, `users/${uid}`), updates);
}

export async function restoreTrashRecord(
  uid: string,
  item: TrashRecord,
  allTrash: TrashRecord[],
  activeCustomers: Customer[],
  isRtdbConnected: boolean,
): Promise<{ restoredEmanets: number; restoredDebts: number }> {
  assertOnlineAndDb(isRtdbConnected);

  // Prevent double restore by verifying trash item still exists in RTDB
  const trashSnap = await get(ref(db!, `users/${uid}/trash/${item.id}`));
  if (!trashSnap.exists()) {
    throw new Error('Bu kayıt zaten geri yüklenmiş veya kalıcı olarak silinmiş.');
  }

  const nowMs = Date.now();
  const expMs = new Date(item.expiresAt).getTime();
  if (Number.isFinite(expMs) && expMs <= nowMs) {
    throw new Error('Süresi dolmuş kayıt geri yüklenemez.');
  }

  const updates: Record<string, unknown> = {};
  let restoredEmanets = 0;
  let restoredDebts = 0;

  if (item.type === 'customer') {
    const existingCustomer = activeCustomers.find((c) => c.id === item.originalId);
    if (existingCustomer) {
      throw new Error('Bu müşteri zaten aktif müşteri listesinde mevcut.');
    }
    updates[`customers/${item.originalId}`] = {
      ...item.data,
      id: item.originalId,
      updatedAt: new Date().toISOString(),
    };
    updates[`trash/${item.id}`] = null;

    // Restore related emanet and debt trash items linked to this customer
    const relatedIdsSet = new Set(item.relatedTrashIds || []);
    for (const t of allTrash) {
      if (t.id === item.id) continue;
      const isRelated =
        relatedIdsSet.has(t.id) ||
        t.parentCustomerId === item.originalId ||
        ((t.type === 'emanet' || t.type === 'debt') &&
          t.data &&
          t.data.musteriId === item.originalId);

      if (!isRelated) continue;
      const tExpMs = new Date(t.expiresAt).getTime();
      if (Number.isFinite(tExpMs) && tExpMs <= nowMs) continue;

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
    const customerActive = activeCustomers.some((c) => c.id === musteriId);
    if (!customerActive) {
      throw new Error(
        'Bu emanet kaydının müşterisi aktif değil. Önce müşteriyi geri yüklemelisiniz.',
      );
    }
    const existing = await get(ref(db!, `users/${uid}/emanets/${item.originalId}`));
    if (existing.exists()) {
      throw new Error('Bu emanet hareketi zaten geri yüklenmiş.');
    }
    updates[`emanets/${item.originalId}`] = { ...item.data, id: item.originalId };
    updates[`trash/${item.id}`] = null;
    restoredEmanets = 1;
  } else if (item.type === 'debt') {
    const musteriId = String(item.data?.musteriId || '');
    const customerActive = activeCustomers.some((c) => c.id === musteriId);
    if (!customerActive) {
      throw new Error(
        'Bu borç kaydının müşterisi aktif değil. Önce müşteriyi geri yüklemelisiniz.',
      );
    }
    const existing = await get(ref(db!, `users/${uid}/debts/${item.originalId}`));
    if (existing.exists()) {
      throw new Error('Bu borç hareketi zaten geri yüklenmiş.');
    }
    updates[`debts/${item.originalId}`] = { ...item.data, id: item.originalId };
    updates[`trash/${item.id}`] = null;
    restoredDebts = 1;
  } else if (item.type === 'emanetType') {
    const existing = await get(ref(db!, `users/${uid}/emanetTypes/${item.originalId}`));
    if (existing.exists()) {
      throw new Error('Bu emanet türü zaten aktif türlerde mevcut.');
    }
    updates[`emanetTypes/${item.originalId}`] = { ...item.data, id: item.originalId };
    updates[`trash/${item.id}`] = null;
  }

  await update(ref(db!, `users/${uid}`), updates);
  return { restoredEmanets, restoredDebts };
}

export async function permanentlyDeleteTrashItems(
  uid: string,
  trashIds: string[],
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  if (trashIds.length === 0) return;
  const updates: Record<string, null> = {};
  for (const id of trashIds) {
    updates[`trash/${id}`] = null;
  }
  await update(ref(db!, `users/${uid}`), updates);
}

export async function emptyTrashBucket(
  uid: string,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  await remove(ref(db!, `users/${uid}/trash`));
}

export async function saveSettings(
  uid: string,
  settings: Partial<AppSettings>,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  await update(ref(db!, `users/${uid}/settings`), settings);
}

export async function importValidatedBackup(
  uid: string,
  payload: ParsedBackupPayload,
  isRtdbConnected: boolean,
): Promise<void> {
  assertOnlineAndDb(isRtdbConnected);
  const updates: Record<string, unknown> = {
    customers: payload.customers,
    emanets: payload.emanets,
    debts: payload.debts,
    emanetTypes: payload.emanetTypes,
    settings: payload.settings,
  };
  await update(ref(db!, `users/${uid}`), updates);
}
