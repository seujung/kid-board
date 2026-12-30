const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3";

const OAUTH_SCOPE = "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/userinfo.email";
const OAUTH_STATE_TTL_SEC = 600;
const PAIR_TTL_SEC = 300;
const TOKEN_REFRESH_BUFFER_MS = 60 * 1000;
const MAX_CALENDAR_IDS = 15;

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += (b < 16 ? "0" : "") + b.toString(16);
  }
  return out;
}

function allowedOrigins(env) {
  const raw = env.ALLOWED_ORIGINS || "";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  const list = allowedOrigins(env);
  if (!list.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function jsonResponse(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env),
    },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function errorPage(message) {
  return htmlResponse(
    `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>로그인 오류</title><style>body{font-family:-apple-system,sans-serif;padding:32px;text-align:center;color:#33291f;background:#f4efe6}h1{font-size:22px}p{font-size:16px;line-height:1.5}</style></head><body><h1>Google 로그인을 완료하지 못했어요</h1><p>${escapeHtml(message)}</p><p>이 창을 닫고 할 일 보드에서 다시 시도해 주세요.</p></body></html>`,
    400,
  );
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bearerToken(request) {
  const auth = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+([0-9a-f]{32,128})$/i.exec(auth.trim());
  return match ? match[1] : null;
}

function isOriginAllowed(urlString, env) {
  try {
    const parsed = new URL(urlString);
    return allowedOrigins(env).includes(parsed.origin);
  } catch {
    return false;
  }
}

async function handleAuthStart(request, env, url) {
  const pairId = url.searchParams.get("pairId") || "";
  const returnUrl = url.searchParams.get("returnUrl") || "";
  if (!/^[0-9a-f]{16,64}$/i.test(pairId)) {
    return errorPage("잘못된 연결 요청(pairId)입니다.");
  }
  if (!isOriginAllowed(returnUrl, env)) {
    return errorPage("허용되지 않은 returnUrl입니다.");
  }
  const oauthState = randomHex(24);
  await env.CALENDAR_KV.put(`oauth:${oauthState}`, JSON.stringify({ pairId, returnUrl }), {
    expirationTtl: OAUTH_STATE_TTL_SEC,
  });

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/callback`,
    response_type: "code",
    scope: OAUTH_SCOPE,
    access_type: "offline",
    prompt: "consent select_account",
    state: oauthState,
  });
  return Response.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`, 302);
}

async function handleAuthCallback(request, env, url) {
  const oauthError = url.searchParams.get("error");
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";

  if (state) {
    const storedRaw = await env.CALENDAR_KV.get(`oauth:${state}`);
    await env.CALENDAR_KV.delete(`oauth:${state}`);
    if (!storedRaw) {
      return errorPage("로그인 요청 시간이 지났거나 이미 사용되었습니다.");
    }
    if (oauthError || !code) {
      return errorPage(oauthError === "access_denied" ? "Google 로그인 권한이 취소되었습니다." : "인증 코드를 받지 못했습니다.");
    }

    const { pairId, returnUrl } = JSON.parse(storedRaw);
    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/auth/callback`,
        grant_type: "authorization_code",
      }),
    });
    const tokenJson = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !tokenJson || !tokenJson.access_token) {
      return errorPage("Google 토큰 발급에 실패했습니다.");
    }

    let email = null;
    try {
      const userRes = await fetch(GOOGLE_USERINFO_URL, {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (userRes.ok) {
        const userJson = await userRes.json();
        if (typeof userJson.email === "string") email = userJson.email;
      }
    } catch {
      // 이메일 조회는 선택 정보입니다.
    }

    const sessionToken = randomHex(32);
    const expiresInSec = typeof tokenJson.expires_in === "number" ? tokenJson.expires_in : 3600;
    const session = {
      refreshToken: tokenJson.refresh_token || null,
      accessToken: tokenJson.access_token,
      accessTokenExpiresAt: Date.now() + expiresInSec * 1000,
      email,
    };
    await env.CALENDAR_KV.put(`session:${sessionToken}`, JSON.stringify(session));
    await env.CALENDAR_KV.put(`pair:${pairId}`, JSON.stringify({ sessionToken, email }), {
      expirationTtl: PAIR_TTL_SEC,
    });

    const hash = `#calendar_session=${encodeURIComponent(sessionToken)}&calendar_email=${encodeURIComponent(email || "")}`;
    return Response.redirect(`${returnUrl}${hash}`, 302);
  }

  return errorPage("잘못된 콜백 요청입니다.");
}

async function handleAuthPoll(request, env, url) {
  const pairId = url.searchParams.get("pairId") || "";
  if (!/^[0-9a-f]{16,64}$/i.test(pairId)) {
    return jsonResponse({ error: "invalid_pair_id" }, 400, request, env);
  }
  const raw = await env.CALENDAR_KV.get(`pair:${pairId}`);
  if (!raw) {
    return jsonResponse({ status: "pending" }, 200, request, env);
  }
  await env.CALENDAR_KV.delete(`pair:${pairId}`);
  const parsed = JSON.parse(raw);
  return jsonResponse(
    { status: "ready", sessionToken: parsed.sessionToken, email: parsed.email || null },
    200,
    request,
    env,
  );
}

async function handleAuthLogout(request, env) {
  const token = bearerToken(request);
  if (!token) return jsonResponse({ error: "unauthorized" }, 401, request, env);

  const key = `session:${token}`;
  const raw = await env.CALENDAR_KV.get(key);
  await env.CALENDAR_KV.delete(key);

  if (raw) {
    try {
      const session = JSON.parse(raw);
      if (session.refreshToken) {
        await fetch(GOOGLE_REVOKE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: session.refreshToken }),
        });
      }
    } catch {
      // 해지 실패는 무시합니다.
    }
  }
  return jsonResponse({ ok: true }, 200, request, env);
}

