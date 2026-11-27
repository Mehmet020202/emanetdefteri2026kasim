import React, { useRef, useState } from 'react';
import {
  Download,
  FileJson,
  FileSpreadsheet,
  Monitor,
  Moon,
  Sun,
  Upload,
  Smartphone,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { formatDateTime } from '../lib/calculations';
import { exportBackupExcel, exportBackupJson, exportTransactionsCsv } from '../lib/export';
import { validateBackupJson, type ParsedBackupPayload } from '../lib/validators';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { BackupFrequency, ThemePreference } from '../types';

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();
  const {
    customers,
    emanets,
    debts,
    emanetTypes,
    archivedTypes,
    settings,
    updateSettings,
    importBackup,
  } = useData();
  const { theme, setTheme } = useTheme();
  const toast = useToast();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingPayload, setPendingPayload] = useState<ParsedBackupPayload | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const handleThemeChange = async (next: ThemePreference) => {
    setTheme(next);
    setSavingSettings(true);
    try {
      await updateSettings({ theme: next });
      toast.success('Görünüm teması kaydedildi');
    } catch (err) {
      toast.warning(
        'Tema yerel olarak uygulandı',
        err instanceof Error ? err.message : 'Bulut ayarlarına yazılamadı.',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleBackupSettingChange = async (patch: {
    autoBackup?: boolean;
    backupFrequency?: BackupFrequency;
  }) => {
    setSavingSettings(true);
    try {
      await updateSettings(patch);
      toast.success('Yedekleme tercihi güncellendi');
    } catch (err) {
      toast.error('Ayar kaydedilemedi', err instanceof Error ? err.message : 'Hata oluştu.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleJsonDownload = async () => {
    if (!user) return;
    exportBackupJson({
      uid: user.uid,
      customers,
      emanets,
      debts,
      emanetTypes,
      settings,
    });
    toast.success('JSON yedeği indirildi');
    try {
      await updateSettings({ lastBackupAt: new Date().toISOString() });
    } catch {
      // Download already succeeded
    }
  };

  const handleExcelDownload = () => {
    exportBackupExcel({
      customers,
      emanets,
      debts,
      emanetTypes,
      archivedTypes,
    });
    toast.success('Excel (XLSX) yedeği indirildi');
  };

  const handleCsvDownload = () => {
    exportTransactionsCsv({
      customers,
      emanets,
      debts,
      emanetTypes,
      archivedTypes,
    });
    toast.success('İşlem geçmişi CSV olarak indirildi');
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    setPendingPayload(null);
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const check = validateBackupJson(parsed);
      if (!check.valid || !check.payload) {
        setImportError(check.error || 'Yedek dosyası doğrulanamadı.');
        return;
      }
      setPendingPayload(check.payload);
    } catch {
      setImportError('Dosya geçerli bir JSON biçiminde değil.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingPayload) return;
    setImporting(true);
    try {
      await importBackup(pendingPayload);
      toast.success(
        'Yedek başarıyla içe aktarıldı',
        `${pendingPayload.summary.customerCount} müşteri, ${pendingPayload.summary.emanetCount} emanet ve ${pendingPayload.summary.debtCount} borç yüklendi.`,
      );
      setPendingPayload(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'İçe aktarma başarısız.';
      setImportError(msg);
      toast.error('İçe aktarma başarısız', msg);
      setPendingPayload(null);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Theme */}
      <section className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <h2 className="font-display text-base font-semibold">Görünüm Teması</h2>
        <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
          Tercihiniz cihazınızda ve kullanıcı hesabınızda kalıcı olarak saklanır.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(
            [
              ['light', 'Açık Tema', Sun],
              ['dark', 'Koyu Tema', Moon],
              ['system', 'Otomatik (Sistem)', Monitor],
            ] as const
          ).map(([key, label, Icon]) => {
            const active = theme === key;
            return (
              <button
                key={key}
                type="button"
                disabled={savingSettings}
                onClick={() => handleThemeChange(key)}
                className={`flex min-h-12 items-center gap-3 rounded-lg border px-4 py-3 text-sm font-semibold transition-colors ${
                  active
                    ? 'border-[#1A1917] bg-[#1A1917] text-white dark:border-[#C9A45C] dark:bg-[#C9A45C] dark:text-[#1A1917]'
                    : 'border-[#D5CEC0] bg-[#FAF8F4] text-[#1A1917] hover:bg-[#F3EFE6] dark:border-[#302E29] dark:bg-[#121210] dark:text-[#F4F0E8]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Auto Backup Settings */}
      <section className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-base font-semibold">Otomatik Yedekleme Ayarları</h2>
            <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
              Son yedekleme: {settings.lastBackupAt ? formatDateTime(settings.lastBackupAt) : 'Henüz alınmadı'}
            </p>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
            <input
              type="checkbox"
              disabled={savingSettings}
              checked={settings.autoBackup}
              onChange={(e) => handleBackupSettingChange({ autoBackup: e.target.checked })}
              className="h-4 w-4 accent-[#1A1917] dark:accent-[#C9A45C]"
            />
            <span>{settings.autoBackup ? 'Açık' : 'Kapalı'}</span>
          </label>
        </div>

        <div className="mt-4">
          <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
            Yedekleme Sıklığı
          </label>
          <div className="grid grid-cols-3 gap-2 sm:max-w-md">
            {(
              [
                ['daily', 'Günlük'],
                ['weekly', 'Haftalık'],
                ['monthly', 'Aylık'],
              ] as const
            ).map(([freq, label]) => (
              <button
                key={freq}
                type="button"
                disabled={savingSettings}
                onClick={() => handleBackupSettingChange({ backupFrequency: freq })}
                className={`min-h-10 rounded-lg border text-xs font-semibold transition-colors ${
                  settings.backupFrequency === freq
                    ? 'border-[#B38B3F] bg-[#FAF8F4] text-[#8B6924] dark:border-[#D1AF68] dark:bg-[#2A2823] dark:text-[#D1AF68]'
                    : 'border-[#D5CEC0] text-[#6B665D] dark:border-[#302E29] dark:text-[#A69F93]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Export & Backup */}
      <section className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <h2 className="font-display text-base font-semibold">Veri Dışa Aktarma ve Yedekleme</h2>
        <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
          Tüm dosyalar UTF-8 Türkçe karakter desteği ve tarih damgalı dosya adlarıyla indirilir.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={handleJsonDownload}
            className="flex min-h-12 items-center justify-center gap-2.5 rounded-lg border border-[#D5CEC0] bg-[#FAF8F4] px-4 py-3 text-sm font-semibold text-[#1A1917] transition-colors hover:bg-[#F3EFE6] dark:border-[#302E29] dark:bg-[#121210] dark:text-[#F4F0E8]"
          >
            <FileJson className="h-4 w-4 text-[#8B6924] dark:text-[#D1AF68]" />
            <span>JSON Yedek İndir</span>
          </button>

          <button
            type="button"
            onClick={handleExcelDownload}
            className="flex min-h-12 items-center justify-center gap-2.5 rounded-lg border border-[#D5CEC0] bg-[#FAF8F4] px-4 py-3 text-sm font-semibold text-[#1A1917] transition-colors hover:bg-[#F3EFE6] dark:border-[#302E29] dark:bg-[#121210] dark:text-[#F4F0E8]"
          >
            <FileSpreadsheet className="h-4 w-4 text-[#15803D] dark:text-[#4ADE80]" />
            <span>Excel Yedek İndir</span>
          </button>

          <button
            type="button"
            onClick={handleCsvDownload}
            className="flex min-h-12 items-center justify-center gap-2.5 rounded-lg border border-[#D5CEC0] bg-[#FAF8F4] px-4 py-3 text-sm font-semibold text-[#1A1917] transition-colors hover:bg-[#F3EFE6] dark:border-[#302E29] dark:bg-[#121210] dark:text-[#F4F0E8]"
          >
            <Download className="h-4 w-4 text-[#1A1917] dark:text-[#F4F0E8]" />
            <span>CSV İşlem Dışa Aktar</span>
          </button>
        </div>
      </section>

      {/* JSON Import */}
      <section className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <h2 className="font-display text-base font-semibold">JSON Yedek İçe Aktarma</h2>
        <p className="mt-1 text-xs text-[#6B665D] dark:text-[#A69F93]">
          Dosya biçimi, sürüm ve veri bütünlüğü doğrulandıktan sonra onayınızla mevcut verilerin
          üzerine yazılır.
        </p>

        {importError && (
          <div className="mt-3 rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/10 p-3 text-xs text-[#B91C1C] dark:text-[#F87171]">
            {importError}
          </div>
        )}

        <div className="mt-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileSelect}
            className="hidden"
            id="json-import-input"
          />
          <label
            htmlFor="json-import-input"
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[#1A1917] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] dark:bg-[#C9A45C] dark:text-[#1A1917]"
          >
            <Upload className="h-4 w-4" />
            <span>JSON Yedek Dosyası Seç</span>
          </label>
        </div>
      </section>

      {/* PWA Status */}
      <section className="rounded-xl border border-[#E5DFD3] bg-white p-5 dark:border-[#2C2A25] dark:bg-[#1B1A17]">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <Smartphone className="mt-0.5 h-5 w-5 text-[#8B6924] dark:text-[#D1AF68]" />
            <div>
              <h2 className="font-display text-base font-semibold">Uygulama Kurulumu (PWA)</h2>
              <p className="mt-0.5 text-xs text-[#6B665D] dark:text-[#A69F93]">
                {isInstalled
                  ? 'Uygulama cihazınıza kurulmuş ve bağımsız pencerede çalışıyor.'
                  : isInstallable
                    ? 'Tarayıcınız masaüstü veya ana ekrana doğrudan kurulumu destekliyor.'
                    : isIOS
                      ? 'Safari Paylaş menüsünden "Ana Ekrana Ekle" seçeneğiyle kurabilirsiniz.'
                      : 'Tarayıcı desteklediğinde kurulum seçeneği burada aktif olur.'}
              </p>
            </div>
          </div>

          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={() => install()}
              className="min-h-10 shrink-0 rounded-lg border border-[#B38B3F]/45 bg-[#FAF8F4] px-4 py-2 text-xs font-semibold text-[#8B6924] dark:bg-[#23221E] dark:text-[#D1AF68]"
            >
              Ana Ekrana Kur
            </button>
          )}
        </div>
      </section>

      <ConfirmDialog
        isOpen={Boolean(pendingPayload)}
        onClose={() => setPendingPayload(null)}
        onConfirm={handleConfirmImport}
        loading={importing}
        variant="warning"
        title="JSON Yedeğini İçe Aktar"
        description={
          pendingPayload
            ? `Sürüm ${pendingPayload.version} doğrulandı (${pendingPayload.summary.customerCount} müşteri, ${pendingPayload.summary.emanetCount} emanet, ${pendingPayload.summary.debtCount} borç, ${pendingPayload.summary.typeCount} tür${
                pendingPayload.summary.skippedInvalidCount > 0
                  ? `; ${pendingPayload.summary.skippedInvalidCount} geçersiz kayıt atlandı`
                  : ''
              }). Onayladığınızda mevcut defter verilerinizin üzerine yazılacaktır. Devam etmek istiyor musunuz?`
            : ''
        }
        confirmLabel="Verilerin Üzerine Yaz ve İçe Aktar"
      />
    </div>
  );
};
