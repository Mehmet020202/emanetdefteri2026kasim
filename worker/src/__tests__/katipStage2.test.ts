import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';
import { KatipCoordinator } from '../coordinator';
import { base64UrlEncodeBytes, base64UrlEncodeJson } from '../firebaseAuth';
import { DEFAULT_GOOGLE_JWKS_URL, GoogleJwksVerifier } from '../jwksClient';
import { FirebaseRtdbRestClient } from '../rtdbRestClient';
import type {
  RtdbAdapter,
  SqlCursorLike,
  SqlStorageLike,
} from '../types';
import { SqliteWalStore } from '../walStore';

/**
 * Wraps Node 22 built-in `node:sqlite` DatabaseSync into Cloudflare Durable Object `SqlStorageLike`
 * so `SqliteWalStore` executes real SQLite SQL statements on disk across crash/restart simulations.
 */
function createNodeSqliteAdapter(db: DatabaseSync): SqlStorageLike {
  return {
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlCursorLike<T> {
      const trimmed = query.trim().toUpperCase();
      if (trimmed.startsWith('SELECT')) {
        const stmt = db.prepare(query);
        const rows = stmt.all(...(bindings as Array<string | number | null>)) as T[];
        return {
          toArray: () => rows,
          one: () => (rows.length > 0 ? rows[0] : null),
        };
      }
      if (bindings.length === 0) {
        db.exec(query);
        return { toArray: () => [], one: () => null };
      }
      const stmt = db.prepare(query);
      stmt.run(...(bindings as Array<string | number | null>));
      return { toArray: () => [], one: () => null };
    },
  };
}

function generateTestRsaKeyPair(): {
  privateKeyPem: string;
  publicKeyPem: string;
  publicJwk: JsonWebKey & { kid: string };
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const pubObj = crypto.createPublicKey(publicKey);
  const jwk = pubObj.export({ format: 'jwk' }) as JsonWebKey;
  return {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    publicJwk: { ...jwk, kid: 'test-jwk-1', alg: 'RS256', use: 'sig' },
  };
}

function signTestJwt(params: {
  privateKeyPem: string;
  kid?: string;
  payload: Record<string, unknown>;
}): string {
  const header: Record<string, unknown> = { alg: 'RS256', typ: 'JWT' };
  if (params.kid) header.kid = params.kid;
  const signingInput = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(params.payload)}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  const sig = signer.sign(params.privateKeyPem);
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

