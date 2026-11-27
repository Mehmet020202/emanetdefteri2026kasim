export type TakipSekli = 'gram' | 'adet' | 'TL';

export type EmanetIslemTipi = 'emanet-birak' | 'emanet-al';
export type BorcIslemTipi = 'borc-ver' | 'borc-ode';

export interface Customer {
  id: string;
  ad: string;
  soyad: string;
  telefon: string;
  email: string;
  adres: string;
  not: string;
  sira: number;
  createdAt: string;
  updatedAt: string;
}

export interface EmanetType {
  id: string;
  isim: string;
  takipSekli: TakipSekli;
  sembol: string;
  renk: string;
  aciklama: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmanetRecord {
  id: string;
  musteriId: string;
  turId: string;
  islemTipi: EmanetIslemTipi;
  miktar: number;
  aciklama: string;
  tarih: string;
  createdAt: string;
  updatedAt: string;
}

export interface DebtRecord {
  id: string;
  musteriId: string;
  turId: string;
  islemTipi: BorcIslemTipi;
  miktar: number;
  aciklama: string;
  tarih: string;
  createdAt: string;
  updatedAt: string;
}

export type CombinedTransaction =
  | (EmanetRecord & { kategori: 'emanet' })
  | (DebtRecord & { kategori: 'borc' });

export type TrashItemType = 'customer' | 'emanet' | 'debt' | 'emanetType';

export interface TrashRecord {
  id: string;
  originalId: string;
  type: TrashItemType;
  data: Record<string, unknown>;
  relatedTrashIds?: string[];
  relatedSummary?: {
    emanets: number;
    debts: number;
  };
  parentCustomerId?: string;
  deletedAt: string;
  expiresAt: string;
}

export type ThemePreference = 'light' | 'dark' | 'system';
export type BackupFrequency = 'daily' | 'weekly' | 'monthly';

export interface AppSettings {
  theme: ThemePreference;
  autoBackup: boolean;
  backupFrequency: BackupFrequency;
  lastBackupAt?: string;
}

export interface NetDurumSummary {
  netBakiyeler: Record<string, number>;
  alacakliTurler: Array<{ turId: string; miktar: number }>;
  borcluTurler: Array<{ turId: string; miktar: number }>;
  durum: 'alacakli' | 'borclu' | 'dengede' | 'karma';
  genelDurum: 'Alacaklı' | 'Borçlu' | 'Alacaklı & Borçlu' | 'Dengede';
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  description?: string;
}
