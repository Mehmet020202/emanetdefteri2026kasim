import type { FirebaseServiceAccount } from './types';

const IDENTITY_TOOLKIT_AUD =
  'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

export class AuthVerificationError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'AuthVerificationError';
    this.statusCode = statusCode;
  }
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlEncodeJson(obj: unknown): string {
  const json = JSON.stringify(obj);
  return base64UrlEncodeBytes(new TextEncoder().encode(json));
}

export function base64UrlDecodeBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function decodeJwtPart<T = Record<string, unknown>>(segment: string): T {
  const bytes = base64UrlDecodeBytes(segment);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

export function parseServiceAccountJson(rawJson: string): FirebaseServiceAccount {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new AuthVerificationError('Servis hesabı JSON biçimi geçersiz.', 500);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new AuthVerificationError('Servis hesabı nesnesi geçersiz.', 500);
  }
  const obj = parsed as Record<string, unknown>;
  const project_id = typeof obj.project_id === 'string' ? obj.project_id.trim() : '';
  const client_email = typeof obj.client_email === 'string' ? obj.client_email.trim() : '';
  const private_key = typeof obj.private_key === 'string' ? obj.private_key.trim() : '';

  if (!project_id || !client_email || !private_key) {
    throw new AuthVerificationError(
      'Servis hesabında project_id, client_email veya private_key eksik.',
      500,
    );
  }
  return { project_id, client_email, private_key };
}

export function pemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  if (!body) {
    throw new AuthVerificationError('PKCS#8 özel anahtar içeriği boş.', 500);
  }
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function importPkcs8PrivateKey(pem: string): Promise<CryptoKey> {
  const keyBuffer = pemToArrayBuffer(pem);
  return crypto.subtle.importKey(
    'pkcs8',
    keyBuffer,
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: { name: 'SHA-256' },
    },
    false,
    ['sign'],
  );
}

export interface CreateCustomTokenParams {
  serviceAccount: FirebaseServiceAccount;
  uid: string;
  katipCoordinator?: boolean;
  nowSeconds?: number;
}

