import { describe, expect, it } from 'vitest';
import {
  AuthVerificationError,
  FirebaseCoordinatorTokenProvider,
  base64UrlEncodeBytes,
  base64UrlEncodeJson,
  createFirebaseCustomToken,
  decodeJwtPart,
  resolveVerifiedUid,
  verifyRs256JwtSignature,
  verifyWebFirebaseIdToken,
} from '../firebaseAuth';
import { evaluatePlannedRtdbWriteRule } from '../rtdbRuleSimulator';
import type { FirebaseServiceAccount } from '../types';

function arrayBufferToPkcs8Pem(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g)?.join('\n') || b64;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----`;
}

async function generateTestRsaMaterial() {
  const kp = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;

  const pkcs8 = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
  const publicJwk = (await crypto.subtle.exportKey('jwk', kp.publicKey)) as JsonWebKey & {
    kid?: string;
  };
  publicJwk.kid = 'test-key-1';

  const serviceAccount: FirebaseServiceAccount = {
    project_id: 'emanetdefteri',
    client_email: 'katip-worker@emanetdefteri.iam.gserviceaccount.com',
    private_key: arrayBufferToPkcs8Pem(pkcs8),
  };

  return { kp, publicJwk, serviceAccount };
}

async function signTestIdToken(params: {
  privateKey: CryptoKey;
  kid: string;
  aud: string;
  iss: string;
  sub: string;
  exp: number;
  iat: number;
  katipCoordinator?: boolean;
}): Promise<string> {
  const header = { alg: 'RS256', typ: 'JWT', kid: params.kid };
  const payload: Record<string, unknown> = {
    aud: params.aud,
    iss: params.iss,
    sub: params.sub,
    exp: params.exp,
    iat: params.iat,
  };
  if (params.katipCoordinator) {
    payload.katipCoordinator = true;
  }
  const signingInput = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(payload)}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    params.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

describe('Firebase Custom Token RS256, Identity Toolkit Exchange, UID Gate & RTDB Rules', () => {
  it('mints a valid RS256 Firebase Custom Token with katipCoordinator claim verifiable by public key', async () => {
    const { kp, serviceAccount } = await generateTestRsaMaterial();
    const nowSec = 1_800_000_000;

    const jwt = await createFirebaseCustomToken({
      serviceAccount,
      uid: 'user_abc_123',
      katipCoordinator: true,
      nowSeconds: nowSec,
    });

    const parts = jwt.split('.');
    expect(parts).toHaveLength(3);

    const header = decodeJwtPart<{ alg: string; typ: string }>(parts[0]);
    const payload = decodeJwtPart<Record<string, unknown>>(parts[1]);

    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(payload.iss).toBe(serviceAccount.client_email);
    expect(payload.sub).toBe(serviceAccount.client_email);
    expect(payload.aud).toBe(
      'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    );
    expect(payload.uid).toBe('user_abc_123');
    expect(payload.iat).toBe(nowSec);
    expect(payload.exp).toBe(nowSec + 3600);
    expect(payload.claims).toEqual({ katipCoordinator: true });

    const sigValid = await verifyRs256JwtSignature(jwt, kp.publicKey);
    expect(sigValid).toBe(true);
  });

  it('exchanges Custom Token via Identity Toolkit REST API and caches idToken per verified UID', async () => {
    const { serviceAccount } = await generateTestRsaMaterial();
    let fetchCalls = 0;

    const provider = new FirebaseCoordinatorTokenProvider({
      serviceAccount,
      firebaseWebApiKey: 'test-public-web-api-key',
      fetchFn: async (url, init) => {
        fetchCalls += 1;
        expect(String(url)).toContain('accounts:signInWithCustomToken?key=test-public-web-api-key');
        expect(init?.method).toBe('POST');
        const body = JSON.parse(String(init?.body)) as { token: string; returnSecureToken: boolean };
        expect(body.returnSecureToken).toBe(true);
        const tokenPayload = decodeJwtPart<{ uid: string; claims: { katipCoordinator: boolean } }>(
          body.token.split('.')[1],
        );
        expect(tokenPayload.uid).toBe('uid_real_owner');
        expect(tokenPayload.claims.katipCoordinator).toBe(true);

        return new Response(
          JSON.stringify({ idToken: `id_tok_${fetchCalls}`, expiresIn: '3600' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const t0 = 1_800_000_000_000;
    const tok1 = await provider.getCoordinatorIdToken('uid_real_owner', t0);
    const tok2 = await provider.getCoordinatorIdToken('uid_real_owner', t0 + 10 * 60 * 1000);
    expect(tok1).toBe('id_tok_1');
    expect(tok2).toBe('id_tok_1');
    expect(fetchCalls).toBe(1);

    // Near expiry (56 minutes later) -> refreshes cleanly
    const tok3 = await provider.getCoordinatorIdToken('uid_real_owner', t0 + 56 * 60 * 1000);
    expect(tok3).toBe('id_tok_2');
    expect(fetchCalls).toBe(2);
  });

  it('never trusts untrusted client UID and enforces strict Web JWKS + Telegram allowlist verification', async () => {
    const { kp, publicJwk } = await generateTestRsaMaterial();
    const nowSec = Math.floor(Date.now() / 1000);

    const validWebToken = await signTestIdToken({
      privateKey: kp.privateKey,
      kid: 'test-key-1',
      aud: 'emanetdefteri',
      iss: 'https://securetoken.google.com/emanetdefteri',
      sub: 'uid_verified_1',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });

    const verified = await verifyWebFirebaseIdToken({
      idToken: validWebToken,
      projectId: 'emanetdefteri',
      jwks: { keys: [publicJwk] },
      nowSeconds: nowSec,
    });
    expect(verified.uid).toBe('uid_verified_1');

    // Spoofed body UID mismatch must be rejected
    expect(() =>
      resolveVerifiedUid({
        channel: 'web',
        verifiedWebTokenUid: verified.uid,
        untrustedClientBodyUid: 'uid_victim_999',
      }),
    ).toThrow(AuthVerificationError);

    expect(
      resolveVerifiedUid({
        channel: 'web',
        verifiedWebTokenUid: verified.uid,
        untrustedClientBodyUid: 'uid_verified_1',
      }),
    ).toBe('uid_verified_1');

    // Unauthorized Telegram user rejected; authorized user maps only to TELEGRAM_FIREBASE_UID
    expect(() =>
      resolveVerifiedUid({
        channel: 'telegram',
        verifiedTelegramUserId: '999999',
        allowedTelegramUserIds: ['123456'],
        mappedTelegramFirebaseUid: 'uid_owner_tg',
      }),
    ).toThrow(AuthVerificationError);

    expect(
      resolveVerifiedUid({
        channel: 'telegram',
        verifiedTelegramUserId: '123456',
        allowedTelegramUserIds: ['123456'],
        mappedTelegramFirebaseUid: 'uid_owner_tg',
      }),
    ).toBe('uid_owner_tg');

    // Tampered token rejected
    const tampered = `${validWebToken.slice(0, -4)}AAAA`;
    await expect(
      verifyWebFirebaseIdToken({
        idToken: tampered,
        projectId: 'emanetdefteri',
        jwks: { keys: [publicJwk] },
        nowSeconds: nowSec,
      }),
    ).rejects.toThrow(AuthVerificationError);
  });

  it('enforces leaf-level RTDB rules: rejects direct browser tokens without katipCoordinator and rejects revoked IDs', async () => {
    const { kp } = await generateTestRsaMaterial();
    const nowSec = Math.floor(Date.now() / 1000);

    const browserToken = await signTestIdToken({
      privateKey: kp.privateKey,
      kid: 'test-key-1',
      aud: 'emanetdefteri',
      iss: 'https://securetoken.google.com/emanetdefteri',
      sub: 'uid_1',
      iat: nowSec - 10,
      exp: nowSec + 3600,
      katipCoordinator: false,
    });

    const coordinatorToken = await signTestIdToken({
      privateKey: kp.privateKey,
      kid: 'test-key-1',
      aud: 'emanetdefteri',
      iss: 'https://securetoken.google.com/emanetdefteri',
      sub: 'uid_1',
      iat: nowSec - 10,
      exp: nowSec + 3600,
      katipCoordinator: true,
    });

    // Direct browser SDK write blocked
    const directAttempt = evaluatePlannedRtdbWriteRule({
      authToken: browserToken,
      targetUid: 'uid_1',
      collection: 'emanets',
      recordId: 'e_1',
      katipRevokedMap: {},
    });
    expect(directAttempt.allowed).toBe(false);

    // Coordinator token allowed when not revoked
    const coordAttempt = evaluatePlannedRtdbWriteRule({
      authToken: coordinatorToken,
      targetUid: 'uid_1',
      collection: 'emanets',
      recordId: 'katip_a1',
      katipRevokedMap: {},
    });
    expect(coordAttempt.allowed).toBe(true);

    // Coordinator token blocked on revoked recordId
    const revokedAttempt = evaluatePlannedRtdbWriteRule({
      authToken: coordinatorToken,
      targetUid: 'uid_1',
      collection: 'emanets',
      recordId: 'katip_a1',
      katipRevokedMap: { katip_a1: true },
    });
    expect(revokedAttempt.allowed).toBe(false);

    // Cross-UID write blocked
    const crossUidAttempt = evaluatePlannedRtdbWriteRule({
      authToken: coordinatorToken,
      targetUid: 'uid_other',
      collection: 'emanets',
      recordId: 'katip_a1',
      katipRevokedMap: {},
    });
    expect(crossUidAttempt.allowed).toBe(false);
  });
});
