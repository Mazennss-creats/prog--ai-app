// api/reset.js — recovery email + forgot password (Gmail)
import crypto from "node:crypto";
import nodemailer from "nodemailer";

const URL_ = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/i, "");
const KEY = (process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const GMAIL_USER = (process.env.GMAIL_USER || "").trim();
const GMAIL_PASS = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g, "");

async function db(path, options = {}) {
  const headers = { apikey: KEY, "Content-Type": "application/json", "User-Agent": "tanya-thanawy-api/1.0", ...(options.headers || {}) };
  if (!KEY.startsWith("sb_secret_")) headers.Authorization = `Bearer ${KEY}`;
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...options, headers });
  const text = await r.text();
  if (!r.ok) { const e = new Error(text); e.status = r.status; throw e; }
  return text ? JSON.parse(text) : null;
}
const patch = (filter, body) =>
  db(`study_users?${filter}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(body) });

const hashCode = (userId, code) => crypto.createHmac("sha256", KEY).update(`${userId}:${code}`).digest("hex");

function verifyPassword(pw, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, key] = stored.split(":");
  const a = crypto.scryptSync(pw, salt, 64), b = Buffer.from(key, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
}
const validPassword = (pw) => pw.length >= 5 && pw.length <= 100 && /^[\x21-\x7E]+$/.test(pw) && /[A-Za-z]/.test(pw);
const cleanEmail = (v) => String(v || "").trim().toLowerCase();
const validEmail = (v) => v.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const exact = (v) => encodeURIComponent(String(v).replace(/[\\%_]/g, "\\$&"));
const escHtml = (v) =>
  String(v || "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

const HITS = new Map();
function allow(key, max, ms) {
  const now = Date.now(), e = HITS.get(key);
  if (!e || now > e.reset) { HITS.set(key, { n: 1, reset: now + ms }); return true; }
  return ++e.n <= max;
}

function buildResetEmailHtml(username, code) {
  const safeUser = escHtml(username);
  const safeCode = escHtml(code);
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>رمز استعادة كلمة المرور | Tanya Study</title>
</head>
<body style="margin:0;padding:0;background-color:#0b1120;font-family:system-ui,-apple-system,'Segoe UI',Tahoma,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0b1120;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#131c31;border:1px solid #26324d;border-radius:16px;overflow:hidden;">
          <tr>
            <td align="center" style="background-color:#1b253d;padding:26px 24px;border-bottom:1px solid #26324d;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle" style="padding-left:12px;">
                    <img src="https://tanya-thanawy-study.vercel.app/logo.png" width="42" height="42" alt="Tanya Study" style="display:block;border-radius:10px;border:0;" />
                  </td>
                  <td valign="middle">
                    <span style="font-size:24px;font-weight:800;color:#60a5fa;letter-spacing:0.3px;">Tanya Study</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:34px 28px 30px;direction:rtl;text-align:center;">
              <p style="margin:0 0 10px;font-size:16px;line-height:1.7;color:#cbd5e1;">
                أهلاً <strong style="color:#f8fafc;">${safeUser}</strong>،
              </p>
              <p style="margin:0 0 22px;font-size:18px;line-height:1.7;color:#f1f5f9;font-weight:700;">
                استخدم الكود التالي لإعادة تعيين كلمة المرور لحسابك
              </p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto 14px;">
                <tr>
                  <td align="center" style="background-color:#0b1120;border:1.5px solid #3b82f6;border-radius:12px;padding:14px 26px;">
                    <span style="font-family:'SFMono-Regular',Consolas,'Courier New',monospace;font-size:32px;font-weight:900;letter-spacing:8px;color:#ffffff;direction:ltr;display:inline-block;user-select:all;-webkit-user-select:all;">${safeCode}</span>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 22px;font-size:13px;color:#93c5fd;">
                اضغط مرة واحدة على الكود لتحديده ونسخه &bull; صالح لمدة 15 دقيقة
              </p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.75;color:#cbd5e1;">
                إذا تلقيت هذه الرسالة عن طريق الخطأ أو لم تطلب إعادة التعيين، فيرجى تجاهلها بأمان.
              </p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;">
                <tr>
                  <td align="center" bgcolor="#2563eb" style="border-radius:10px;">
                    <a href="https://tanya-thanawy-study.vercel.app/" target="_blank" style="display:inline-block;padding:13px 34px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;">
                      افتح منصة Tanya Study
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="background-color:#1b253d;padding:18px 24px;border-top:1px solid #26324d;">
              <p style="margin:0;font-size:12px;color:#94a3b8;direction:ltr;">
                <span style="color:#60a5fa;font-weight:700;">Tanya Study</span> &bull; 2nd Baccalaureate Study Platform
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendCode(to, username, code) {
  const mailer = nodemailer.createTransport({ service: "gmail", auth: { user: GMAIL_USER, pass: GMAIL_PASS } });
  try {
    await mailer.sendMail({
      from: { name: "Tanya Study", address: GMAIL_USER },
      to,
      subject: "كود استعادة كلمة المرور | Tanya Study",
      text: `Username: ${username}\nCode: ${code}\nThis code is valid for 15 minutes. If you did not request it, ignore this email.`,
      html: buildResetEmailHtml(username, code),
    });
  } catch (e) {
    console.error("Gmail error", e.message);
  }
}

async function sessionUser(token) {
  if (!token) return null;
  const s = (await db(`study_sessions?token=eq.${encodeURIComponent(token)}&select=user_id,expires_at&limit=1`))?.[0];
  if (!s || (s.expires_at && Date.parse(s.expires_at) < Date.now())) return null;
  return (await db(`study_users?id=eq.${encodeURIComponent(s.user_id)}&select=id,password_hash,email&limit=1`))?.[0] || null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });
  const fail = (status, error) => res.status(status).json({ error });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const ip = String(req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
    if (!allow(ip, 30, 10 * 60 * 1000)) return fail(429, "طلبات كتير، استنى شوية وجرّب تاني.");
    const email = cleanEmail(body.email);

    if (body.action === "set_email") {
      const user = await sessionUser(String(body.token || ""));
      if (!user) return fail(401, "سجّل دخول تاني.");
      if (!allow(`pw:${user.id}`, 8, 10 * 60 * 1000)) return fail(429, "محاولات كتير، استنى 10 دقايق.");
      if (!verifyPassword(String(body.password || ""), user.password_hash)) return fail(400, "كلمة السر الحالية غلط.");
      if (!validEmail(email)) return fail(400, "الإيميل مش مكتوب صح.");
      try {
        await patch(`id=eq.${encodeURIComponent(user.id)}`, { email, reset_hash: null, reset_expires: null });
      } catch (e) {
        if (e.status === 409) return fail(409, "الإيميل ده متسجل على حساب تاني.");
        throw e;
      }
      return res.status(200).json({ ok: true });
    }

    if (body.action === "request" || body.action === "confirm") {
      const username = String(body.username || "").trim();
      let filter;
      if (username) {
        if (username.length > 30 || username.includes("*")) return fail(400, "اسم المستخدم مش مكتوب صح.");
        filter = `username=ilike.${exact(username)}`;
      } else if (email) {
        if (!validEmail(email)) return fail(400, "الإيميل مش مكتوب صح.");
        filter = `email=eq.${encodeURIComponent(email)}`;
      } else {
        return fail(400, "اكتب اسم المستخدم أو الإيميل.");
      }
      const user = (await db(`study_users?${filter}&select=id,username,email,reset_hash,reset_expires,reset_attempts,reset_sent_at,reset_day,reset_day_count&limit=1`))?.[0];

      if (body.action === "request") {
        if (!GMAIL_USER || !GMAIL_PASS) return fail(500, "خدمة الإيميل لسه مش متظبطة.");
        const today = new Date().toISOString().slice(0, 10);
        const count = user?.reset_day === today ? user.reset_day_count : 0;
        const cooled = !user?.reset_sent_at || Date.now() - Date.parse(user.reset_sent_at) > 60 * 1000;
        if (user && user.email && cooled && count < 5) {
          const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
          await patch(`id=eq.${encodeURIComponent(user.id)}`, {
            reset_hash: hashCode(user.id, code),
            reset_expires: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
            reset_attempts: 0,
            reset_sent_at: new Date().toISOString(),
            reset_day: today,
            reset_day_count: count + 1,
          });
          await sendCode(user.email, user.username, code);
        }
        // Same answer whether or not the account/email exists
        return res.status(200).json({ ok: true });
      }

      const bad = () => fail(400, "الكود غلط أو انتهى. اطلب كود جديد.");
      const newPassword = String(body.newPassword || "");
      if (!validPassword(newPassword)) return fail(400, "كلمة السر: 5 حروف أو أكتر، إنجليزي وأرقام، وفيها حرف واحد على الأقل.");
      if (!user?.reset_hash || Date.parse(user.reset_expires) < Date.now() || user.reset_attempts >= 5) return bad();
      const id = encodeURIComponent(user.id);
      // Count the attempt first; the filter stops parallel guesses
      const counted = await patch(`id=eq.${id}&reset_attempts=eq.${user.reset_attempts}`, { reset_attempts: user.reset_attempts + 1 });
      if (!counted?.length) return bad();
      const given = Buffer.from(hashCode(user.id, String(body.code || "").trim()), "hex");
      if (!crypto.timingSafeEqual(given, Buffer.from(user.reset_hash, "hex"))) return bad();
      await patch(`id=eq.${id}`, { password_hash: hashPassword(newPassword), reset_hash: null, reset_expires: null });
      await db(`study_sessions?user_id=eq.${id}`, { method: "DELETE" });
      return res.status(200).json({ ok: true, username: user.username });
    }

    return fail(400, "Unknown action");
  } catch (err) {
    console.error(err);
    return fail(500, "حصلت مشكلة، جرّب تاني.");
  }
}