export async function createFirebaseCustomToken(params: CreateCustomTokenParams): Promise<string> {
  const uid = params.uid.trim();
  if (!uid || uid.length > 128) {
    throw new AuthVerificationError('Geçersiz kullanıcı kimliği (uid).', 400);
  }

  const iat = Math.floor(params.nowSeconds ?? Date.now() / 1000);
  const exp = iat + 3600;

  const header = {
    alg: 'RS256',
    typ: 'JWT',
  };

  // katipCoordinator claim is only attached by server-side custom token minting
  const payload = {
    iss: params.serviceAccount.client_email,
    sub: params.serviceAccount.client_email,
    aud: IDENTITY_TOOLKIT_AUD,
    iat,
    exp,
    uid,
    claims: {
      katipCoordinator: params.katipCoordinator !== false,
    },
  };

  const signingInput = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(payload)}`;
  const privateKey = await importPkcs8PrivateKey(params.serviceAccount.private_key);
  const signingBytes = new TextEncoder().encode(signingInput);
  const signatureBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    signingBytes.buffer as ArrayBuffer,
  );
  const signature = base64UrlEncodeBytes(new Uint8Array(signatureBuffer));
  return `${signingInput}.${signature}`;
}

export async function verifyRs256JwtSignature(jwt: string, publicKey: CryptoKey): Promise<boolean> {
  const parts = jwt.split('.');
  if (parts.length !== 3) return false;
  const signingInput = `${parts[0]}.${parts[1]}`;
  const signatureBytes = base64UrlDecodeBytes(parts[2]);
  const signingBytes = new TextEncoder().encode(signingInput);
  return crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    signatureBytes.buffer as ArrayBuffer,
    signingBytes.buffer as ArrayBuffer,
  );
}

export interface CachedIdToken {
  idToken: string;
  expiresAtMs: number;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class FirebaseCoordinatorTokenProvider {
  private readonly cache = new Map<string, CachedIdToken>();
  private readonly serviceAccount: FirebaseServiceAccount;
  private readonly firebaseWebApiKey: string;
  private readonly identityToolkitBaseUrl: string;
  private readonly fetchFn: FetchLike;

  constructor(params: {
    serviceAccount: FirebaseServiceAccount;
    firebaseWebApiKey: string;
    identityToolkitBaseUrl?: string;
    fetchFn?: FetchLike;
  }) {
    if (!params.firebaseWebApiKey.trim()) {
      throw new AuthVerificationError('Firebase Web API Key eksik.', 500);
    }
    this.serviceAccount = params.serviceAccount;
    this.firebaseWebApiKey = params.firebaseWebApiKey.trim();
    this.identityToolkitBaseUrl = (
      params.identityToolkitBaseUrl || 'https://identitytoolkit.googleapis.com/v1'
    )
      .trim()
      .replace(/\/+$/g, '');
    this.fetchFn = params.fetchFn ?? ((input, init) => fetch(input, init));
  }

  public clearCache(uid?: string): void {
    if (uid) {
      this.cache.delete(uid);
    } else {
      this.cache.clear();
    }
  }

  public async getCoordinatorIdToken(
    verifiedUid: string,
    nowMs = Date.now(),
    signal?: AbortSignal,
  ): Promise<string> {
    const uid = verifiedUid.trim();
    if (!uid) {
      throw new AuthVerificationError('Doğrulanmış UID olmadan token üretilemez.', 401);
    }

    const existing = this.cache.get(uid);
    // Refresh 5 minutes before expiry
    if (existing && existing.expiresAtMs - 5 * 60 * 1000 > nowMs) {
      return existing.idToken;
    }

    const customToken = await createFirebaseCustomToken({
      serviceAccount: this.serviceAccount,
      uid,
      katipCoordinator: true,
      nowSeconds: Math.floor(nowMs / 1000),
    });

    const url = `${this.identityToolkitBaseUrl}/accounts:signInWithCustomToken?key=${encodeURIComponent(this.firebaseWebApiKey)}`;
    const response = await this.fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: customToken,
        returnSecureToken: true,
      }),
      signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new AuthVerificationError(
        `Firebase Custom Token değişimi başarısız (${response.status}): ${errorText}`,
        502,
      );
    }

    const data = (await response.json()) as { idToken?: string; expiresIn?: string };
    if (!data.idToken) {
      throw new AuthVerificationError('Firebase Identity Toolkit idToken döndürmedi.', 502);
    }

    const expiresInSec = Number(data.expiresIn || '3600');
    const safeExpiresSec = Number.isFinite(expiresInSec) && expiresInSec > 60 ? expiresInSec : 3600;
    this.cache.set(uid, {
      idToken: data.idToken,
      expiresAtMs: nowMs + safeExpiresSec * 1000,
    });

    return data.idToken;
  }
}

export interface CallerIdentityContext {
  channel: 'web' | 'telegram';
  verifiedWebTokenUid?: string;
  verifiedTelegramUserId?: string;
  allowedTelegramUserIds?: string[];
  mappedTelegramFirebaseUid?: string;
  untrustedClientBodyUid?: string;
}

/**
 * Server-side UID resolution gate.
 * Never trusts client body/query UID; always derives UID exclusively from
 * verified Firebase ID Token (`sub`) or verified Telegram allowlist mapping.
 */
export function resolveVerifiedUid(ctx: CallerIdentityContext): string {
  if (ctx.channel === 'web') {
    const tokenUid = (ctx.verifiedWebTokenUid || '').trim();
    if (!tokenUid) {
      throw new AuthVerificationError('Doğrulanmış Firebase oturumu gerekli.', 401);
    }
    if (ctx.untrustedClientBodyUid && ctx.untrustedClientBodyUid.trim() !== tokenUid) {
      throw new AuthVerificationError(
        'İstemci UID değeri doğrulanmış oturum kimliğiyle uyuşmuyor.',
        403,
      );
    }
    return tokenUid;
  }

  const tgId = (ctx.verifiedTelegramUserId || '').trim();
  const allowlist = (ctx.allowedTelegramUserIds || []).map((x) => x.trim()).filter(Boolean);
  const mappedUid = (ctx.mappedTelegramFirebaseUid || '').trim();

  if (!tgId || !allowlist.includes(tgId)) {
    throw new AuthVerificationError('Bu Telegram kullanıcısı için işlem yetkisi yok.', 403);
  }
  if (!mappedUid) {
    throw new AuthVerificationError('Telegram hesabı için Firebase UID eşlemesi tanımlanmamış.', 500);
  }
  return mappedUid;
}

export interface JwkKeyLike extends JsonWebKey {
  kid?: string;
}

export async function verifyWebFirebaseIdToken(params: {
  idToken: string;
  projectId: string;
  jwks: { keys: JwkKeyLike[] };
  nowSeconds?: number;
}): Promise<{ uid: string; claims: Record<string, unknown> }> {
  const parts = params.idToken.split('.');
  if (parts.length !== 3) {
    throw new AuthVerificationError('Geçersiz Firebase ID Token biçimi.', 401);
  }

  const header = decodeJwtPart<{ alg?: string; kid?: string }>(parts[0]);
  const payload = decodeJwtPart<Record<string, unknown>>(parts[1]);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new AuthVerificationError('Geçersiz ID Token imzalama algoritması.', 401);
  }

  const jwk = params.jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new AuthVerificationError('ID Token anahtar kimliği (kid) bulunamadı.', 401);
  }

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: { name: 'SHA-256' } },
    false,
    ['verify'],
  );

  const validSig = await verifyRs256JwtSignature(params.idToken, publicKey);
  if (!validSig) {
    throw new AuthVerificationError('Firebase ID Token imzası doğrulanamadı.', 401);
  }

  const now = Math.floor(params.nowSeconds ?? Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${params.projectId}`;
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';

  if (payload.aud !== params.projectId) {
    throw new AuthVerificationError('ID Token proje hedefi (aud) geçersiz.', 401);
  }
  if (payload.iss !== expectedIssuer) {
    throw new AuthVerificationError('ID Token yayıncısı (iss) geçersiz.', 401);
  }
  if (!sub) {
    throw new AuthVerificationError('ID Token içinde kullanıcı kimliği (sub) eksik.', 401);
  }
  if (exp <= now || iat > now + 300) {
    throw new AuthVerificationError('Firebase ID Token süresi dolmuş veya geçersiz.', 401);
  }

  return { uid: sub, claims: payload };
}
