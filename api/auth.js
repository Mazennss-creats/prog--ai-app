// Vercel Serverless Function: api/auth.js
import crypto from "node:crypto";

const SUPABASE_URL = (process.env.SUPABASE_URL || "")
  .trim()
  .replace(/\/+$/, "")
  .replace(/\/rest\/v1$/i, "");
const SUPABASE_KEY = (
  process.env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  ""
).trim();

const LOGIN_ATTEMPTS = new Map();
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 10 * 60 * 1000;

function checkRateLimit(key) {
  const now = Date.now();
  const entry = LOGIN_ATTEMPTS.get(key);
  if (!entry || now > entry.resetAt) {
    LOGIN_ATTEMPTS.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

function clearRateLimit(key) {
  LOGIN_ATTEMPTS.delete(key);
}

const exact = (s) => String(s || "").replace(/[\\%_]/g, "\\$&");

function sbHeaders(extra = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    "Content-Type": "application/json",
    "User-Agent": "tanya-thanawy-api/1.0",
    ...extra,
  };
  if (SUPABASE_KEY && !SUPABASE_KEY.startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${SUPABASE_KEY}`;
  }
  return headers;
}

async function sbFetch(path, options = {}) {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error("Supabase environment variables are missing.");
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: sbHeaders(options.headers || {}),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = (data && (data.message || data.error_description || data.error)) || `Supabase HTTP ${r.status}`;
    const err = new Error(msg);
    err.status = r.status;
    throw err;
  }
  return data;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, key] = stored.split(":");
  const hash = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  if (hash.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(hash, keyBuf);
}

function validatePassword(pw) {
  if (typeof pw !== "string" || pw.length < 5) return "كلمة السر لازم تكون 5 حروف أو أكتر.";
  if (!/^[\x21-\x7E]+$/.test(pw)) return "كلمة السر لا يجب أن تحتوي على إيموجي أو مسافات أو رموز غير مدعومة (استخدم حروف إنجليزية وأرقام فقط).";
  if (!/[A-Za-z]/.test(pw)) return "كلمة السر يجب أن تحتوي على حرف إنجليزي واحد على الأقل.";
  return null;
}

function extractStats(progress) {
  const p = progress && typeof progress === "object" ? progress : {};
  const prog = p.prog && typeof p.prog === "object" ? p.prog : {};
  const eng = p.eng && typeof p.eng === "object" ? p.eng : {};
  const progPts = Number(prog.points ?? (prog.stats && prog.stats.points) ?? 0) || 0;
  const engPts = Number(eng.points ?? eng.pts ?? 0) || 0;
  const progStreak = Number(prog.streak ?? (prog.stats && prog.stats.streak) ?? 0) || 0;
  const engStreak = Number(eng.streak ?? 0) || 0;
  return { score: progPts + engPts, streak: Math.max(progStreak, engStreak) };
}

function newToken() {
  return crypto.randomBytes(32).toString("hex");
}

async function getSessionUser(token) {
  if (!token) return null;
  const sessions = await sbFetch(
    `study_sessions?token=eq.${encodeURIComponent(token)}&select=token,user_id,expires_at&limit=1`
  );
  const sess = Array.isArray(sessions) ? sessions[0] : null;
  if (!sess) return null;
  if (sess.expires_at && Date.parse(sess.expires_at) < Date.now()) {
    await sbFetch(`study_sessions?token=eq.${encodeURIComponent(token)}`, { method: "DELETE" }).catch(() => {});
    return null;
  }
  const users = await sbFetch(
    `study_users?id=eq.${encodeURIComponent(sess.user_id)}&select=id,username,password_hash,progress,updated_at&limit=1`
  );
  return Array.isArray(users) ? users[0] || null : null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const action = String(body.action || "").trim();
    const clientIp = String(req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();

    if (action === "register") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (username.length < 3 || username.length > 30) {
        return res.status(400).json({ error: "اسم المستخدم لازم يكون بين 3 و 30 حرف." });
      }
      if (username.includes("*")) {
        return res.status(400).json({ error: "اسم المستخدم لا يجب أن يحتوي على الرمز *." });
      }
      const pwErr = validatePassword(password);
      if (pwErr) return res.status(400).json({ error: pwErr });

      const existing = await sbFetch(`study_users?username=ilike.${encodeURIComponent(exact(username))}&select=id&limit=1`);
      if (Array.isArray(existing) && existing.length > 0) {
        return res.status(409).json({ error: "اسم المستخدم ده موجود قبل كده، جرّب اسم تاني." });
      }

      const progress = body.progress && typeof body.progress === "object" ? body.progress : {};
      const now = new Date().toISOString();
      const created = await sbFetch("study_users", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ username, password_hash: hashPassword(password), progress, updated_at: now }),
      });
      const user = Array.isArray(created) ? created[0] : created;
      const token = newToken();
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 60).toISOString();
      await sbFetch("study_sessions", {
        method: "POST",
        body: JSON.stringify({ token, user_id: user.id, expires_at: expiresAt }),
      });

      return res.status(200).json({
        token,
        user: { id: user.id, username: user.username },
        progress: user.progress || {},
        updated_at: user.updated_at || now,
      });
    }

    if (action === "login") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (!username || !password) return res.status(400).json({ error: "اكتب اسم المستخدم وكلمة السر." });
      if (username.includes("*")) {
        return res.status(400).json({ error: "اسم المستخدم غير صالح." });
      }

      const rlKey = `${clientIp}:${username.toLowerCase()}`;
      if (!checkRateLimit(rlKey)) {
        return res.status(429).json({ error: "محاولات كتير غلط — استنى 10 دقايق وجرّب تاني." });
      }

      const users = await sbFetch(
        `study_users?username=ilike.${encodeURIComponent(exact(username))}&select=id,username,password_hash,progress,updated_at&limit=1`
      );
      const user = Array.isArray(users) ? users[0] : null;
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: "اسم المستخدم أو كلمة السر غلط، تأكد وجرّب تاني." });
      }

      clearRateLimit(rlKey);
      const token = newToken();
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 60).toISOString();
      await sbFetch("study_sessions", {
        method: "POST",
        body: JSON.stringify({ token, user_id: user.id, expires_at: expiresAt }),
      });

      return res.status(200).json({
        token,
        user: { id: user.id, username: user.username },
        progress: user.progress || {},
        updated_at: user.updated_at,
      });
    }

    if (action === "me") {
      const user = await getSessionUser(String(body.token || ""));
      if (!user) return res.status(401).json({ error: "الجلسة غير صالحة أو منتهية." });
      return res.status(200).json({
        user: { id: user.id, username: user.username },
        progress: user.progress || {},
        updated_at: user.updated_at,
      });
    }

    if (action === "sync") {
      const user = await getSessionUser(String(body.token || ""));
      if (!user) return res.status(401).json({ error: "الجلسة غير صالحة أو منتهية." });
      const progress = body.progress && typeof body.progress === "object" ? body.progress : {};
      const now = new Date().toISOString();
      await sbFetch(`study_users?id=eq.${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ progress, updated_at: now }),
      });
      return res.status(200).json({ ok: true, updated_at: now });
    }

    if (action === "change_password") {
      const currentToken = String(body.token || "");
      const user = await getSessionUser(currentToken);
      if (!user) return res.status(401).json({ error: "الجلسة غير صالحة أو منتهية." });
      const oldPassword = String(body.oldPassword || "");
      const newPassword = String(body.newPassword || "");
      if (!verifyPassword(oldPassword, user.password_hash)) {
        return res.status(400).json({ error: "كلمة السر الحالية غير صحيحة." });
      }
      const pwErr = validatePassword(newPassword);
      if (pwErr) return res.status(400).json({ error: pwErr });

      await sbFetch(`study_users?id=eq.${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ password_hash: hashPassword(newPassword) }),
      });
      await sbFetch(
        `study_sessions?user_id=eq.${encodeURIComponent(user.id)}&token=neq.${encodeURIComponent(currentToken)}`,
        { method: "DELETE" }
      ).catch(() => {});

      return res.status(200).json({ ok: true });
    }

    if (action === "logout") {
      const token = String(body.token || "");
      if (token) await sbFetch(`study_sessions?token=eq.${encodeURIComponent(token)}`, { method: "DELETE" }).catch(() => {});
      return res.status(200).json({ ok: true });
    }

    if (action === "leaderboard") {
      const users = await sbFetch("study_users?select=username,progress&limit=1000");
      const leaders = (Array.isArray(users) ? users : [])
        .map((u) => {
          const st = extractStats(u.progress);
          return { username: u.username, streak: st.streak, score: st.score };
        })
        .sort((a, b) => (b.streak - a.streak) || (b.score - a.score))
        .slice(0, 20);
      return res.status(200).json({ leaders });
    }

    if (action === "report_bug") {
      const reporter = String(body.reporter || "Guest").slice(0, 60);
      const page = String(body.page || "").slice(0, 120);
      const details = String(body.details || "").trim().slice(0, 1000);
      if (!details) return res.status(400).json({ error: "اكتب وصف المشكلة." });
      await sbFetch("bug_reports", {
        method: "POST",
        body: JSON.stringify({ reporter, page, details, created_at: new Date().toISOString() }),
      });
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "Unknown action" });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || "Server error" });
  }
}
