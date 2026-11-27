import React, { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Vault,
  HandCoins,
  Gem,
  FileText,
  BarChart3,
  Trash2,
  Settings,
  LogOut,
  Menu,
  X,
  WifiOff,
  Download,
  RefreshCw,
  MessageSquareText,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { KatipPanel } from './KatipPanel';
import { Modal } from './Modal';

interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Genel Toplam', shortLabel: 'Genel', icon: LayoutDashboard },
  { to: '/musteriler', label: 'Müşteriler', shortLabel: 'Müşteriler', icon: Users },
  { to: '/emanetler', label: 'Emanetler', shortLabel: 'Emanetler', icon: Vault },
  { to: '/borclar', label: 'Borçlar', shortLabel: 'Borçlar', icon: HandCoins },
  { to: '/turler', label: 'Emanet Türleri', shortLabel: 'Türler', icon: Gem },
  { to: '/raporlar', label: 'Raporlar', shortLabel: 'Raporlar', icon: FileText },
  { to: '/interaktif-raporlar', label: 'İnteraktif Raporlar', shortLabel: 'Analiz', icon: BarChart3 },
  { to: '/cop-kutusu', label: 'Geri Dönüşüm Kutusu', shortLabel: 'Çöp', icon: Trash2 },
  { to: '/ayarlar', label: 'Ayarlar', shortLabel: 'Ayarlar', icon: Settings },
  { to: '/katip', label: 'KÂTİP Asistan', shortLabel: 'KÂTİP', icon: MessageSquareText },
];

function getPageTitle(pathname: string): string {
  if (pathname === '/') return 'Genel Toplam';
  if (pathname.startsWith('/musteriler/')) return 'Müşteri Detayı';
  const match = NAV_ITEMS.find((i) => i.to !== '/' && pathname.startsWith(i.to));
  return match ? match.label : 'Emanet Defteri';
}

