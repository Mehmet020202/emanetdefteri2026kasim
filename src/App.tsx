import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { DataProvider } from './contexts/DataContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { Layout } from './components/Layout';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { CustomersPage } from './pages/CustomersPage';
import { CustomerDetailPage } from './pages/CustomerDetailPage';
import { EmanetsPage } from './pages/EmanetsPage';
import { DebtsPage } from './pages/DebtsPage';
import { TypesPage } from './pages/TypesPage';
import { ReportsPage } from './pages/ReportsPage';
import { InteractiveReportsPage } from './pages/InteractiveReportsPage';
import { TrashPage } from './pages/TrashPage';
import { SettingsPage } from './pages/SettingsPage';
import { KatipPage } from './pages/KatipPage';

const AppRoutes: React.FC = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F4] text-[#1A1917] dark:bg-[#121210] dark:text-[#F4F0E8]">
        <div className="flex flex-col items-center gap-3">
          <img src="/icon.svg" alt="Emanet Defteri" className="h-10 w-10 rounded-lg" />
          <p className="text-sm font-medium text-[#6B665D] dark:text-[#A69F93]">
            Oturum kontrol ediliyor...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  return (
    <DataProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/musteriler" element={<CustomersPage />} />
          <Route path="/musteriler/:id" element={<CustomerDetailPage />} />
          <Route path="/emanetler" element={<EmanetsPage />} />
          <Route path="/borclar" element={<DebtsPage />} />
          <Route path="/turler" element={<TypesPage />} />
          <Route path="/raporlar" element={<ReportsPage />} />
          <Route path="/interaktif-raporlar" element={<InteractiveReportsPage />} />
          <Route path="/cop-kutusu" element={<TrashPage />} />
          <Route path="/ayarlar" element={<SettingsPage />} />
          <Route path="/katip" element={<KatipPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </DataProvider>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
