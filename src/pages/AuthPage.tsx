import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Lock, Mail, User as UserIcon } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { firebaseInitError, isFirebaseConfigured, missingFirebaseEnvVars } from '../lib/firebase';

type AuthTab = 'login' | 'register' | 'reset';

export const AuthPage: React.FC = () => {
  const { loginWithEmail, registerWithEmail, loginWithGoogle, sendPasswordReset } = useAuth();

  const [tab, setTab] = useState<AuthTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  if (!isFirebaseConfigured || firebaseInitError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F4] p-4 text-[#1A1917] dark:bg-[#121210] dark:text-[#F4F0E8]">
        <div className="w-full max-w-xl rounded-xl border border-[#E5DFD3] bg-white p-6 shadow-sm sm:p-8 dark:border-[#302E29] dark:bg-[#1B1A17]">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="Emanet Defteri" className="h-10 w-10 rounded-lg" />
            <div>
              <h1 className="font-display text-xl font-bold">Emanet Defteri</h1>
              <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
                Firebase Bağlantı Yapılandırması Gerekli
              </p>
            </div>
          </div>

          <div className="mt-5 rounded-lg border border-[#B38B3F]/40 bg-[#FAF8F4] p-4 text-sm dark:bg-[#121210]">
            <p className="font-semibold text-[#1A1917] dark:text-[#F4F0E8]">
              {firebaseInitError
                ? `Firebase başlatma hatası: ${firebaseInitError}`
                : 'Uygulamanın çalışabilmesi için Firebase Realtime Database ve Authentication ortam değişkenleri tanımlanmalıdır.'}
            </p>
            {missingFirebaseEnvVars.length > 0 && (
              <div className="mt-3">
                <p className="text-xs font-medium text-[#6B665D] dark:text-[#A69F93]">
                  Eksik değişkenler (.env veya Netlify ortam değişkenleri):
                </p>
                <ul className="mt-2 space-y-1 font-mono text-xs text-[#8B6924] dark:text-[#D1AF68]">
                  {missingFirebaseEnvVars.map((key) => (
                    <li key={key}>{key}</li>
                  ))}
                </ul>
                {missingFirebaseEnvVars.includes('VITE_FIREBASE_DATABASE_URL') && (
                  <p className="mt-3 text-xs leading-relaxed text-[#524E46] dark:text-[#CFC9BD]">
                    Paylaştığınız yapılandırmada Realtime Database adresi yer almıyor. Firebase
                    Console &gt; <strong>Realtime Database</strong> &gt; <strong>Veri</strong>{' '}
                    sekmesindeki <code className="font-mono">https://...</code> adresini{' '}
                    <code className="font-mono">VITE_FIREBASE_DATABASE_URL</code> alanına ekleyin.
                  </p>
                )}
              </div>
            )}
          </div>

          <p className="mt-4 text-xs leading-relaxed text-[#6B665D] dark:text-[#A69F93]">
            Örnek yapılandırma için proje kökündeki <code className="font-mono">.env.example</code>{' '}
            dosyasını ve kurulum adımları için <code className="font-mono">README.md</code>{' '}
            dosyasını inceleyin.
          </p>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      if (tab === 'login') {
        await loginWithEmail(email, password, rememberMe);
      } else if (tab === 'register') {
        await registerWithEmail(email, password, displayName, rememberMe);
      } else {
        await sendPasswordReset(email);
        setInfoMsg('Şifre sıfırlama bağlantısı e-posta adresinize gönderildi.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await loginWithGoogle(rememberMe);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google ile giriş yapılamadı.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF8F4] px-4 py-8 text-[#1A1917] dark:bg-[#121210] dark:text-[#F4F0E8]">
      <div className="w-full max-w-md rounded-xl border border-[#E5DFD3] bg-white p-6 shadow-sm sm:p-8 dark:border-[#302E29] dark:bg-[#1B1A17]">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="Emanet Defteri" className="h-11 w-11 rounded-lg" />
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight">Emanet Defteri</h1>
            <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
              Kuyumcu ve Ziynet İşletme Kayıt Sistemi
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-3 gap-1 rounded-lg bg-[#F3EFE6] p-1 dark:bg-[#121210]">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`rounded-md py-2 text-xs font-semibold transition-colors ${
              tab === 'login'
                ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#23221E] dark:text-[#F4F0E8]'
                : 'text-[#6B665D] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:text-[#F4F0E8]'
            }`}
          >
            Giriş Yap
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`rounded-md py-2 text-xs font-semibold transition-colors ${
              tab === 'register'
                ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#23221E] dark:text-[#F4F0E8]'
                : 'text-[#6B665D] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:text-[#F4F0E8]'
            }`}
          >
            Yeni Hesap
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('reset');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`rounded-md py-2 text-xs font-semibold transition-colors ${
              tab === 'reset'
                ? 'bg-white text-[#1A1917] shadow-sm dark:bg-[#23221E] dark:text-[#F4F0E8]'
                : 'text-[#6B665D] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:text-[#F4F0E8]'
            }`}
          >
            Şifre Sıfırla
          </button>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/10 p-3 text-xs text-[#B91C1C] dark:border-[#F87171]/30 dark:text-[#F87171]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-[#15803D]/30 bg-[#15803D]/10 p-3 text-xs text-[#15803D] dark:border-[#4ADE80]/30 dark:text-[#4ADE80]">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{infoMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {tab === 'register' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                İşletme veya Ad Soyad
              </label>
              <div className="relative">
                <UserIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#6B665D]" />
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Örn. Yıldız Kuyumculuk"
                  className="w-full rounded-lg border border-[#D5CEC0] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
              E-posta Adresi
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#6B665D]" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ornek@isletme.com"
                className="w-full rounded-lg border border-[#D5CEC0] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
              />
            </div>
          </div>

          {tab !== 'reset' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#46433D] dark:text-[#CFC9BD]">
                Şifre
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#6B665D]" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="En az 6 karakter"
                  className="w-full rounded-lg border border-[#D5CEC0] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#1A1917] outline-none focus:border-[#B38B3F] dark:border-[#3A3730] dark:bg-[#121210] dark:text-[#F4F0E8] dark:focus:border-[#D1AF68]"
                />
              </div>
            </div>
          )}

          {tab !== 'reset' && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#524E46] dark:text-[#B5AEA2]">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 rounded border-[#D5CEC0] accent-[#1A1917] dark:accent-[#C9A45C]"
              />
              <span>Oturumu açık tut (Beni hatırla)</span>
            </label>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#1A1917] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2F2D28] disabled:opacity-50 dark:bg-[#C9A45C] dark:text-[#1A1917] dark:hover:bg-[#D7B673]"
          >
            {tab === 'reset' && <KeyRound className="h-4 w-4" />}
            <span>
              {loading
                ? 'İşleniyor...'
                : tab === 'login'
                  ? 'Giriş Yap'
                  : tab === 'register'
                    ? 'Hesap Oluştur'
                    : 'Sıfırlama E-postası Gönder'}
            </span>
          </button>
        </form>

        {tab !== 'reset' && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-[#6B665D] dark:text-[#A69F93]">
              <div className="h-px flex-1 bg-[#EFEAE0] dark:bg-[#2B2924]" />
              <span>veya</span>
              <div className="h-px flex-1 bg-[#EFEAE0] dark:bg-[#2B2924]" />
            </div>

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-lg border border-[#D5CEC0] bg-white px-4 py-2.5 text-sm font-semibold text-[#1A1917] transition-colors hover:bg-[#FAF8F4] disabled:opacity-50 dark:border-[#3A3730] dark:bg-[#23221E] dark:text-[#F4F0E8] dark:hover:bg-[#2C2A25]"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                />
              </svg>
              <span>Google ile Giriş Yap</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