export const Layout: React.FC = () => {
  const { user, logout } = useAuth();
  const { isLoading, isOnline, isRtdbConnected, syncError, trash } = useData();
  const { shouldShowBanner, isInstallable, isIOS, install, snoozeFor24Hours } = usePWAInstall();
  const location = useLocation();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);
  const [katipDrawerOpen, setKatipDrawerOpen] = useState(false);

  const pageTitle = getPageTitle(location.pathname);
  const hasConnectionIssue = !isOnline || !isRtdbConnected;

  const handleInstallClick = async () => {
    if (isInstallable) {
      await install();
    } else if (isIOS) {
      setIosGuideOpen(true);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1A1917] dark:bg-[#121210] dark:text-[#F4F0E8]">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-[#E5DFD3] bg-[#FFFFFF] lg:flex dark:border-[#2C2A25] dark:bg-[#181714]">
        <div className="flex h-16 items-center gap-3 border-b border-[#EFEAE0] px-5 dark:border-[#2B2924]">
          <img src="/icon.svg" alt="Emanet Defteri" className="h-8 w-8 rounded-lg" />
          <span className="font-display text-base font-bold tracking-tight whitespace-nowrap">
            Emanet Defteri
          </span>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Ana menü">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[#1A1917] text-[#FAF8F4] dark:bg-[#C9A45C] dark:text-[#1A1917]'
                      : 'text-[#524E46] hover:bg-[#F3EFE6] hover:text-[#1A1917] dark:text-[#B5AEA2] dark:hover:bg-[#24231E] dark:hover:text-[#F4F0E8]'
                  }`
                }
              >
                <span className="flex items-center gap-3 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.to === '/cop-kutusu' && trash.length > 0 && (
                  <span className="font-mono-num text-xs opacity-75">{trash.length}</span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-[#EFEAE0] p-3 dark:border-[#2B2924]">
          <div className="mb-2 truncate px-2 text-xs text-[#6B665D] dark:text-[#A69F93]">
            {user?.displayName || user?.email}
          </div>
          <button
            type="button"
            onClick={() => logout()}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[#B91C1C] transition-colors hover:bg-[#B91C1C]/10 dark:text-[#F87171] dark:hover:bg-[#F87171]/10"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span>Çıkış Yap</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        {/* Top Header */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[#E5DFD3] bg-[#FFFFFF]/95 px-4 backdrop-blur-sm sm:h-16 sm:px-6 dark:border-[#2C2A25] dark:bg-[#181714]/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Menüyü aç"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5DFD3] text-[#1A1917] lg:hidden dark:border-[#302E29] dark:text-[#F4F0E8]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="font-display truncate text-base font-bold text-[#1A1917] sm:text-lg dark:text-[#F4F0E8]">
              {pageTitle}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {isLoading && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#6B665D] dark:text-[#A69F93]">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span className="hidden sm:inline">Senkronize ediliyor</span>
              </span>
            )}

            {hasConnectionIssue && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-2.5 py-1 text-xs font-medium text-[#B91C1C] dark:border-[#F87171]/30 dark:text-[#F87171]">
                <WifiOff className="h-3.5 w-3.5 shrink-0" />
                <span>{!isOnline ? 'Çevrimdışı' : 'Bağlantı Bekleniyor'}</span>
              </span>
            )}

            {location.pathname !== '/katip' && (
              <button
                type="button"
                onClick={() => setKatipDrawerOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#B38B3F]/45 bg-[#FAF8F4] px-3 text-xs font-semibold text-[#8B6924] transition-colors hover:bg-[#F3EFE6] dark:border-[#C9A45C]/45 dark:bg-[#23221E] dark:text-[#D1AF68] dark:hover:bg-[#2E2C26]"
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                <span>KÂTİP</span>
              </button>
            )}

            {shouldShowBanner && (
              <div className="hidden items-center gap-1.5 sm:flex">
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#B38B3F]/45 bg-[#FAF8F4] px-3 py-1.5 text-xs font-semibold text-[#8B6924] transition-colors hover:bg-[#F3EFE6] dark:bg-[#23221E] dark:text-[#D1AF68] dark:hover:bg-[#2E2C26]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Uygulamayı Kur</span>
                </button>
                <button
                  type="button"
                  onClick={snoozeFor24Hours}
                  title="24 saat ertele"
                  aria-label="Kurulum önerisini 24 saat ertele"
                  className="rounded p-1.5 text-[#6B665D] hover:bg-[#F3EFE6] dark:text-[#A69F93] dark:hover:bg-[#2A2823]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Sync Error Alert */}
        {syncError && (
          <div className="border-b border-[#B91C1C]/25 bg-[#B91C1C]/10 px-4 py-2.5 text-xs font-medium text-[#B91C1C] sm:px-6 dark:text-[#F87171]">
            Veri senkronizasyon hatası: {syncError}
          </div>
        )}

        {/* Mobile PWA Install Notice (non-sticky inline card so sticky cap <= 15% is strictly respected) */}
        {shouldShowBanner && (
          <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-lg border border-[#B38B3F]/35 bg-white px-3.5 py-2.5 sm:hidden dark:bg-[#1B1A17]">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#1A1917] dark:text-[#F4F0E8]">
                Ana Ekrana Ekle
              </p>
              <p className="truncate text-[11px] text-[#6B665D] dark:text-[#A69F93]">
                Hızlı erişim için uygulama olarak kurun
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleInstallClick}
                className="rounded-md bg-[#1A1917] px-3 py-1.5 text-xs font-semibold text-white dark:bg-[#C9A45C] dark:text-[#1A1917]"
              >
                Kur
              </button>
              <button
                type="button"
                onClick={snoozeFor24Hours}
                aria-label="Ertele"
                className="p-1 text-[#6B665D] dark:text-[#A69F93]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Page Content */}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 pb-24 sm:px-6 sm:py-6 lg:pb-8">
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Alt navigasyon"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-[#E5DFD3] bg-[#FFFFFF] lg:hidden dark:border-[#2C2A25] dark:bg-[#181714]"
      >
        {NAV_ITEMS.slice(0, 4).map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `flex min-h-14 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium ${
                  isActive
                    ? 'text-[#8B6924] dark:text-[#D1AF68]'
                    : 'text-[#6B665D] dark:text-[#A69F93]'
                }`
              }
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.shortLabel}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex min-h-14 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium text-[#6B665D] dark:text-[#A69F93]"
        >
          <Menu className="h-4 w-4" />
          <span>Menü</span>
        </button>
      </nav>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-[#1A1917]/55 lg:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="flex h-full w-72 max-w-[85vw] flex-col bg-white dark:bg-[#181714]">
            <div className="flex h-14 items-center justify-between border-b border-[#EFEAE0] px-4 dark:border-[#2B2924]">
              <div className="flex items-center gap-2.5">
                <img src="/icon.svg" alt="Emanet Defteri" className="h-7 w-7 rounded-md" />
                <span className="font-display text-sm font-bold">Emanet Defteri</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Menüyü kapat"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6B665D] dark:text-[#A69F93]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
                        isActive
                          ? 'bg-[#1A1917] text-[#FAF8F4] dark:bg-[#C9A45C] dark:text-[#1A1917]'
                          : 'text-[#524E46] hover:bg-[#F3EFE6] dark:text-[#B5AEA2] dark:hover:bg-[#24231E]'
                      }`
                    }
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.to === '/cop-kutusu' && trash.length > 0 && (
                      <span className="font-mono-num text-xs opacity-75">{trash.length}</span>
                    )}
                  </NavLink>
                );
              })}
            </nav>

            <div className="border-t border-[#EFEAE0] p-3 dark:border-[#2B2924]">
              <div className="mb-2 truncate px-2 text-xs text-[#6B665D] dark:text-[#A69F93]">
                {user?.displayName || user?.email}
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  logout();
                }}
                className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[#B91C1C] hover:bg-[#B91C1C]/10 dark:text-[#F87171]"
              >
                <LogOut className="h-4 w-4" />
                <span>Çıkış Yap</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* iOS Safari Install Guide */}
      <Modal
        isOpen={iosGuideOpen}
        onClose={() => setIosGuideOpen(false)}
        title="iPhone / iPad Ana Ekrana Ekle"
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-3 text-sm text-[#46433D] dark:text-[#CFC9BD]">
          <p>Emanet Defteri uygulamasını cihazınıza kurmak için Safari tarayıcısında:</p>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              Alt araç çubuğundaki <strong>Paylaş</strong> simgesine dokunun.
            </li>
            <li>
              Açılan listeden <strong>Ana Ekrana Ekle</strong> seçeneğini seçin.
            </li>
            <li>
              Sağ üstten <strong>Ekle</strong> butonuna dokunun.
            </li>
          </ol>
          <button
            type="button"
            onClick={() => setIosGuideOpen(false)}
            className="mt-2 min-h-11 w-full rounded-lg bg-[#1A1917] py-2.5 text-sm font-semibold text-white dark:bg-[#C9A45C] dark:text-[#1A1917]"
          >
            Anladım
          </button>
        </div>
      </Modal>

      {/* Quick Slide-Over KÂTİP Drawer */}
      {katipDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#1A1917]/55"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setKatipDrawerOpen(false);
          }}
        >
          <div className="flex h-full w-full max-w-lg flex-col bg-[#FAF8F4] p-3 sm:p-4 dark:bg-[#121210]">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="font-display text-sm font-bold text-[#1A1917] dark:text-[#F4F0E8]">
                Hızlı KÂTİP Penceresi
              </span>
              <button
                type="button"
                onClick={() => setKatipDrawerOpen(false)}
                aria-label="KÂTİP penceresini kapat"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5DFD3] bg-white text-[#524E46] hover:bg-[#F3EFE6] dark:border-[#2C2A25] dark:bg-[#181714] dark:text-[#CFC9BD]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <KatipPanel compact />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
