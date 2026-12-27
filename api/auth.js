import crypto from "node:crypto";

const SUPA_URL = () => (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/i, "");
const SUPA_KEY = () => (process.env.SUPABASE_SERVICE_KEY || "").trim();

function supaHeaders(extra = {}) {
  const key = SUPA_KEY();
  const h = {
    apikey: key,
    "Content-Type": "application/json",
    "User-Agent": "tanya-thanawy-api/1.0",
    ...extra
  };
  if (!key.startsWith("sb_secret_")) {
    h.Authorization = `Bearer ${key}`;
  }
  return h;
}

function errDetail(resp) {
  const d = resp?.data?.message || resp?.data?.hint || (typeof resp?.data === "string" ? resp.data.slice(0, 120) : "");
  return `HTTP ${resp?.status}${d ? ": " + d : ""}`;
}

function validatePassword(pw) {
  const s = String(pw || "");
  if (s.length < 5) return "كلمة السر لازم تكون 5 حروف أو أكتر.";
  if (!/^[\x21-\x7E]+$/.test(s)) return "كلمة السر لا يجب أن تحتوي على إيموجي أو مسافات أو رموز غير مدعومة.";
  if (!/[A-Za-z]/.test(s)) return "كلمة السر يجب أن تحتوي على حرف إنجليزي واحد على الأقل.";
  return null;
}

async function sb(path, options = {}) {
  const base = SUPA_URL();
  const key = SUPA_KEY();
  if (!base || !key) {
    return { ok: false, status: 500, data: { message: "Missing SUPABASE_URL or SUPABASE_SERVICE_KEY" } };
  }
  const resp = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: supaHeaders(options.headers || {})
  });
  const text = await resp.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: resp.ok, status: resp.status, data };
}

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, keyHex] = stored.split(":");
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function calcScore(progress) {
  if (!progress || typeof progress !== "object") return 0;
  let score = 0;
  try {
    const p = progress.prog && typeof progress.prog === "object" ? progress.prog : {};
    const e = progress.eng && typeof progress.eng === "object" ? progress.eng : {};
    score += Object.keys(p.completedLessons || p.doneLessons || {}).length * 10;
    score += Object.keys(p.mcqCorrect || p.solved || {}).length * 2;
    if (Array.isArray(p.completed)) score += p.completed.length * 10;
    if (Array.isArray(e.vocabDone)) score += e.vocabDone.length;
    if (e.derivSolved && typeof e.derivSolved === "object") score += Object.keys(e.derivSolved).length * 2;
    if (e.quizStats && typeof e.quizStats.correct === "number") score += e.quizStats.correct * 2;
    score += Number(p.xp || 0) + Number(e.xp || 0);
  } catch {}
  return Math.max(0, Math.round(score));
}