class InProcessMockRtdbForSqliteTest implements RtdbAdapter {
  public readonly state = {
    customers: {
      c1: {
        id: 'c1',
        ad: 'Ahmet',
        soyad: 'Yılmaz',
        telefon: '',
        email: '',
        adres: '',
        not: '',
        sira: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    } as Record<string, Record<string, unknown>>,
    emanets: {
      e_init: {
        id: 'e_init',
        musteriId: 'c1',
        turId: 't1',
        islemTipi: 'emanet-birak',
        miktar: 100,
        aciklama: 'Açılış',
        tarih: '2026-01-02T00:00:00.000Z',
        createdAt: '2026-01-02T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
    } as Record<string, Record<string, unknown>>,
    debts: {} as Record<string, Record<string, unknown>>,
    emanetTypes: {
      t1: {
        id: 't1',
        isim: 'Has Altın',
        takipSekli: 'gram',
        sembol: 'Au',
        renk: '#B38B3F',
        aciklama: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    } as Record<string, Record<string, unknown>>,
    trash: {} as Record<string, Record<string, unknown>>,
    katipRevoked: {} as Record<string, boolean>,
    katipLogs: {} as Record<string, Record<string, unknown>>,
    katipMutations: {} as Record<string, Record<string, unknown>>,
  };

  public failNextPatchWithTimeout = false;
  public timeoutPatchStillLanded = false;

  async fetchSnapshot() {
    return {
      customers: Object.values(this.state.customers) as never[],
      emanets: Object.values(this.state.emanets) as never[],
      debts: Object.values(this.state.debts) as never[],
      emanetTypes: Object.values(this.state.emanetTypes) as never[],
      trash: Object.values(this.state.trash) as never[],
    };
  }

  async getRecord<T = Record<string, unknown>>(_uid: string, collection: string, recordId: string) {
    const col = (this.state as Record<string, Record<string, unknown>>)[collection];
    return col && col[recordId] ? (col[recordId] as T) : null;
  }

  async putRecord(_uid: string, collection: string, recordId: string, data: unknown) {
    if (this.state.katipRevoked[recordId]) {
      throw new Error('403 Permission denied (katipRevoked barrier active)');
    }
    const col = (this.state as Record<string, Record<string, unknown>>)[collection];
    col[recordId] = data;
  }

  async patchUserPaths(_uid: string, updates: Record<string, unknown>) {
    const applyUpdates = () => {
      for (const [pathKey, val] of Object.entries(updates)) {
        const [colName, recId] = pathKey.split('/');
        const col = (this.state as Record<string, Record<string, unknown>>)[colName];
        if (!col || !recId) continue;
        if (val === null) delete col[recId];
        else col[recId] = val;
      }
    };

    if (this.failNextPatchWithTimeout) {
      this.failNextPatchWithTimeout = false;
      if (this.timeoutPatchStillLanded) {
        applyUpdates();
      }
      throw new Error('Simulated network timeout after PATCH send');
    }
    applyUpdates();
  }

  async revokeRecordId(_uid: string, recordId: string) {
    this.state.katipRevoked[recordId] = true;
  }

  async writeAuditLog(_uid: string, actionId: string, logEntry: Record<string, unknown>) {
    this.state.katipLogs[actionId] = logEntry;
  }
}

describe('AŞAMA 2 — Gerçek SQLite WAL, Wrangler DO (workerd), Token/JWKS, Gemini ve Telegram Entegrasyonu', () => {
  describe('1. Gerçek SQLite (node:sqlite) Kalıcılık, Çoklu-PATCH Kurtarma ve Option B Ledger Komutları', () => {
    it('SQLite disk dosyası kapanıp yeniden açıldığında fencing_state, tx_wal ve Option B multi-path PATCH kurtarma deterministik çalışır', async () => {
      const dbPath = path.join(os.tmpdir(), `katip_wal_${Date.now()}_${Math.random()}.sqlite`);
      const mockRtdb = new InProcessMockRtdbForSqliteTest();

      // Simulate timeout where PATCH actually landed on Firebase before disconnect
      mockRtdb.failNextPatchWithTimeout = true;
      mockRtdb.timeoutPatchStillLanded = true;

      let db = new DatabaseSync(dbPath);
      try {
        const wal = new SqliteWalStore(createNodeSqliteAdapter(db));
        const coord = new KatipCoordinator({
          uid: 'u_sqlite_1',
          wal,
          rtdb: mockRtdb,
          getAuthToken: async () => 'tok',
        });

        const delRes = await coord.executeLedgerCommand({
          kind: 'emanet_delete',
          clientMutationId: 'mut_del_1',
          recordId: 'e_init',
        });

        expect(delRes.ok).toBe(true);
        expect(delRes.status).toBe('completed');
        // Record moved to trash once, sentinel created
        expect(mockRtdb.state.emanets.e_init).toBeUndefined();
        expect(Object.keys(mockRtdb.state.trash)).toHaveLength(1);
        expect(mockRtdb.state.katipRevoked.e_init).toBe(true);
        expect(wal.getCurrentFencingEpoch()).toBe(1);
      } finally {
        db.close();
      }

      // Reopen the EXACT same SQLite file as if Durable Object restarted
      db = new DatabaseSync(dbPath);
      try {
        const wal2 = new SqliteWalStore(createNodeSqliteAdapter(db));
        const coord2 = new KatipCoordinator({
          uid: 'u_sqlite_1',
          wal: wal2,
          rtdb: mockRtdb,
          getAuthToken: async () => 'tok',
        });

        expect(wal2.getCurrentFencingEpoch()).toBe(1);

        // Replay of the exact same clientMutationId after DO restart must NOT delete/duplicate again
        const replay = await coord2.executeLedgerCommand({
          kind: 'emanet_delete',
          clientMutationId: 'mut_del_1',
          recordId: 'e_init',
        });
        expect(replay.ok).toBe(true);
        expect(replay.idempotentReplay).toBe(true);
        expect(Object.keys(mockRtdb.state.trash)).toHaveLength(1);

        // Now restore from trash through the restarted SQLite coordinator
        const trashId = Object.keys(mockRtdb.state.trash)[0];
        const restoreRes = await coord2.executeLedgerCommand({
          kind: 'trash_restore',
          clientMutationId: 'mut_restore_1',
          trashId,
        });
        expect(restoreRes.ok).toBe(true);
        expect(mockRtdb.state.emanets.e_init).toBeDefined();
        expect(Object.keys(mockRtdb.state.trash)).toHaveLength(0);
      } finally {
        db.close();
        fs.rmSync(dbPath, { force: true });
      }
    });
  });

  describe('2. Gerçek Local Wrangler (workerd) Durable Object + ctx.storage.sql Uçtan Uca Entegrasyon', () => {
    const uid = 'test_uid_1';
    const projectId = 'emanetdefteri-test';
    const keys = generateTestRsaKeyPair();
    let mockServer: http.Server;
    let mockBaseUrl = '';
    let worker: Unstable_DevWorker;
    let persistDir = '';

    // Shared simulated external upstream states observed by workerd over real HTTP fetch
    let rtdbState: Record<string, Record<string, unknown>> = {};
    let sentTelegramMessages: Array<{ method: string; payload: Record<string, unknown> }> = [];
    let geminiRequests: Array<Record<string, unknown>> = [];
    let exchangedCustomTokens: string[] = [];
    let simulateNextEmanetPutSlow = false;

    beforeAll(async () => {
      rtdbState = {
        customers: {
          c1: {
            id: 'c1',
            ad: 'Ahmet',
            soyad: 'Yılmaz',
            telefon: '05550000001',
            email: '',
            adres: '',
            not: '',
            sira: 1,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        emanets: {
          e1: {
            id: 'e1',
            musteriId: 'c1',
            turId: 't1',
            islemTipi: 'emanet-birak',
            miktar: 100,
            aciklama: 'Başlangıç emanet',
            tarih: '2026-01-02T10:00:00.000Z',
            createdAt: '2026-01-02T10:00:00.000Z',
            updatedAt: '2026-01-02T10:00:00.000Z',
          },
        },
        debts: {},
        emanetTypes: {
          t1: {
            id: 't1',
            isim: 'Has Altın',
            takipSekli: 'gram',
            sembol: 'Au',
            renk: '#B38B3F',
            aciklama: '',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        trash: {},
        settings: {
          theme: 'light',
          autoBackup: false,
          backupFrequency: 'weekly',
        },
        katipRevoked: {},
        katipLogs: {},
        katipMutations: {},
      };

      mockServer = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          try {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

          const sendJson = (code: number, obj: unknown) => {
            res.writeHead(code, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(obj));
          };

          // 1. Google JWKS endpoint
          if (reqUrl.pathname === '/jwks' && req.method === 'GET') {
            return sendJson(200, { keys: [keys.publicJwk] });
          }

          // 2. Identity Toolkit signInWithCustomToken
          if (
            reqUrl.pathname === '/identitytoolkit/accounts:signInWithCustomToken' &&
            req.method === 'POST'
          ) {
            const parsed = JSON.parse(rawBody) as { token: string };
            exchangedCustomTokens.push(parsed.token);

            // Cryptographically verify RS256 custom token minted inside workerd!
            const parts = parsed.token.split('.');
            const verifier = crypto.createVerify('RSA-SHA256');
            verifier.update(`${parts[0]}.${parts[1]}`);
            const sigBytes = Buffer.from(parts[2], 'base64url');
            const sigOk = verifier.verify(keys.publicKeyPem, sigBytes);
            if (!sigOk) {
              return sendJson(400, { error: { message: 'INVALID_CUSTOM_TOKEN_SIG' } });
            }
            const customPayload = JSON.parse(
              Buffer.from(parts[1], 'base64url').toString('utf8'),
            ) as { uid: string; claims?: { katipCoordinator?: boolean } };

            if (customPayload.uid !== uid || customPayload.claims?.katipCoordinator !== true) {
              return sendJson(400, { error: { message: 'MISSING_COORDINATOR_CLAIM' } });
            }

            const nowSec = Math.floor(Date.now() / 1000);
            const idToken = signTestJwt({
              privateKeyPem: keys.privateKeyPem,
              kid: keys.publicJwk.kid,
              payload: {
                aud: projectId,
                iss: `https://securetoken.google.com/${projectId}`,
                sub: uid,
                iat: nowSec - 5,
                exp: nowSec + 3600,
                katipCoordinator: true,
              },
            });

            return sendJson(200, { idToken, expiresIn: '3600' });
          }

          // 3. Gemini generateContent mock (verifies NO customer PII is leaked in payload)
          if (reqUrl.pathname.startsWith('/gemini/models/') && req.method === 'POST') {
            const reqJson = JSON.parse(rawBody) as {
              contents?: Array<{ parts?: Array<{ text?: string }> }>;
              systemInstruction?: { parts?: Array<{ text?: string }> };
            };
            geminiRequests.push(reqJson);
            const prompt = reqJson.contents?.[0]?.parts?.[0]?.text || '';

            const intentObj = prompt.toLowerCase().includes('iade')
              ? {
                  intent: 'mutate_emanet',
                  customerQuery: 'Ahmet Yılmaz',
                  typeQuery: 'Has Altın',
                  emanetIslemTipi: 'emanet-al',
                  amount: 60,
                  note: 'Test iade',
                }
              : prompt.toLowerCase().includes('bakiye')
                ? {
                    intent: 'query_customer_balance',
                    customerQuery: 'Ahmet Yılmaz',
                  }
                : {
                    intent: 'mutate_emanet',
                    customerQuery: 'Ahmet Yılmaz',
                    typeQuery: 'Has Altın',
                    emanetIslemTipi: 'emanet-birak',
                    amount: 10,
                  };

            return sendJson(200, {
              candidates: [{ content: { parts: [{ text: JSON.stringify(intentObj) }] } }],
            });
          }

          // 4. Telegram Bot API mock
          if (reqUrl.pathname.startsWith('/telegram/bot')) {
            const method = reqUrl.pathname.split('/').pop() || '';
            sentTelegramMessages.push({
              method,
              payload: JSON.parse(rawBody || '{}') as Record<string, unknown>,
            });
            return sendJson(200, { ok: true, result: { message_id: 999 } });
          }

          // 5. Firebase RTDB REST endpoint mock enforcing ?auth=<idToken> & katipRevoked
          if (reqUrl.pathname.startsWith('/rtdb/')) {
            const authToken = reqUrl.searchParams.get('auth') || '';
            if (!authToken) {
              return sendJson(401, { error: 'Permission denied' });
            }
            const cleanPath = reqUrl.pathname
              .replace(/^\/rtdb\//, '')
              .replace(/\.json$/, '');
            const segments = cleanPath.split('/').filter(Boolean);
            // Expect users/{uid}/...
            if (segments[0] !== 'users' || segments[1] !== uid) {
              return sendJson(403, { error: 'Permission denied' });
            }

            const collection = segments[2];
            const recordId = segments[3];

            if (req.method === 'GET') {
              if (!collection) return sendJson(200, rtdbState);
              const colObj = rtdbState[collection] ?? null;
              if (!recordId) return sendJson(200, colObj);
              return sendJson(200, colObj ? (colObj[recordId] ?? null) : null);
            }

            if (req.method === 'PUT') {
              const handlePut = () => {
                if (!collection || !recordId) return sendJson(400, { error: 'Bad path' });
                if (
                  collection !== 'katipRevoked' &&
                  collection !== 'katipLogs' &&
                  rtdbState.katipRevoked?.[recordId]
                ) {
                  return sendJson(403, { error: 'Revoked by katipRevoked barrier' });
                }
                rtdbState[collection] = rtdbState[collection] || {};
                rtdbState[collection][recordId] = JSON.parse(rawBody);
                return sendJson(200, JSON.parse(rawBody));
              };

              if (simulateNextEmanetPutSlow && collection === 'emanets') {
                simulateNextEmanetPutSlow = false;
                setTimeout(handlePut, 120);
                return;
              }
              return handlePut();
            }

            if (req.method === 'PATCH' && !collection) {
              const updates = JSON.parse(rawBody) as Record<string, unknown>;
              for (const [k, v] of Object.entries(updates)) {
                const [col, id] = k.split('/');
                if (!col || !id) continue;
                rtdbState[col] = rtdbState[col] || {};
                if (v === null) delete rtdbState[col][id];
                else rtdbState[col][id] = v;
              }
              return sendJson(200, updates);
            }
          }

          return sendJson(404, { error: `Unhandled mock path: ${reqUrl.pathname}` });
          } catch (mockErr) {
            console.error('[mockServer error]', mockErr);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: String(mockErr) }));
          }
        });
      });

      await new Promise<void>((resolve) => {
        mockServer.listen(0, '127.0.0.1', () => resolve());
      });
      const addr = mockServer.address() as { port: number };
      mockBaseUrl = `http://127.0.0.1:${addr.port}`;

      persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-wrangler-do-'));
      const testSaJson = JSON.stringify({
        project_id: projectId,
        client_email: 'katip-test@emanetdefteri.iam.gserviceaccount.com',
        private_key: keys.privateKeyPem,
      });

      worker = await unstable_dev('worker/src/index.ts', {
        config: 'worker/wrangler.toml',
        ip: '127.0.0.1',
        local: true,
        persistTo: persistDir,
        experimental: { disableExperimentalWarning: true },
        vars: {
          FIREBASE_PROJECT_ID: projectId,
          FIREBASE_DATABASE_URL: `${mockBaseUrl}/rtdb`,
          FIREBASE_WEB_API_KEY: 'test-web-api-key',
          FIREBASE_SERVICE_ACCOUNT_JSON: testSaJson,
          GEMINI_API_KEY: 'test-gemini-key',
          GEMINI_MODEL: 'gemini-3.5-flash-lite',
          ALLOWED_WEB_ORIGINS: 'http://localhost:3000',
          TELEGRAM_BOT_TOKEN: '12345:TEST_TOKEN',
          TELEGRAM_WEBHOOK_SECRET: 'tg_super_secret_42',
          ALLOWED_TELEGRAM_USER_IDS: '777888',
          TELEGRAM_FIREBASE_UID: uid,
          IDENTITY_TOOLKIT_BASE_URL: `${mockBaseUrl}/identitytoolkit`,
          GOOGLE_JWKS_URL: `${mockBaseUrl}/jwks`,
          GEMINI_API_BASE_URL: `${mockBaseUrl}/gemini`,
          TELEGRAM_API_BASE_URL: `${mockBaseUrl}/telegram`,
        },
      });
    }, 30_000);

    afterAll(async () => {
      if (worker) await worker.stop();
      if (mockServer) await new Promise<void>((resolve) => mockServer.close(() => resolve()));
      if (persistDir) fs.rmSync(persistDir, { recursive: true, force: true });
    }, 15_000);

    function mintWebIdToken(targetUid = uid): string {
      const nowSec = Math.floor(Date.now() / 1000);
      return signTestJwt({
        privateKeyPem: keys.privateKeyPem,
        kid: keys.publicJwk.kid,
        payload: {
          aud: projectId,
          iss: `https://securetoken.google.com/${projectId}`,
          sub: targetUid,
          iat: nowSec - 5,
          exp: nowSec + 3600,
        },
      });
    }

    it('GET /api/health ve katı CORS kuralları workerd üzerinde doğru çalışır', async () => {
      const resAllowed = await worker.fetch('http://localhost/api/health', {
        headers: { Origin: 'http://localhost:3000' },
      });
      expect(resAllowed.status).toBe(200);
      expect(resAllowed.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000');
      const data = (await resAllowed.json()) as { ok: boolean; geminiModel: string };
      expect(data.ok).toBe(true);
      expect(data.geminiModel).toBe('gemini-3.5-flash-lite');

      const resDenied = await worker.fetch('http://localhost/api/health', {
        headers: { Origin: 'https://yetkisiz-domain.example' },
      });
      expect(resDenied.status).toBe(200);
      expect(resDenied.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });

    it('Token eksikliği (401) ve istemci gövdesinden sahte UID gönderimi (403) reddedilir', async () => {
      const noAuthRes = await worker.fetch('http://localhost/api/katip/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Ahmet Yılmaz bakiye' }),
      });
      expect(noAuthRes.status).toBe(401);

      const idToken = mintWebIdToken(uid);
      const spoofRes = await worker.fetch('http://localhost/api/katip/message', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ uid: 'baska_kullanici_uid', message: 'Ahmet Yılmaz bakiye' }),
      });
      const spoofBody = await spoofRes.text();
      expect(spoofRes.status, spoofBody).toBe(403);
    });