async function getValidAccessToken(token, env) {
  const key = `session:${token}`;
  const raw = await env.CALENDAR_KV.get(key);
  if (!raw) return { ok: false, status: 401, error: "reauth_required" };

  const session = JSON.parse(raw);
  if (session.accessToken && typeof session.accessTokenExpiresAt === "number" && Date.now() < session.accessTokenExpiresAt - TOKEN_REFRESH_BUFFER_MS) {
    return { ok: true, accessToken: session.accessToken, email: session.email || null };
  }

  if (!session.refreshToken) {
    await env.CALENDAR_KV.delete(key);
    return { ok: false, status: 401, error: "reauth_required" };
  }

  const refreshRes = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: session.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const refreshJson = await refreshRes.json().catch(() => null);
  if (!refreshRes.ok || !refreshJson || !refreshJson.access_token) {
    if (refreshJson && refreshJson.error === "invalid_grant") {
      await env.CALENDAR_KV.delete(key);
      return { ok: false, status: 401, error: "reauth_required" };
    }
    return { ok: false, status: 502, error: "token_refresh_failed" };
  }

  const expiresInSec = typeof refreshJson.expires_in === "number" ? refreshJson.expires_in : 3600;
  const updated = {
    ...session,
    accessToken: refreshJson.access_token,
    accessTokenExpiresAt: Date.now() + expiresInSec * 1000,
  };
  await env.CALENDAR_KV.put(key, JSON.stringify(updated));
  return { ok: true, accessToken: updated.accessToken, email: updated.email || null };
}

async function handleCalendars(request, env) {
  const token = bearerToken(request);
  if (!token) return jsonResponse({ error: "unauthorized" }, 401, request, env);

  const auth = await getValidAccessToken(token, env);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, request, env);

  const res = await fetch(`${GOOGLE_CALENDAR_API}/users/me/calendarList?minAccessRole=reader&showHidden=false`, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
  });
  if (res.status === 401) {
    return jsonResponse({ error: "reauth_required" }, 401, request, env);
  }
  if (!res.ok) {
    return jsonResponse({ error: "calendar_list_failed" }, 502, request, env);
  }
  const body = await res.json();
  const items = Array.isArray(body.items) ? body.items : [];
  const calendars = items.map((c) => ({
    id: c.id,
    summary: c.summaryOverride || c.summary || c.id,
    color: c.backgroundColor || null,
    primary: Boolean(c.primary),
  }));
  return jsonResponse({ email: auth.email, calendars }, 200, request, env);
}

async function handleEvents(request, env, url) {
  const token = bearerToken(request);
  if (!token) return jsonResponse({ error: "unauthorized" }, 401, request, env);

  const rawIds = url.searchParams.get("calendarIds") || "";
  const timeMin = url.searchParams.get("timeMin") || "";
  const timeMax = url.searchParams.get("timeMax") || "";
  if (!timeMin || !timeMax) {
    return jsonResponse({ error: "missing_time_bounds" }, 400, request, env);
  }

  const seen = new Set();
  const calendarIds = [];
  for (const part of rawIds.split(",")) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    calendarIds.push(id);
    if (calendarIds.length >= MAX_CALENDAR_IDS) break;
  }
  if (calendarIds.length === 0) {
    return jsonResponse({ events: [], fetchedAt: Date.now() }, 200, request, env);
  }

  const auth = await getValidAccessToken(token, env);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, request, env);

  const results = await Promise.all(
    calendarIds.map(async (calendarId) => {
      const params = new URLSearchParams({
        singleEvents: "true",
        orderBy: "startTime",
        timeMin,
        timeMax,
        maxResults: "50",
      });
      const res = await fetch(
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
        { headers: { Authorization: `Bearer ${auth.accessToken}` } },
      );
      if (res.status === 401) {
        return { unauthorized: true, items: [] };
      }
      if (!res.ok) {
        return { unauthorized: false, items: [] };
      }
      const data = await res.json();
      const items = Array.isArray(data.items) ? data.items : [];
      return {
        unauthorized: false,
        items: items
          .filter((item) => item && item.status !== "cancelled")
          .map((item) => ({
            id: item.id || `${calendarId}:${item.start?.dateTime || item.start?.date || ""}`,
            calendarId,
            title: item.summary || "(제목 없음)",
            start: (item.start && (item.start.dateTime || item.start.date)) || null,
            end: (item.end && (item.end.dateTime || item.end.date)) || null,
            allDay: Boolean(item.start && item.start.date && !item.start.dateTime),
          })),
      };
    }),
  );

  if (results.some((r) => r.unauthorized)) {
    return jsonResponse({ error: "reauth_required" }, 401, request, env);
  }

  const events = results.flatMap((r) => r.items);
  return jsonResponse({ events, fetchedAt: Date.now() }, 200, request, env);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/auth/start") {
      return handleAuthStart(request, env, url);
    }
    if (request.method === "GET" && url.pathname === "/auth/callback") {
      return handleAuthCallback(request, env, url);
    }
    if (request.method === "GET" && url.pathname === "/auth/poll") {
      return handleAuthPoll(request, env, url);
    }
    if (request.method === "POST" && url.pathname === "/auth/logout") {
      return handleAuthLogout(request, env);
    }
    if (request.method === "GET" && url.pathname === "/calendars") {
      return handleCalendars(request, env);
    }
    if (request.method === "GET" && url.pathname === "/events") {
      return handleEvents(request, env, url);
    }

    return jsonResponse({ error: "not_found" }, 404, request, env);
  },
};
