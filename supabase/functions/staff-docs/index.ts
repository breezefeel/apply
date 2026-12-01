import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGIN = "https://breezefeel.github.io";
const FAIL_DELAY_MS = 800;
const MAX_FAILS_PER_IP = 8;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const ID_RE = /^p-[a-z0-9-]+$/;

type FailRec = { n: number; first: number };
const failLog = new Map<string, FailRec>();

function corsHeaders(): Headers {
  const h = new Headers();
  h.set("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  h.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "content-type, authorization, apikey, x-client-info");
  h.set("Access-Control-Max-Age", "3600");
  h.set("Vary", "Origin");
  return h;
}

function json(status: number, body: unknown, withCors = true): Response {
  const headers = withCors ? corsHeaders() : new Headers();
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

async function delay(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function pinMatches(provided: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const ha = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(provided)));
  const hb = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(expected)));
  // Constant-time compare of the two fixed-length hashes (no dependency on a runtime-specific timingSafeEqual).
  let diff = ha.length ^ hb.length;
  const len = Math.max(ha.length, hb.length);
  for (let i = 0; i < len; i++) {
    diff |= (ha[i] ?? 0) ^ (hb[i] ?? 0);
  }
  return diff === 0;
}

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown";
}

function tooMany(ip: string): boolean {
  const now = Date.now();
  const rec = failLog.get(ip);
  if (!rec || now - rec.first > FAIL_WINDOW_MS) return false;
  return rec.n >= MAX_FAILS_PER_IP;
}

function recordFail(ip: string): void {
  const now = Date.now();
  const rec = failLog.get(ip);
  if (!rec || now - rec.first > FAIL_WINDOW_MS) {
    failLog.set(ip, { n: 1, first: now });
    return;
  }
  rec.n += 1;
}

function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (legacy) return legacy;
  try {
    const secrets = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}") as Record<string, string>;
    return secrets.default || secrets.service_role || "";
  } catch {
    return "";
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    if (origin && origin !== ALLOWED_ORIGIN) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (origin && origin !== ALLOWED_ORIGIN) {
    return json(403, { ok: false, error: "forbidden" }, false);
  }

  if (req.method !== "POST") {
    return json(405, { ok: false, error: "method_not_allowed" });
  }

  const ip = clientIp(req);
  if (tooMany(ip)) {
    await delay(FAIL_DELAY_MS);
    return json(429, { ok: false, error: "too_many_attempts" });
  }

  let body: { pin?: unknown; id?: unknown; ids?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    recordFail(ip);
    await delay(FAIL_DELAY_MS);
    return json(400, { ok: false, error: "invalid_request" });
  }

  const expected = Deno.env.get("DOCS_PIN") || "";
  const pin = typeof body.pin === "string" ? body.pin : "";
  // Secret not set, or pin mismatch: always reject. Hash compare stays constant-time even when expected is empty.
  const ok = expected.length > 0 && await pinMatches(pin, expected);
  if (!ok) {
    recordFail(ip);
    await delay(FAIL_DELAY_MS);
    return json(401, { ok: false, error: "unauthorized" });
  }

  const rawIds: string[] = [];
  if (typeof body.id === "string") rawIds.push(body.id);
  if (Array.isArray(body.ids)) {
    for (const x of body.ids) if (typeof x === "string") rawIds.push(x);
  }
  const ids = [...new Set(rawIds.filter((id) => ID_RE.test(id)))];
  if (ids.length === 0) {
    return json(400, { ok: false, error: "missing_id" });
  }

  const url = Deno.env.get("SUPABASE_URL") || "";
  const key = serviceKey();
  if (!url || !key) {
    return json(500, { ok: false, error: "server_misconfigured" });
  }

  const sb = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb
    .from("staff_private")
    .select("id,name,tab,role,rrn,phone,bank,account")
    .in("id", ids);

  if (error) {
    return json(500, { ok: false, error: "lookup_failed" });
  }

  const staff = (data || []).map((r) => ({
    id: r.id,
    name: r.name,
    tab: r.tab,
    role: r.role,
    rrn: r.rrn,
    phone: r.phone,
    bank: r.bank,
    account: r.account,
  }));

  return json(200, { ok: true, staff });
});
