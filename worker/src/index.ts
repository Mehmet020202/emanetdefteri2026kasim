import { KatipCoordinatorDO, type WorkerEnv } from './durableObject';
import { AuthVerificationError, resolveVerifiedUid } from './firebaseAuth';
import { DEFAULT_GEMINI_MODEL } from './geminiClient';
import { DEFAULT_GOOGLE_JWKS_URL, GoogleJwksVerifier } from './jwksClient';
import type { LedgerCommand } from './ledgerContract';
import {
  extractTelegramActor,
  parseAllowedTelegramIds,
  verifyTelegramWebhookSecret,
  type TelegramUpdatePayload,
} from './telegramHandler';

export { KatipCoordinatorDO, type WorkerEnv };

let sharedJwksVerifier: GoogleJwksVerifier | null = null;
let sharedJwksUrl = '';

function getJwksVerifier(env: WorkerEnv): GoogleJwksVerifier {
  const targetUrl = (env.GOOGLE_JWKS_URL || DEFAULT_GOOGLE_JWKS_URL).trim();
  if (!sharedJwksVerifier || sharedJwksUrl !== targetUrl) {
    sharedJwksVerifier = new GoogleJwksVerifier(targetUrl);
    sharedJwksUrl = targetUrl;
  }
  return sharedJwksVerifier;
}

function parseAllowedOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/g, ''))
    .filter(Boolean);
}

function buildCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/g, '');
  const allowed = parseAllowedOrigins(env.ALLOWED_WEB_ORIGINS);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function withCors(response: Response, corsHeaders: Record<string, string>): Response {
  const merged = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders)) {
    merged.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}

function apiJson(payload: unknown, status = 200, corsHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function extractBearerToken(request: Request): string {
  const auth = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : '';
}

async function readJsonBody<T = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new AuthVerificationError('Geçersiz JSON istek gövdesi.', 400);
  }
}

async function authenticateWebRequest(
  request: Request,
  env: WorkerEnv,
  untrustedClientBodyUid?: string,
): Promise<string> {
  const idToken = extractBearerToken(request);
  if (!idToken) {
    throw new AuthVerificationError('Authorization Bearer Firebase ID Token gerekli.', 401);
  }
  const projectId = (env.FIREBASE_PROJECT_ID || '').trim();
  if (!projectId) {
    throw new AuthVerificationError('FIREBASE_PROJECT_ID yapılandırılmamış.', 500);
  }
  const verifier = getJwksVerifier(env);
  const verified = await verifier.verifyIdToken({
    idToken,
    projectId,
  });

  return resolveVerifiedUid({
    channel: 'web',
    verifiedWebTokenUid: verified.uid,
    untrustedClientBodyUid,
  });
}

