import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onValue, ref } from 'firebase/database';
import { db } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { useTheme } from './ThemeContext';
import {
  deleteCustomerWithRelatedToTrash,
  deleteDebtToTrash,
  deleteEmanetToTrash,
  deleteEmanetTypeToTrash,
  emptyTrashBucket,
  generateRecordId,
  importValidatedBackup,
  permanentlyDeleteTrashItems,
  restoreTrashRecord,
  saveCustomer,
  saveDebtRecord,
  saveEmanetRecord,
  saveEmanetType,
  saveSettings,
  updateCustomerFields,
} from '../lib/database';
import {
  getNextCustomerSira,
  isDuplicateCustomerName,
  sanitizeCustomerRecord,
  sanitizeDebtRecord,
  sanitizeEmanetRecord,
  sanitizeEmanetTypeRecord,
  toIsoStringSafe,
  validateDebtPaymentAmount,
  validateReturnAmount,
  type ParsedBackupPayload,
} from '../lib/validators';
import { normalizeTakipSekli } from '../lib/calculations';
import {
  createClientMutationId,
  executeLedgerCommand,
  isWorkerCoordinatorEnabled,
} from '../lib/katipClient';
import type {
  AppSettings,
  BorcIslemTipi,
  Customer,
  DebtRecord,
  EmanetIslemTipi,
  EmanetRecord,
  EmanetType,
  TrashRecord,
} from '../types';

function assertOnlineForCoordinator(isRtdbConnected: boolean) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('İnternet bağlantısı yok. Çevrimdışıyken değişiklik kaydedilemez.');
  }
  if (!isRtdbConnected) {
    throw new Error('Veritabanı sunucusuna şu anda ulaşılamıyor. Lütfen bağlantınızı kontrol edin.');
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  autoBackup: false,
  backupFrequency: 'weekly',
};

interface DataContextValue {
  customers: Customer[];
  emanets: EmanetRecord[];
  debts: DebtRecord[];
  emanetTypes: EmanetType[];
  archivedTypes: EmanetType[];
  trash: TrashRecord[];
  settings: AppSettings;
  isLoading: boolean;
  isOnline: boolean;
  isRtdbConnected: boolean;
  syncError: string | null;
  // Customer actions
  addCustomer: (input: {
    ad: string;
    soyad: string;
    telefon?: string;
    email?: string;
    adres?: string;
    not?: string;
  }) => Promise<Customer>;
  updateCustomer: (
    customerId: string,
    input: {
      ad: string;
      soyad: string;
      telefon?: string;
      email?: string;
      adres?: string;
      not?: string;
    },
  ) => Promise<void>;
  deleteCustomer: (customer: Customer) => Promise<void>;
  // Type actions
  addEmanetType: (input: {
    isim: string;
    takipSekli: 'gram' | 'adet' | 'TL';
    sembol: string;
    renk: string;
    aciklama?: string;
  }) => Promise<EmanetType>;
  updateEmanetType: (
    typeId: string,
    input: {
      isim: string;
      takipSekli: 'gram' | 'adet' | 'TL';
      sembol: string;
      renk: string;
      aciklama?: string;
    },
  ) => Promise<void>;
  deleteEmanetType: (emanetType: EmanetType) => Promise<void>;
  // Emanet actions
  addEmanet: (input: {
    musteriId: string;
    turId: string;
    islemTipi: EmanetIslemTipi;
    miktar: number;
    aciklama?: string;
    tarih?: string;
  }) => Promise<EmanetRecord>;
  updateEmanet: (
    record: EmanetRecord,
    patch: {
      turId: string;
      miktar: number;
      aciklama: string;
      islemTipi?: EmanetIslemTipi;
    },
  ) => Promise<void>;
  deleteEmanet: (record: EmanetRecord) => Promise<void>;
  // Debt actions
  addDebt: (input: {
    musteriId: string;
    turId: string;
    islemTipi: BorcIslemTipi;
    miktar: number;
    aciklama?: string;
    tarih?: string;
  }) => Promise<DebtRecord>;
  updateDebt: (
    record: DebtRecord,
    patch: {
      turId: string;
      miktar: number;
      aciklama: string;
      islemTipi?: BorcIslemTipi;
    },
  ) => Promise<void>;
  deleteDebt: (record: DebtRecord) => Promise<void>;
  // Trash actions
  restoreFromTrash: (item: TrashRecord) => Promise<{ restoredEmanets: number; restoredDebts: number }>;
  permanentlyDeleteFromTrash: (trashIds: string[]) => Promise<void>;
  emptyTrash: () => Promise<void>;
  // Settings & Backup
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  importBackup: (payload: ParsedBackupPayload) => Promise<void>;
}