async function getSessionUser(token) {
  if (!token) return null;
  const s = await sb(`study_sessions?token=eq.${encodeURIComponent(token)}&select=user_id`);
  if (!s.ok || !Array.isArray(s.data) || !s.data[0]) return null;
  const uid = s.data[0].user_id;
  const u = await sb(`study_users?id=eq.${encodeURIComponent(uid)}&select=id,username,password_hash,progress,updated_at`);
  if (!u.ok || !Array.isArray(u.data) || !u.data[0]) return null;
  return u.data[0];
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};
  const action = String(body.action || "").trim();

  try {
    if (action === "register") {
      const username = String(body.username || "").trim().slice(0, 32);
      const password = String(body.password || "");
      if (username.length < 2) return res.status(400).json({ error: "اكتب اسم مستخدم (حرفين أو أكتر)." });
      const pwErr = validatePassword(password);
      if (pwErr) return res.status(400).json({ error: pwErr });

      const existing = await sb(`study_users?username=eq.${encodeURIComponent(username)}&select=id`);
      if (existing.ok && Array.isArray(existing.data) && existing.data.length > 0) {
        return res.status(409).json({ error: "اسم المستخدم ده موجود قبل كده، جرّب اسم تاني." });
      }
      if (!existing.ok) {
        return res.status(502).json({ error: `تعذر الاتصال بقاعدة البيانات (${errDetail(existing)}).` });
      }

      const now = new Date().toISOString();
      const progress = body.progress && typeof body.progress === "object" ? body.progress : {};
      const ins = await sb("study_users", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          username,
          password_hash: hashPassword(password),
          progress,
          updated_at: now
        })
      });
      if (!ins.ok || !Array.isArray(ins.data) || !ins.data[0]) {
        return res.status(502).json({ error: `تعذر إنشاء الحساب (${errDetail(ins)}).` });
      }

      const user = ins.data[0];
      const token = crypto.randomBytes(32).toString("hex");
      const ses = await sb("study_sessions", {
        method: "POST",
        body: JSON.stringify({ token, user_id: user.id })
      });
      if (!ses.ok) {
        return res.status(502).json({ error: `تم إنشاء الحساب لكن فشل فتح الجلسة (${errDetail(ses)}).` });
      }

      return res.status(200).json({
        token,
        user: { username: user.username },
        progress: user.progress || {},
        updated_at: user.updated_at || now
      });
    }

    if (action === "login") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const u = await sb(`study_users?username=eq.${encodeURIComponent(username)}&select=id,username,password_hash,progress,updated_at`);
      if (!u.ok) return res.status(502).json({ error: `تعذر الاتصال بقاعدة البيانات (${errDetail(u)}).` });
      const user = Array.isArray(u.data) ? u.data[0] : null;
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: "اسم المستخدم أو كلمة السر غلط." });
      }
      const token = crypto.randomBytes(32).toString("hex");
      await sb("study_sessions", {
        method: "POST",
        body: JSON.stringify({ token, user_id: user.id })
      });
      return res.status(200).json({
        token,
        user: { username: user.username },
        progress: user.progress || {},
        updated_at: user.updated_at || null
      });
    }

    if (action === "me") {
      const user = await getSessionUser(body.token);
      if (!user) return res.status(401).json({ error: "الجلسة انتهت، سجّل دخول تاني." });
      return res.status(200).json({
        user: { username: user.username },
        progress: user.progress || {},
        updated_at: user.updated_at || null
      });
    }

    if (action === "sync") {
      const user = await getSessionUser(body.token);
      if (!user) return res.status(401).json({ error: "الجلسة انتهت." });
      const progress = body.progress && typeof body.progress === "object" ? body.progress : {};
      const now = new Date().toISOString();
      const upd = await sb(`study_users?id=eq.${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ progress, updated_at: now })
      });
      if (!upd.ok) return res.status(502).json({ error: `فشل حفظ التقدم (${errDetail(upd)}).` });
      return res.status(200).json({ ok: true, updated_at: now });
    }

    if (action === "change_password") {
      const user = await getSessionUser(body.token);
      if (!user) return res.status(401).json({ error: "الجلسة انتهت، سجّل دخول تاني." });
      const oldPassword = String(body.oldPassword || "");
      const newPassword = String(body.newPassword || "");
      if (!verifyPassword(oldPassword, user.password_hash)) {
        return res.status(400).json({ error: "كلمة السر الحالية غلط." });
      }
      const pwErr = validatePassword(newPassword);
      if (pwErr) return res.status(400).json({ error: pwErr });
      const upd = await sb(`study_users?id=eq.${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ password_hash: hashPassword(newPassword), updated_at: new Date().toISOString() })
      });
      if (!upd.ok) return res.status(502).json({ error: `فشل التحديث (${errDetail(upd)}).` });
      return res.status(200).json({ ok: true });
    }

    if (action === "leaderboard") {
      const rows = await sb("study_users?select=username,progress&limit=100");
      if (!rows.ok || !Array.isArray(rows.data)) {
        return res.status(502).json({ error: `تعذر تحميل المتصدرين (${errDetail(rows)}).` });
      }
      const leaders = rows.data
        .map((r) => {
          const p = r.progress && r.progress.prog ? r.progress.prog : {};
          const e = r.progress && r.progress.eng ? r.progress.eng : {};
          const streak = Math.max(Number(p.streak || 0), Number(e.streak || 0));
          return { username: r.username, streak, score: calcScore(r.progress) };
        })
        .sort((a, b) => (b.streak - a.streak) || (b.score - a.score))
        .slice(0, 10);
      return res.status(200).json({ leaders });
    }

    if (action === "report_bug") {
      const reporter = String(body.reporter || "Guest").trim().slice(0, 60);
      const page = String(body.page || "").trim().slice(0, 120);
      const details = String(body.details || "").trim().slice(0, 1500);
      if (details.length < 3) return res.status(400).json({ error: "اكتب تفاصيل المشكلة." });
      const ins = await sb("bug_reports", {
        method: "POST",
        body: JSON.stringify({ reporter, page, details })
      });
      if (!ins.ok) return res.status(502).json({ error: `تعذر إرسال البلاغ (${errDetail(ins)}).` });
      return res.status(200).json({ ok: true });
    }

    if (action === "logout") {
      if (body.token) {
        await sb(`study_sessions?token=eq.${encodeURIComponent(body.token)}`, { method: "DELETE" });
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "Unknown action." });
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Server error" });
  }
}