function mapPathToLedgerCommand(pathname: string, body: Record<string, unknown>): LedgerCommand {
  if (pathname === '/api/ledger/command') {
    return body as unknown as LedgerCommand;
  }
  const clientMutationId = String(body.clientMutationId || '');

  switch (pathname) {
    case '/api/ledger/customer/save':
      return {
        kind: 'customer_save',
        clientMutationId,
        mode: body.mode === 'update' ? 'update' : 'create',
        customer: (body.customer ?? body) as Extract<LedgerCommand, { kind: 'customer_save' }>['customer'],
      };
    case '/api/ledger/customer/delete':
      return {
        kind: 'customer_delete',
        clientMutationId,
        customerId: String(body.customerId || ''),
      };
    case '/api/ledger/emanet/save':
      return {
        kind: 'emanet_save',
        clientMutationId,
        mode: body.mode === 'update' ? 'update' : 'create',
        record: (body.record ?? body) as Extract<LedgerCommand, { kind: 'emanet_save' }>['record'],
      };
    case '/api/ledger/emanet/delete':
      return {
        kind: 'emanet_delete',
        clientMutationId,
        recordId: String(body.recordId || ''),
      };
    case '/api/ledger/debt/save':
      return {
        kind: 'debt_save',
        clientMutationId,
        mode: body.mode === 'update' ? 'update' : 'create',
        record: (body.record ?? body) as Extract<LedgerCommand, { kind: 'debt_save' }>['record'],
      };
    case '/api/ledger/debt/delete':
      return {
        kind: 'debt_delete',
        clientMutationId,
        recordId: String(body.recordId || ''),
      };
    case '/api/ledger/type/save':
      return {
        kind: 'type_save',
        clientMutationId,
        mode: body.mode === 'update' ? 'update' : 'create',
        emanetType: (body.emanetType ?? body) as Extract<LedgerCommand, { kind: 'type_save' }>['emanetType'],
      };
    case '/api/ledger/type/delete':
      return {
        kind: 'type_delete',
        clientMutationId,
        typeId: String(body.typeId || ''),
      };
    case '/api/ledger/trash/restore':
      return {
        kind: 'trash_restore',
        clientMutationId,
        trashId: String(body.trashId || ''),
      };
    case '/api/ledger/trash/delete-permanent':
      return {
        kind: 'trash_delete_permanent',
        clientMutationId,
        trashIds: Array.isArray(body.trashIds) ? body.trashIds.map(String) : [],
      };
    case '/api/ledger/trash/empty':
      return {
        kind: 'trash_empty',
        clientMutationId,
      };
    case '/api/ledger/settings/save':
      return {
        kind: 'settings_save',
        clientMutationId,
        settings: (body.settings ?? {}) as Extract<LedgerCommand, { kind: 'settings_save' }>['settings'],
      };
    case '/api/ledger/backup/import':
      return {
        kind: 'backup_import',
        clientMutationId,
        payload: body.payload as Extract<LedgerCommand, { kind: 'backup_import' }>['payload'],
      };
    default:
      throw new AuthVerificationError('Desteklenmeyen defter (ledger) uç noktası.', 404);
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return apiJson(
        {
          ok: true,
          service: 'katip-coordinator-worker',
          stage: 2,
          geminiModel: (env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
        },
        200,
        corsHeaders,
      );
    }

    if (url.pathname === '/telegram/webhook' && request.method === 'POST') {
      const secretValid = await verifyTelegramWebhookSecret(
        request.headers.get('X-Telegram-Bot-Api-Secret-Token'),
        env.TELEGRAM_WEBHOOK_SECRET,
      );
      if (!secretValid) {
        return apiJson({ ok: false, error: 'Geçersiz Telegram webhook gizli anahtarı.' }, 401);
      }

      let update: TelegramUpdatePayload;
      try {
        update = await readJsonBody<TelegramUpdatePayload>(request);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Geçersiz JSON.';
        return apiJson({ ok: false, error: msg }, 400);
      }

      if (typeof update.update_id !== 'number') {
        return apiJson({ ok: false, error: 'Telegram update_id eksik.' }, 400);
      }

      const actor = extractTelegramActor(update);
      try {
        const verifiedUid = resolveVerifiedUid({
          channel: 'telegram',
          verifiedTelegramUserId: actor.fromId,
          allowedTelegramUserIds: parseAllowedTelegramIds(env.ALLOWED_TELEGRAM_USER_IDS),
          mappedTelegramFirebaseUid: env.TELEGRAM_FIREBASE_UID,
        });

        const stub = env.KATIP_COORDINATOR.get(env.KATIP_COORDINATOR.idFromName(verifiedUid));
        const doRes = await stub.fetch('https://katip-do.internal/do/telegram-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uid: verifiedUid, update }),
        });
        const doText = await doRes.text();
        return new Response(doText, {
          status: doRes.status,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      } catch (err) {
        if (err instanceof AuthVerificationError) {
          return apiJson({ ok: false, error: err.message }, err.statusCode);
        }
        return apiJson(
          { ok: false, error: err instanceof Error ? err.message : 'Telegram işleme hatası.' },
          500,
        );
      }
    }

    // Authenticated Web API endpoints (`/api/katip/*` & `/api/ledger/*`)
    if (request.method !== 'POST') {
      return apiJson({ ok: false, message: 'Yalnızca POST desteklenir.' }, 405, corsHeaders);
    }

    try {
      const body = await readJsonBody<Record<string, unknown>>(request);
      const untrustedUid = typeof body.uid === 'string' ? body.uid : undefined;
      const verifiedUid = await authenticateWebRequest(request, env, untrustedUid);
      const stub = env.KATIP_COORDINATOR.get(env.KATIP_COORDINATOR.idFromName(verifiedUid));

      if (url.pathname === '/api/katip/message') {
        const doRes = await stub.fetch('https://katip-do.internal/do/katip-message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: verifiedUid,
            message: typeof body.message === 'string' ? body.message : '',
          }),
        });
        return withCors(doRes, corsHeaders);
      }

      if (url.pathname === '/api/katip/confirm') {
        const doRes = await stub.fetch('https://katip-do.internal/do/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: verifiedUid,
            actionId: typeof body.actionId === 'string' ? body.actionId : '',
          }),
        });
        return withCors(doRes, corsHeaders);
      }

      if (url.pathname === '/api/katip/cancel') {
        const doRes = await stub.fetch('https://katip-do.internal/do/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: verifiedUid,
            actionId: typeof body.actionId === 'string' ? body.actionId : '',
          }),
        });
        return withCors(doRes, corsHeaders);
      }

      if (url.pathname.startsWith('/api/ledger/')) {
        const command = mapPathToLedgerCommand(url.pathname, body);
        const doRes = await stub.fetch('https://katip-do.internal/do/ledger-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: verifiedUid,
            command,
          }),
        });
        return withCors(doRes, corsHeaders);
      }

      return apiJson({ ok: false, message: 'Uç nokta bulunamadı.' }, 404, corsHeaders);
    } catch (err) {
      if (err instanceof AuthVerificationError) {
        return apiJson({ ok: false, kind: 'error', message: err.message }, err.statusCode, corsHeaders);
      }
      return apiJson(
        {
          ok: false,
          kind: 'error',
          message: err instanceof Error ? err.message : 'Beklenmeyen sunucu hatası.',
        },
        500,
        corsHeaders,
      );
    }
  },
};
