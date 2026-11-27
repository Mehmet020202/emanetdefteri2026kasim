# Emanet Defteri

Kuyumcu ve ziynet işletmeleri için müşteri emanetlerini, müşteri borçlarını ve tür bazında net bakiyeleri gerçek zamanlı takip eden Türkçe PWA web uygulamasıdır.

## Özellikler

- **Gerçek Zamanlı Senkronizasyon:** Firebase Authentication ve Firebase Realtime Database ile birden fazla cihazda aynı kullanıcı hesabıyla anlık veri senkronizasyonu (`users/{uid}/...` UID izolasyonu).
- **İş Kuralları:**
  - `emanet-birak` / `emanet-al`, `borc-ver` / `borc-ode` hareketleri ayrı tutulur.
  - Her müşteri ve her emanet türü için `Net Bakiye = Emanet Bakiyesi - Borç Bakiyesi` hesaplanır.
  - Pozitif net bakiye **Alacaklı** (yeşil), negatif net bakiye **Borçlu** (kırmızı), sıfır **Dengede** olarak gösterilir.
  - `gram`, `adet` ve `TL` birimleri birbirine karıştırılmadan kendi birimlerinde hesaplanır.
  - İade ve ödeme limitleri mevcut bakiyeye göre doğrulanır; ödeme ekranında **Tamamını Öde** kolaylığı bulunur.
- **Ekranlar:** Genel Toplam, Müşteriler, Müşteri Detayı, Emanetler, Borçlar, Emanet Türleri, Raporlar (PDF/Yazdır), İnteraktif Raporlar (4 sekme), Geri Dönüşüm Kutusu (30 gün saklama, atomik geri yükleme), Ayarlar.
- **Dışa Aktarma ve Yedekleme:** JSON yedek indir/içe aktar (doğrulamalı ve onaylı), 4 sayfalı Excel (`.xlsx`) yedek, UTF-8 BOM'lu CSV işlem dışa aktarımı, XSS korumalı yazdırılabilir A4/mobil HTML/PDF raporları.
- **PWA:** Kurulum manifesti, 192x192 / 512x512 / maskable / Apple touch ikonları, 24 saat ertelemeli kurulum önerisi ve Firebase isteklerini statik önbellekten ayıran `NetworkOnly` service worker politikası.

## Varsayımlar

- Boş bir kullanıcı hesabında sahte/örnek müşteri verisi otomatik oluşturulmaz; kullanıcı **Emanet Türleri** ekranından kendi türlerini ekleyebilir veya tek tıkla standart kuyumcu türlerini başlatabilir.
- Çevrimdışıyken yazma işlemleri engellenir ve kullanıcıya bağlantı uyarısı gösterilir; böylece senkronize edilmemiş sahte başarı durumu oluşmaz.

## Yerel Kurulum

1. Bağımlılıkları yükleyin:
   ```bash
   npm install
   ```
2. `.env.example` dosyasını `.env` olarak kopyalayın ve Firebase proje bilgilerinizi girin:
   ```bash
   cp .env.example .env
   ```
   Gerekli ortam değişkenleri:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_DATABASE_URL`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`
   - `VITE_FIREBASE_MEASUREMENT_ID`
3. Geliştirme sunucusunu başlatın:
   ```bash
   npm run dev
   ```

## Firebase Kurulumu ve Güvenlik Kuralları

1. Firebase Console'dan yeni bir proje oluşturun.
2. **Authentication > Sign-in method** bölümünden **E-posta/Şifre** ve **Google** sağlayıcılarını etkinleştirin.
3. **Realtime Database** oluşturun ve `VITE_FIREBASE_DATABASE_URL` değerini `.env` dosyanıza ekleyin.
4. Proje kökündeki `database.rules.json` kurallarını Firebase Realtime Database > **Rules** sekmesine yapıştırın veya Firebase CLI ile yayınlayın:
   ```bash
   firebase deploy --only database
   ```
   Kurallar her kullanıcının yalnızca kendi `users/{uid}` düğümünü okuyup yazabilmesini sağlar.

## Test ve Build Komutları

- Birim ve iş kuralı testlerini çalıştırın:
  ```bash
  npm test
  ```
- Tip kontrolü:
  ```bash
  npm run lint
  ```
- Üretim derlemesi:
  ```bash
  npm run build
  ```

## Netlify Dağıtımı

Projede `netlify.toml` ve `public/_redirects` hazırdır:

1. Netlify panelinden deponuzu bağlayın veya `dist` klasörünü yükleyin.
2. **Build command:** `npm run build`
3. **Publish directory:** `dist`
4. **Site configuration > Environment variables** bölümüne tüm `VITE_FIREBASE_*` değişkenlerini ekleyin.
5. Dağıtımı tetikleyin. SPA yönlendirmesi (`/* -> /index.html 200`) ve güvenlik başlıkları `netlify.toml` üzerinden otomatik uygulanır.
