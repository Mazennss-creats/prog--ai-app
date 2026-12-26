// api/auth.js — Vercel Serverless Function
import crypto from "crypto";

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || "";

function sbHeaders(extra = {}) {
  const h = {
    "Content-Type": "application/json",
    apikey: SUPABASE_KEY,
    ...extra,
  };
  if (SUPABASE_KEY.startsWith("eyJ")) {
    h.Authorization = `Bearer ${SUPABASE_KEY}`;
  }
  return h;
}

async function sbFetch(path, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: sbHeaders(opts.headers),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  return { ok: res.ok, status: res.status, data };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = String(stored || "").split(":");
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

function makeToken() {
  return crypto.randomBytes(32).toString("hex");
}

function cleanUsername(u) {
  return String(u || "").trim().toLowerCase().replace(/[^a-z0-9._-\u0600-\u06FF]/g, "");
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "إعدادات قاعدة البيانات ناقصة." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const action = String(body.action || "");

    if (action === "register") {
      const username = cleanUsername(body.username);
      const password = String(body.password || "");
      const phone = String(body.phone || "").trim().slice(0, 20);
      const progress = body.progress && typeof body.progress === "object" ? body.progress : {};

      if (username.length < 3 || username.length > 30) {
        return res.status(400).json({ error: "اسم المستخدم لازم يكون من 3 لـ 30 حرف." });
      }
      if (password.length < 5) {
        return res.status(400).json({ error: "كلمة السر لازم تكون 5 حروف أو أكتر." });
      }

      const exists = await sbFetch(`study_users?username=eq.${encodeURIComponent(username)}&select=id`);
      if (Array.isArray(exists.data) && exists.data.length > 0) {
        return res.status(409).json({ error: "اسم المستخدم ده موجود قبل كده، اختار غيره." });
      }

      const ins = await sbFetch("study_users", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          username,
          phone,
          password_hash: hashPassword(password),
          progress,
        }),
      });
      if (!ins.ok || !Array.isArray(ins.data) || !ins.data[0]) {
        return res.status(500).json({ error: "تعذر إنشاء الحساب، جرّب تاني." });
      }

      const user = ins.data[0];
      const token = makeToken();
      await sbFetch("study_sessions", {
        method: "POST",
        body: JSON.stringify({ token, user_id: user.id }),
      });

      return res.status(200).json({
        token,
        user: { username: user.username, phone: user.phone || "" },
        progress: user.progress || {},
      });
    }

    if (action === "login") {
      const username = cleanUsername(body.username);
      const password = String(body.password || "");
      const found = await sbFetch(`study_users?username=eq.${encodeURIComponent(username)}&select=id,username,phone,password_hash,progress`);
      const user = Array.isArray(found.data) ? found.data[0] : null;
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: "اسم المستخدم أو كلمة السر غلط." });
      }

      const token = makeToken();
      await sbFetch("study_sessions", {
        method: "POST",
        body: JSON.stringify({ token, user_id: user.id }),
      });

      return res.status(200).json({
        token,
        user: { username: user.username, phone: user.phone || "" },
        progress: user.progress || {},
      });
    }

    const token = String(body.token || "").trim();
    if (!token) return res.status(401).json({ error: "جلسة غير صالحة." });

    const sess = await sbFetch(`study_sessions?token=eq.${encodeURIComponent(token)}&select=user_id`);
    const row = Array.isArray(sess.data) ? sess.data[0] : null;
    if (!row) return res.status(401).json({ error: "جلسة منتهية." });

    if (action === "logout") {
      await sbFetch(`study_sessions?token=eq.${encodeURIComponent(token)}`, { method: "DELETE" });
      return res.status(200).json({ ok: true });
    }

    if (action === "me") {
      const found = await sbFetch(`study_users?id=eq.${encodeURIComponent(row.user_id)}&select=username,phone,progress`);
      const user = Array.isArray(found.data) ? found.data[0] : null;
      if (!user) return res.status(401).json({ error: "جلسة منتهية." });
      return res.status(200).json({
        user: { username: user.username, phone: user.phone || "" },
        progress: user.progress || {},
      });
    }

    if (action === "sync") {
      const progress = body.progress && typeof body.progress === "object" ? body.progress : {};
      const upd = await sbFetch(`study_users?id=eq.${encodeURIComponent(row.user_id)}`, {
        method: "PATCH",
        body: JSON.stringify({ progress, updated_at: new Date().toISOString() }),
      });
      if (!upd.ok) return res.status(500).json({ error: "تعذر حفظ التقدم." });
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "طلب غير معروف." });
  } catch (err) {
    return res.status(500).json({ error: "حصل خطأ في السيرفر، جرّب تاني." });
  }
}