const DataContext = createContext<DataContextValue | null>(null);

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { setTheme } = useTheme();

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [emanets, setEmanets] = useState<EmanetRecord[]>([]);
  const [debts, setDebts] = useState<DebtRecord[]>([]);
  const [emanetTypes, setEmanetTypes] = useState<EmanetType[]>([]);
  const [trash, setTrash] = useState<TrashRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [isRtdbConnected, setIsRtdbConnected] = useState<boolean>(true);
  const cleanedExpiredRef = useRef<string | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Monitor Firebase RTDB connection state
  useEffect(() => {
    if (!db || !user) {
      setIsRtdbConnected(false);
      return;
    }
    const connectedRef = ref(db, '.info/connected');
    const unsub = onValue(connectedRef, (snap) => {
      setIsRtdbConnected(Boolean(snap.val()));
    });
    return () => unsub();
  }, [user]);

  // Real-time listeners scoped strictly to users/{uid}
  useEffect(() => {
    if (!user || !db) {
      setCustomers([]);
      setEmanets([]);
      setDebts([]);
      setEmanetTypes([]);
      setTrash([]);
      setSettings(DEFAULT_SETTINGS);
      setIsLoading(false);
      setSyncError(null);
      cleanedExpiredRef.current = null;
      return;
    }

    const uid = user.uid;
    setIsLoading(true);
    setSyncError(null);

    const loadedFlags = {
      customers: false,
      emanets: false,
      debts: false,
      types: false,
      settings: false,
      trash: false,
    };

    const markLoaded = (key: keyof typeof loadedFlags) => {
      loadedFlags[key] = true;
      if (Object.values(loadedFlags).every(Boolean)) {
        setIsLoading(false);
      }
    };

    const handleError = (err: Error) => {
      setSyncError(err.message || 'Veriler senkronize edilirken bir hata oluştu.');
      setIsLoading(false);
    };

    const unsubCustomers = onValue(
      ref(db, `users/${uid}/customers`),
      (snap) => {
        const val = snap.val() as Record<string, Record<string, unknown>> | null;
        if (!val || typeof val !== 'object') {
          setCustomers([]);
        } else {
          let fallbackSira = 1;
          const list: Customer[] = [];
          for (const [key, raw] of Object.entries(val)) {
            if (!raw || typeof raw !== 'object') continue;
            const c = sanitizeCustomerRecord(key, raw, fallbackSira);
            list.push(c);
            fallbackSira = Math.max(fallbackSira + 1, c.sira + 1);
          }
          list.sort((a, b) => a.sira - b.sira);
          setCustomers(list);
        }
        markLoaded('customers');
      },
      handleError,
    );

    const unsubEmanets = onValue(
      ref(db, `users/${uid}/emanets`),
      (snap) => {
        const val = snap.val() as Record<string, Record<string, unknown>> | null;
        if (!val || typeof val !== 'object') {
          setEmanets([]);
        } else {
          const list: EmanetRecord[] = [];
          for (const [key, raw] of Object.entries(val)) {
            if (!raw || typeof raw !== 'object') continue;
            const clean = sanitizeEmanetRecord(key, raw);
            if (clean) list.push(clean);
          }
          setEmanets(list);
        }
        markLoaded('emanets');
      },
      handleError,
    );

    const unsubDebts = onValue(
      ref(db, `users/${uid}/debts`),
      (snap) => {
        const val = snap.val() as Record<string, Record<string, unknown>> | null;
        if (!val || typeof val !== 'object') {
          setDebts([]);
        } else {
          const list: DebtRecord[] = [];
          for (const [key, raw] of Object.entries(val)) {
            if (!raw || typeof raw !== 'object') continue;
            const clean = sanitizeDebtRecord(key, raw);
            if (clean) list.push(clean);
          }
          setDebts(list);
        }
        markLoaded('debts');
      },
      handleError,
    );

    const unsubTypes = onValue(
      ref(db, `users/${uid}/emanetTypes`),
      (snap) => {
        const val = snap.val() as Record<string, Record<string, unknown>> | null;
        if (!val || typeof val !== 'object') {
          setEmanetTypes([]);
        } else {
          const list: EmanetType[] = [];
          for (const [key, raw] of Object.entries(val)) {
            if (!raw || typeof raw !== 'object') continue;
            list.push(sanitizeEmanetTypeRecord(key, raw));
          }
          list.sort((a, b) => a.isim.localeCompare(b.isim, 'tr-TR'));
          setEmanetTypes(list);
        }
        markLoaded('types');
      },
      handleError,
    );

    const unsubSettings = onValue(
      ref(db, `users/${uid}/settings`),
      (snap) => {
        const val = snap.val() as Partial<AppSettings> | null;
        if (val && typeof val === 'object') {
          const next: AppSettings = {
            theme:
              val.theme === 'dark' || val.theme === 'light' || val.theme === 'system'
                ? val.theme
                : 'light',
            autoBackup: Boolean(val.autoBackup),
            backupFrequency:
              val.backupFrequency === 'daily' ||
              val.backupFrequency === 'weekly' ||
              val.backupFrequency === 'monthly'
                ? val.backupFrequency
                : 'weekly',
            lastBackupAt: typeof val.lastBackupAt === 'string' ? val.lastBackupAt : undefined,
          };
          setSettings(next);
          if (val.theme === 'dark' || val.theme === 'light' || val.theme === 'system') {
            setTheme(val.theme);
          }
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
        markLoaded('settings');
      },
      handleError,
    );

    const unsubTrash = onValue(
      ref(db, `users/${uid}/trash`),
      (snap) => {
        const val = snap.val() as Record<string, Record<string, unknown>> | null;
        if (!val || typeof val !== 'object') {
          setTrash([]);
        } else {
          const list: TrashRecord[] = [];
          for (const [key, raw] of Object.entries(val)) {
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
            list.push({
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
          list.sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime());
          setTrash(list);
        }
        markLoaded('trash');
      },
      handleError,
    );

    return () => {
      unsubCustomers();
      unsubEmanets();
      unsubDebts();
      unsubTypes();
      unsubSettings();
      unsubTrash();
    };
  }, [user, setTheme]);

  // Automatic cleanup of strictly expired trash items once per user session when online
  useEffect(() => {
    if (!user || !isOnline || !isRtdbConnected || trash.length === 0) return;
    if (cleanedExpiredRef.current === user.uid) return;
    const nowMs = Date.now();
    const expiredIds = trash
      .filter((t) => {
        const exp = new Date(t.expiresAt).getTime();
        return Number.isFinite(exp) && exp <= nowMs;
      })
      .map((t) => t.id);

    cleanedExpiredRef.current = user.uid;
    if (expiredIds.length > 0) {
      if (isWorkerCoordinatorEnabled()) {
        executeLedgerCommand({
          kind: 'trash_delete_permanent',
          clientMutationId: createClientMutationId('autoexp'),
          trashIds: expiredIds,
        }).catch(() => {
          // Non-blocking auto-cleanup
        });
      } else {
        permanentlyDeleteTrashItems(user.uid, expiredIds, isRtdbConnected).catch(() => {
          // Non-blocking auto-cleanup
        });
      }
    }
  }, [user, isOnline, isRtdbConnected, trash]);

  const archivedTypes = useMemo(() => {
    const list: EmanetType[] = [];
    for (const item of trash) {
      if (item.type === 'emanetType' && item.data) {
        list.push(sanitizeEmanetTypeRecord(item.originalId, item.data));
      }
    }
    return list;
  }, [trash]);

  const effectiveConnected = isOnline && isRtdbConnected;

  const addCustomer = useCallback(
    async (input: {
      ad: string;
      soyad: string;
      telefon?: string;
      email?: string;
      adres?: string;
      not?: string;
    }) => {
      if (!user) throw new Error('Oturum açık değil.');
      const ad = input.ad.trim();
      const soyad = input.soyad.trim();
      if (!ad || !soyad) {
        throw new Error('Ad ve soyad alanları zorunludur.');
      }
      if (isDuplicateCustomerName(customers, ad, soyad)) {
        throw new Error('Bu ad ve soyad ile kayıtlı bir müşteri zaten mevcut.');
      }
      const now = new Date().toISOString();
      const cleanFields = {
        ad,
        soyad,
        telefon: (input.telefon || '').trim(),
        email: (input.email || '').trim(),
        adres: (input.adres || '').trim(),
        not: (input.not || '').trim(),
      };

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        const result = await executeLedgerCommand<Customer>({
          kind: 'customer_save',
          clientMutationId: createClientMutationId('cust'),
          mode: 'create',
          customer: {
            ...cleanFields,
            createdAt: now,
          },
        });
        return (
          result.data ?? {
            id: result.recordId || generateRecordId(user.uid, 'customers'),
            ...cleanFields,
            sira: getNextCustomerSira(customers),
            createdAt: now,
            updatedAt: now,
          }
        );
      }

      const id = generateRecordId(user.uid, 'customers');
      const customer: Customer = {
        id,
        ...cleanFields,
        sira: getNextCustomerSira(customers),
        createdAt: now,
        updatedAt: now,
      };
      await saveCustomer(user.uid, customer, effectiveConnected);
      return customer;
    },
    [user, customers, effectiveConnected],
  );

  const updateCustomer = useCallback(
    async (
      customerId: string,
      input: {
        ad: string;
        soyad: string;
        telefon?: string;
        email?: string;
        adres?: string;
        not?: string;
      },
    ) => {
      if (!user) throw new Error('Oturum açık değil.');
      const ad = input.ad.trim();
      const soyad = input.soyad.trim();
      if (!ad || !soyad) {
        throw new Error('Ad ve soyad alanları zorunludur.');
      }
      if (isDuplicateCustomerName(customers, ad, soyad, customerId)) {
        throw new Error('Bu ad ve soyad ile kayıtlı başka bir müşteri zaten mevcut.');
      }
      const cleanFields = {
        ad,
        soyad,
        telefon: (input.telefon || '').trim(),
        email: (input.email || '').trim(),
        adres: (input.adres || '').trim(),
        not: (input.not || '').trim(),
      };

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'customer_save',
          clientMutationId: createClientMutationId('custupd'),
          mode: 'update',
          customer: {
            id: customerId,
            ...cleanFields,
          },
        });
        return;
      }

      await updateCustomerFields(user.uid, customerId, cleanFields, effectiveConnected);
    },
    [user, customers, effectiveConnected],
  );

  const deleteCustomer = useCallback(
    async (customer: Customer) => {
      if (!user) throw new Error('Oturum açık değil.');

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'customer_delete',
          clientMutationId: createClientMutationId('custdel'),
          customerId: customer.id,
        });
        return;
      }

      const relatedEmanets = emanets.filter((e) => e.musteriId === customer.id);
      const relatedDebts = debts.filter((d) => d.musteriId === customer.id);
      await deleteCustomerWithRelatedToTrash(
        user.uid,
        customer,
        relatedEmanets,
        relatedDebts,
        effectiveConnected,
      );
    },
    [user, emanets, debts, effectiveConnected],
  );

  const addEmanetType = useCallback(
    async (input: {
      isim: string;
      takipSekli: 'gram' | 'adet' | 'TL';
      sembol: string;
      renk: string;
      aciklama?: string;
    }) => {
      if (!user) throw new Error('Oturum açık değil.');
      const isim = input.isim.trim();
      if (!isim) throw new Error('Tür ismi zorunludur.');
      const now = new Date().toISOString();
      const cleanType = {
        isim,
        takipSekli: normalizeTakipSekli(input.takipSekli),
        sembol: input.sembol.trim() || 'Au',
        renk: input.renk.trim() || '#B38B3F',
        aciklama: (input.aciklama || '').trim(),
      };

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        const result = await executeLedgerCommand<EmanetType>({
          kind: 'type_save',
          clientMutationId: createClientMutationId('type'),
          mode: 'create',
          emanetType: {
            ...cleanType,
            createdAt: now,
          },
        });
        return (
          result.data ?? {
            id: result.recordId || generateRecordId(user.uid, 'emanetTypes'),
            ...cleanType,
            createdAt: now,
            updatedAt: now,
          }
        );
      }

      const id = generateRecordId(user.uid, 'emanetTypes');
      const newType: EmanetType = {
        id,
        ...cleanType,
        createdAt: now,
        updatedAt: now,
      };
      await saveEmanetType(user.uid, newType, effectiveConnected);
      return newType;
    },
    [user, effectiveConnected],
  );

  const updateEmanetType = useCallback(
    async (
      typeId: string,
      input: {
        isim: string;
        takipSekli: 'gram' | 'adet' | 'TL';
        sembol: string;
        renk: string;
        aciklama?: string;
      },
    ) => {
      if (!user) throw new Error('Oturum açık değil.');
      const existing = emanetTypes.find((t) => t.id === typeId);
      if (!existing) throw new Error('Güncellenecek tür bulunamadı.');
      const isim = input.isim.trim();
      if (!isim) throw new Error('Tür ismi zorunludur.');
      const updated: EmanetType = {
        ...existing,
        isim,
        takipSekli: normalizeTakipSekli(input.takipSekli),
        sembol: input.sembol.trim() || existing.sembol,
        renk: input.renk.trim() || existing.renk,
        aciklama: (input.aciklama || '').trim(),
        updatedAt: new Date().toISOString(),
      };

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'type_save',
          clientMutationId: createClientMutationId('typeupd'),
          mode: 'update',
          emanetType: {
            id: typeId,
            isim: updated.isim,
            takipSekli: updated.takipSekli,
            sembol: updated.sembol,
            renk: updated.renk,
            aciklama: updated.aciklama,
            createdAt: existing.createdAt,
          },
        });
        return;
      }

      await saveEmanetType(user.uid, updated, effectiveConnected);
    },
    [user, emanetTypes, effectiveConnected],
  );

  const deleteEmanetType = useCallback(
    async (emanetType: EmanetType) => {
      if (!user) throw new Error('Oturum açık değil.');

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'type_delete',
          clientMutationId: createClientMutationId('typedel'),
          typeId: emanetType.id,
        });
        return;
      }

      await deleteEmanetTypeToTrash(user.uid, emanetType, effectiveConnected);
    },
    [user, effectiveConnected],
  );

  const addEmanet = useCallback(
    async (input: {
      musteriId: string;
      turId: string;
      islemTipi: EmanetIslemTipi;
      miktar: number;
      aciklama?: string;
      tarih?: string;
    }) => {
      if (!user) throw new Error('Oturum açık değil.');
      if (!input.musteriId) throw new Error('Müşteri seçimi zorunludur.');
      if (!input.turId) throw new Error('Tür seçimi zorunludur.');
      if (!Number.isFinite(input.miktar) || input.miktar <= 0) {
        throw new Error('Miktar sıfırdan büyük olmalıdır.');
      }
      if (input.islemTipi === 'emanet-al') {
        const check = validateReturnAmount(emanets, input.musteriId, input.turId, input.miktar);
        if (!check.valid) throw new Error(check.message || 'İade miktarı geçersiz.');
      }
      const now = new Date().toISOString();
      const aciklama =
        (input.aciklama || '').trim() ||
        (input.islemTipi === 'emanet-birak' ? 'Emanet eklendi' : 'Emanet iade edildi');
      const tarih = toIsoStringSafe(input.tarih, now);

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        const result = await executeLedgerCommand<EmanetRecord>({
          kind: 'emanet_save',
          clientMutationId: createClientMutationId('eman'),
          mode: 'create',
          record: {
            musteriId: input.musteriId,
            turId: input.turId,
            islemTipi: input.islemTipi,
            miktar: Number(input.miktar),
            aciklama,
            tarih,
            createdAt: now,
          },
        });
        return (
          result.data ?? {
            id: result.recordId || generateRecordId(user.uid, 'emanets'),
            musteriId: input.musteriId,
            turId: input.turId,
            islemTipi: input.islemTipi,
            miktar: Number(input.miktar),
            aciklama,
            tarih,
            createdAt: now,
            updatedAt: now,
          }
        );
      }

      const id = generateRecordId(user.uid, 'emanets');
      const record: EmanetRecord = {
        id,
        musteriId: input.musteriId,
        turId: input.turId,
        islemTipi: input.islemTipi,
        miktar: Number(input.miktar),
        aciklama,
        tarih,
        createdAt: now,
        updatedAt: now,
      };
      await saveEmanetRecord(user.uid, record, effectiveConnected);
      return record;
    },
    [user, emanets, effectiveConnected],
  );

  const updateEmanet = useCallback(
    async (
      record: EmanetRecord,
      patch: {
        turId: string;
        miktar: number;
        aciklama: string;
        islemTipi?: EmanetIslemTipi;
      },
    ) => {
      if (!user) throw new Error('Oturum açık değil.');
      if (!patch.turId) throw new Error('Tür seçimi zorunludur.');
      if (!Number.isFinite(patch.miktar) || patch.miktar <= 0) {
        throw new Error('Miktar sıfırdan büyük olmalıdır.');
      }
      const nextType = patch.islemTipi ?? record.islemTipi;
      if (nextType === 'emanet-al') {
        const check = validateReturnAmount(
          emanets,
          record.musteriId,
          patch.turId,
          patch.miktar,
          record.id,
        );
        if (!check.valid) throw new Error(check.message || 'İade miktarı geçersiz.');
      }

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'emanet_save',
          clientMutationId: createClientMutationId('emanupd'),
          mode: 'update',
          record: {
            id: record.id,
            musteriId: record.musteriId,
            turId: patch.turId,
            islemTipi: nextType,
            miktar: Number(patch.miktar),
            aciklama: patch.aciklama.trim(),
            tarih: record.tarih,
            createdAt: record.createdAt,
          },
        });
        return;
      }

      const updated: EmanetRecord = {
        ...record,
        turId: patch.turId,
        islemTipi: nextType,
        miktar: Number(patch.miktar),
        aciklama: patch.aciklama.trim(),
        updatedAt: new Date().toISOString(),
      };
      await saveEmanetRecord(user.uid, updated, effectiveConnected);
    },
    [user, emanets, effectiveConnected],
  );

  const deleteEmanet = useCallback(
    async (record: EmanetRecord) => {
      if (!user) throw new Error('Oturum açık değil.');

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'emanet_delete',
          clientMutationId: createClientMutationId('emandel'),
          recordId: record.id,
        });
        return;
      }

      await deleteEmanetToTrash(user.uid, record, effectiveConnected);
    },
    [user, effectiveConnected],
  );

  const addDebt = useCallback(
    async (input: {
      musteriId: string;
      turId: string;
      islemTipi: BorcIslemTipi;
      miktar: number;
      aciklama?: string;
      tarih?: string;
    }) => {
      if (!user) throw new Error('Oturum açık değil.');
      if (!input.musteriId) throw new Error('Müşteri seçimi zorunludur.');
      if (!input.turId) throw new Error('Tür seçimi zorunludur.');
      if (!Number.isFinite(input.miktar) || input.miktar <= 0) {
        throw new Error('Miktar sıfırdan büyük olmalıdır.');
      }
      if (input.islemTipi === 'borc-ode') {
        const check = validateDebtPaymentAmount(debts, input.musteriId, input.turId, input.miktar);
        if (!check.valid) throw new Error(check.message || 'Ödeme miktarı geçersiz.');
      }
      const now = new Date().toISOString();
      const aciklama =
        (input.aciklama || '').trim() ||
        (input.islemTipi === 'borc-ver' ? 'Borç verildi' : 'Borç ödendi');
      const tarih = toIsoStringSafe(input.tarih, now);

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        const result = await executeLedgerCommand<DebtRecord>({
          kind: 'debt_save',
          clientMutationId: createClientMutationId('debt'),
          mode: 'create',
          record: {
            musteriId: input.musteriId,
            turId: input.turId,
            islemTipi: input.islemTipi,
            miktar: Number(input.miktar),
            aciklama,
            tarih,
            createdAt: now,
          },
        });
        return (
          result.data ?? {
            id: result.recordId || generateRecordId(user.uid, 'debts'),
            musteriId: input.musteriId,
            turId: input.turId,
            islemTipi: input.islemTipi,
            miktar: Number(input.miktar),
            aciklama,
            tarih,
            createdAt: now,
            updatedAt: now,
          }
        );
      }

      const id = generateRecordId(user.uid, 'debts');
      const record: DebtRecord = {
        id,
        musteriId: input.musteriId,
        turId: input.turId,
        islemTipi: input.islemTipi,
        miktar: Number(input.miktar),
        aciklama,
        tarih,
        createdAt: now,
        updatedAt: now,
      };
      await saveDebtRecord(user.uid, record, effectiveConnected);
      return record;
    },
    [user, debts, effectiveConnected],
  );

  const updateDebt = useCallback(
    async (
      record: DebtRecord,
      patch: {
        turId: string;
        miktar: number;
        aciklama: string;
        islemTipi?: BorcIslemTipi;
      },
    ) => {
      if (!user) throw new Error('Oturum açık değil.');
      if (!patch.turId) throw new Error('Tür seçimi zorunludur.');
      if (!Number.isFinite(patch.miktar) || patch.miktar <= 0) {
        throw new Error('Miktar sıfırdan büyük olmalıdır.');
      }
      const nextType = patch.islemTipi ?? record.islemTipi;
      if (nextType === 'borc-ode') {
        const check = validateDebtPaymentAmount(
          debts,
          record.musteriId,
          patch.turId,
          patch.miktar,
          record.id,
        );
        if (!check.valid) throw new Error(check.message || 'Ödeme miktarı geçersiz.');
      }

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'debt_save',
          clientMutationId: createClientMutationId('debtupd'),
          mode: 'update',
          record: {
            id: record.id,
            musteriId: record.musteriId,
            turId: patch.turId,
            islemTipi: nextType,
            miktar: Number(patch.miktar),
            aciklama: patch.aciklama.trim(),
            tarih: record.tarih,
            createdAt: record.createdAt,
          },
        });
        return;
      }

      const updated: DebtRecord = {
        ...record,
        turId: patch.turId,
        islemTipi: nextType,
        miktar: Number(patch.miktar),
        aciklama: patch.aciklama.trim(),
        updatedAt: new Date().toISOString(),
      };
      await saveDebtRecord(user.uid, updated, effectiveConnected);
    },
    [user, debts, effectiveConnected],
  );

  const deleteDebt = useCallback(
    async (record: DebtRecord) => {
      if (!user) throw new Error('Oturum açık değil.');

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'debt_delete',
          clientMutationId: createClientMutationId('debtdel'),
          recordId: record.id,
        });
        return;
      }

      await deleteDebtToTrash(user.uid, record, effectiveConnected);
    },
    [user, effectiveConnected],
  );

  const restoreFromTrash = useCallback(
    async (item: TrashRecord) => {
      if (!user) throw new Error('Oturum açık değil.');

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        const result = await executeLedgerCommand<{ restoredEmanets: number; restoredDebts: number }>({
          kind: 'trash_restore',
          clientMutationId: createClientMutationId('restore'),
          trashId: item.id,
        });
        return result.data ?? { restoredEmanets: 0, restoredDebts: 0 };
      }

      return restoreTrashRecord(user.uid, item, trash, customers, effectiveConnected);
    },
    [user, trash, customers, effectiveConnected],
  );

  const permanentlyDeleteFromTrash = useCallback(
    async (trashIds: string[]) => {
      if (!user) throw new Error('Oturum açık değil.');

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'trash_delete_permanent',
          clientMutationId: createClientMutationId('trashdel'),
          trashIds,
        });
        return;
      }

      await permanentlyDeleteTrashItems(user.uid, trashIds, effectiveConnected);
    },
    [user, effectiveConnected],
  );

  const emptyTrash = useCallback(async () => {
    if (!user) throw new Error('Oturum açık değil.');

    if (isWorkerCoordinatorEnabled()) {
      assertOnlineForCoordinator(effectiveConnected);
      await executeLedgerCommand({
        kind: 'trash_empty',
        clientMutationId: createClientMutationId('trashempty'),
      });
      return;
    }

    await emptyTrashBucket(user.uid, effectiveConnected);
  }, [user, effectiveConnected]);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      if (!user) throw new Error('Oturum açık değil.');
      if (patch.theme) setTheme(patch.theme);

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'settings_save',
          clientMutationId: createClientMutationId('settings'),
          settings: patch,
        });
        return;
      }

      await saveSettings(user.uid, patch, effectiveConnected);
    },
    [user, effectiveConnected, setTheme],
  );

  const importBackup = useCallback(
    async (payload: ParsedBackupPayload) => {
      if (!user) throw new Error('Oturum açık değil.');

      if (isWorkerCoordinatorEnabled()) {
        assertOnlineForCoordinator(effectiveConnected);
        await executeLedgerCommand({
          kind: 'backup_import',
          clientMutationId: createClientMutationId('backup'),
          payload: {
            customers: payload.customers,
            emanets: payload.emanets,
            debts: payload.debts,
            emanetTypes: payload.emanetTypes,
            settings: payload.settings,
          },
        });
        if (payload.settings.theme) {
          setTheme(payload.settings.theme);
        }
        return;
      }

      await importValidatedBackup(user.uid, payload, effectiveConnected);
      if (payload.settings.theme) {
        setTheme(payload.settings.theme);
      }
    },
    [user, effectiveConnected, setTheme],
  );

  return (
    <DataContext.Provider
      value={{
        customers,
        emanets,
        debts,
        emanetTypes,
        archivedTypes,
        trash,
        settings,
        isLoading,
        isOnline,
        isRtdbConnected,
        syncError,
        addCustomer,
        updateCustomer,
        deleteCustomer,
        addEmanetType,
        updateEmanetType,
        deleteEmanetType,
        addEmanet,
        updateEmanet,
        deleteEmanet,
        addDebt,
        updateDebt,
        deleteDebt,
        restoreFromTrash,
        permanentlyDeleteFromTrash,
        emptyTrash,
        updateSettings,
        importBackup,
      }}
    >
      {children}
    </DataContext.Provider>
  );
};

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}
