import { AuthVerificationError, verifyWebFirebaseIdToken, type FetchLike, type JwkKeyLike } from './firebaseAuth';

export const DEFAULT_GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface CachedJwks {
  keys: JwkKeyLike[];
  expiresAtMs: number;
}

export class GoogleJwksVerifier {
  private readonly jwksUrl: string;
  private readonly fetchFn: FetchLike;
  private cached: CachedJwks | null = null;

  constructor(jwksUrl = DEFAULT_GOOGLE_JWKS_URL, fetchFn?: FetchLike) {
    this.jwksUrl = jwksUrl;
    this.fetchFn = fetchFn ?? ((input, init) => fetch(input, init));
  }

  public clearCache(): void {
    this.cached = null;
  }

  private async fetchJwks(nowMs: number, signal?: AbortSignal): Promise<{ keys: JwkKeyLike[] }> {
    if (this.cached && this.cached.expiresAtMs > nowMs) {
      return { keys: this.cached.keys };
    }

    const response = await this.fetchFn(this.jwksUrl, { method: 'GET', signal });
    if (!response.ok) {
      throw new AuthVerificationError(
        `Google JWKS anahtarları alınamadı (${response.status}).`,
        502,
      );
    }

    const data = (await response.json()) as { keys?: JwkKeyLike[] };
    if (!Array.isArray(data.keys) || data.keys.length === 0) {
      throw new AuthVerificationError('Google JWKS yanıtı boş veya geçersiz.', 502);
    }

    const cacheControl = response.headers.get('cache-control') || '';
    const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
    const maxAgeSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 3600) : 1800;

    this.cached = {
      keys: data.keys,
      expiresAtMs: nowMs + Math.max(60, maxAgeSec) * 1000,
    };

    return { keys: data.keys };
  }

  public async verifyIdToken(params: {
    idToken: string;
    projectId: string;
    nowMs?: number;
    signal?: AbortSignal;
  }): Promise<{ uid: string; claims: Record<string, unknown> }> {
    const nowMs = params.nowMs ?? Date.now();
    const jwks = await this.fetchJwks(nowMs, params.signal);

    try {
      return await verifyWebFirebaseIdToken({
        idToken: params.idToken,
        projectId: params.projectId,
        jwks,
        nowSeconds: Math.floor(nowMs / 1000),
      });
    } catch (err) {
      // If key rotation occurred, refresh JWKS once and retry verification
      if (
        err instanceof AuthVerificationError &&
        err.message.includes('anahtar kimliği (kid)')
      ) {
        this.clearCache();
        const refreshed = await this.fetchJwks(nowMs, params.signal);
        return verifyWebFirebaseIdToken({
          idToken: params.idToken,
          projectId: params.projectId,
          jwks: refreshed,
          nowSeconds: Math.floor(nowMs / 1000),
        });
      }
      throw err;
    }
  }
}