    it('Web KÂTİP -> Gemini (PII sızdırmadan) -> DO SQLite onay -> Custom Token -> RTDB yazımı & Eşzamanlı Yarış Testi', async () => {
      const idToken = mintWebIdToken(uid);

      // 1. Ask KÂTİP to return 60g of Has Altın from Ahmet Yılmaz (current balance = 100g)
      const msgRes = await worker.fetch('http://localhost/api/katip/message', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ message: 'Ahmet Yılmaz 60 gram Has Altın emanet iade et' }),
      });
      const msgText = await msgRes.text();
      expect(msgRes.status, msgText).toBe(200);
      const msgBody = JSON.parse(msgText) as {
        ok: boolean;
        kind: string;
        actionId: string;
        summary: string;
      };
      expect(msgBody.ok).toBe(true);
      expect(msgBody.kind).toBe('needs_confirmation');
      expect(msgBody.actionId).toBeTruthy();

      // Verify Gemini never received customer balance / ledger records
      const lastGeminiBody = JSON.stringify(geminiRequests[geminiRequests.length - 1]);
      expect(lastGeminiBody).toContain('Has Altın');
      expect(lastGeminiBody).not.toContain('05550000001');
      expect(lastGeminiBody).not.toContain('Başlangıç emanet');

      // 2. Concurrent Race on real workerd Durable Object SQLite:
      //    Web manual `/api/ledger/emanet/save` (emanet-al 60g) AND KÂTİP `/api/katip/confirm` (emanet-al 60g)
      //    against 100g balance! Strictly ONE may succeed, the other MUST be rejected.
      const [webLedgerRes, katipConfirmRes] = await Promise.all([
        worker.fetch('http://localhost/api/ledger/emanet/save', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            clientMutationId: 'race_web_mut_1',
            mode: 'create',
            record: {
              musteriId: 'c1',
              turId: 't1',
              islemTipi: 'emanet-al',
              miktar: 60,
              aciklama: 'Web manuel iade',
            },
          }),
        }),
        worker.fetch('http://localhost/api/katip/confirm', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ actionId: msgBody.actionId }),
        }),
      ]);

      const r1 = (await webLedgerRes.json()) as { ok: boolean };
      const r2 = (await katipConfirmRes.json()) as { ok: boolean };
      const successCount = [r1.ok, r2.ok].filter(Boolean).length;
      expect(successCount).toBe(1);

      // Verify Custom Token exchange happened against Identity Toolkit with RS256 + claim
      expect(exchangedCustomTokens.length).toBeGreaterThanOrEqual(1);

      // Verify balance in RTDB is strictly 40g (100 - 60), never -20g
      const totalRemaining = Object.values(rtdbState.emanets).reduce<number>((sum, rawRec) => {
        const rec = rawRec as Record<string, unknown>;
        const amt = Number(rec.miktar);
        return rec.islemTipi === 'emanet-birak' ? sum + amt : sum - amt;
      }, 0);
      expect(totalRemaining).toBe(40);

      // 3. Replay same Web clientMutationId -> idempotentReplay, balance stays 40g
      const replayRes = await worker.fetch('http://localhost/api/ledger/emanet/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          clientMutationId: 'race_web_mut_1',
          mode: 'create',
          record: {
            musteriId: 'c1',
            turId: 't1',
            islemTipi: 'emanet-al',
            miktar: 60,
          },
        }),
      });
      const replayJson = (await replayRes.json()) as { ok: boolean; idempotentReplay?: boolean };
      if (r1.ok) {
        expect(replayJson.ok).toBe(true);
        expect(replayJson.idempotentReplay).toBe(true);
      }

      // 4. Web ledger customer create + debt save via Option B endpoints
      const custRes = await worker.fetch('http://localhost/api/ledger/customer/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          clientMutationId: 'cust_mut_99',
          mode: 'create',
          customer: { ad: 'Ayşe', soyad: 'Demir', telefon: '05559998877' },
        }),
      });
      expect(custRes.status).toBe(200);
      expect(rtdbState.customers.cust_cust_mut_99).toBeDefined();
    });

    it('Telegram webhook doğrulama, yetki engeli, yinelenen updateId engeli, sesli mesaj ve inline onay akışı workerd üzerinde çalışır', async () => {
      // 1. Bad secret -> 401
      const badSecretRes = await worker.fetch('http://localhost/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'wrong_secret',
        },
        body: JSON.stringify({
          update_id: 5000,
          message: { message_id: 1, from: { id: 777888 }, chat: { id: 777888 }, text: '/start' },
        }),
      });
      expect(badSecretRes.status).toBe(401);

      // 2. Unauthorized Telegram user -> 403
      const unauthUserRes = await worker.fetch('http://localhost/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'tg_super_secret_42',
        },
        body: JSON.stringify({
          update_id: 5001,
          message: { message_id: 2, from: { id: 999999 }, chat: { id: 999999 }, text: 'bakiye' },
        }),
      });
      expect(unauthUserRes.status).toBe(403);

      // 3. Authorized Telegram text command creating confirmation inline keyboard
      const sentBefore = sentTelegramMessages.length;
      const tgCmdRes = await worker.fetch('http://localhost/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'tg_super_secret_42',
        },
        body: JSON.stringify({
          update_id: 5002,
          message: {
            message_id: 3,
            from: { id: 777888 },
            chat: { id: 777888 },
            text: 'Ahmet Yılmaz 10 gram has altın emanet bırak',
          },
        }),
      });
      expect(tgCmdRes.status).toBe(200);
      expect(sentTelegramMessages.length).toBe(sentBefore + 1);
      const inlineSend = sentTelegramMessages[sentTelegramMessages.length - 1];
      expect(inlineSend.method).toBe('sendMessage');
      const replyMarkup = inlineSend.payload.reply_markup as {
        inline_keyboard: Array<Array<{ callback_data: string }>>;
      };
      const confirmCallback = replyMarkup.inline_keyboard[0][0].callback_data;
      expect(confirmCallback.startsWith('katip_confirm:')).toBe(true);

      // 4. Duplicate update_id (5002) MUST be ignored by DO SQLite telegram_updates!
      const dupRes = await worker.fetch('http://localhost/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'tg_super_secret_42',
        },
        body: JSON.stringify({
          update_id: 5002,
          message: {
            message_id: 3,
            from: { id: 777888 },
            chat: { id: 777888 },
            text: 'Ahmet Yılmaz 10 gram has altın emanet bırak',
          },
        }),
      });
      const dupJson = (await dupRes.json()) as { status: string };
      expect(dupJson.status).toBe('duplicate_ignored');
      expect(sentTelegramMessages.length).toBe(sentBefore + 1);

      // 5. Authorized callback_query confirmation adds +10g (40 -> 50g)
      const cbRes = await worker.fetch('http://localhost/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'tg_super_secret_42',
        },
        body: JSON.stringify({
          update_id: 5003,
          callback_query: {
            id: 'cbq_1',
            from: { id: 777888 },
            message: { message_id: 4, chat: { id: 777888 } },
            data: confirmCallback,
          },
        }),
      });
      expect(cbRes.status).toBe(200);
      const cbOutcome = (await cbRes.json()) as { status: string; actionOutcome?: { ok: boolean } };
      expect(cbOutcome.status).toBe('completed');
      expect(cbOutcome.actionOutcome?.ok).toBe(true);

      const finalTotal = Object.values(rtdbState.emanets).reduce<number>((sum, rawRec) => {
        const rec = rawRec as Record<string, unknown>;
        const amt = Number(rec.miktar);
        return rec.islemTipi === 'emanet-birak' ? sum + amt : sum - amt;
      }, 0);
      expect(finalTotal).toBe(50);

      // 6. Voice message placeholder reply without ledger mutation
      const voiceRes = await worker.fetch('http://localhost/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'tg_super_secret_42',
        },
        body: JSON.stringify({
          update_id: 5004,
          message: {
            message_id: 5,
            from: { id: 777888 },
            chat: { id: 777888 },
            voice: { file_id: 'voice_123', duration: 4 },
          },
        }),
      });
      expect(voiceRes.status).toBe(200);
      const lastMsg = sentTelegramMessages[sentTelegramMessages.length - 1];
      expect(String(lastMsg.payload.text)).toContain('Sesli mesajlar');
    });
  });

  describe('3. Canlı Ortam Salt-Okunur Doğrulama (Müşteri Verisine Yazma/Silme Yok)', () => {
    it('Gerçek Google JWKS uç noktası ve canlı Firebase RTDB güvenlik kuralı yanıtı doğrulanır (salt-okunur)', async () => {
      // Non-mutating GET probe against live RTDB database URL (no customer data read or modified)
      const liveRtdb = new FirebaseRtdbRestClient(
        'https://emanetdefteri-default-rtdb.europe-west1.firebasedatabase.app',
      );
      const probe = await liveRtdb.probeSecurityRulesEnforced();
      expect(probe.reachable).toBe(true);
      // Must deny unauthenticated GET on users/*
      expect(probe.status).toBe(401);

      // Verify Google public JWKS endpoint returns active signing keys
      const res = await fetch(DEFAULT_GOOGLE_JWKS_URL);
      expect(res.ok).toBe(true);
      const jwks = (await res.json()) as { keys?: Array<{ kid?: string; kty?: string }> };
      expect(Array.isArray(jwks.keys)).toBe(true);
      expect((jwks.keys || []).length).toBeGreaterThanOrEqual(1);
      expect(jwks.keys![0].kty).toBe('RSA');

      // Also verify GoogleJwksVerifier rejects tampered token against real live JWKS
      const verifier = new GoogleJwksVerifier(DEFAULT_GOOGLE_JWKS_URL);
      await expect(
        verifier.verifyIdToken({
          idToken: 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImZha2UifQ.eyJzdWIiOiJ4In0.ZmFrZQ',
          projectId: 'emanetdefteri',
        }),
      ).rejects.toThrow();
    }, 15_000);
  });
});
