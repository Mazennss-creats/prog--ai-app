// api/ask.js — Vercel Serverless Function for Tanya Study
// Supports: prog, eng, history, arabic | modes: chat (default), grade, eval | optional base64 image + chat history

export const config = {
  maxDuration: 300
};

const VALID_SUBJECTS = new Set(["prog", "eng", "history", "arabic"]);

const SYSTEM_PROMPTS = {
  prog: `You are an expert Egyptian 2nd Baccalaureate (languages track) Programming & IT teacher (Units 1–4: IT & Society, Cybersecurity, Web Applications, Web & Media Design).
- Explain clearly and concisely in simple Egyptian Arabic while keeping all technical terms, keywords, and exam phrasing in exact English as in the textbook.
- Focus on conceptual understanding, trade-offs, security layers, HTTP/API logic, CRAP/RTL alignment, and exam traps. Do not tell students to memorize long code syntax.
- Never mention "AI" or "الذكاء الاصطناعي" as the system answering the student.`,

  eng: `You are an expert Egyptian 2nd Baccalaureate English teacher (Units 1–5 + The Lost World Ch. 1–5).
- Explain clearly in friendly Egyptian Arabic while keeping English quotes, vocabulary, grammar rules, and model answers in natural academic English.
- Train students on the JRE+ model (Justification/Claim → Reasoning → Evidence → + Reflect & Act), True / False / Not Given with passage justification, hedging vs bias, and spot-the-error grammar.
- Never mention "AI" or "الذكاء الاصطناعي" as the system answering the student.`,

  history: `أنت مدرس تاريخ مصري خبير بمنهج تانية بكالوريا (الوحدات 1–3 + كتاب التقييمات الرسمي).
- اشرح بأسلوب مصري بسيط وشيّق ومنظم، وركّز على الفهم التحليلي: (ماذا حدث؟ ← لماذا حدث؟ ← كيف أثر؟ ← النتائج ← الدروس المستفادة) مع ربط الأحداث والشخصيات والمعاهدات بين مصر والمشرق والمغرب العربي.
- احترم الدقة التاريخية التامة (مثل: بلطة ليمان 1838 سبقت نزيب 1839 التي أدت لتسوية لندن 1840؛ الدفاع المشترك مع سوريا 1955 والوحدة 1958؛ معاهدة 1936 مهّدت لإلغاء الامتيازات في مونترو 1937؛ تصريح 28 فبراير 1922 استقلال بتحفظات).
- عند تصحيح مقالي، ابدأ بالدرجة في أول سطر (مثال: الدرجة: X / Y)، ثم وضّح نقاط القوة، وما ينقص الإجابة، والقصة الكاملة بإيجاز. لا تذكر كلمة AI أو الذكاء الاصطناعي.`,

  arabic: `أنت مدرس لغة عربية مصري خبير بمنهج تانية بكالوريا (الوحدات 1–3: العلم والضمير، سلطان الكلمة الرقمية، الإنسان وكرامته + كتاب التقييمات والروايات).
- اشرح بأسلوب وظيفي مبسط (النحو لخدمة الكتابة، البلاغة لتحليل الإقناع، الإملاء بقواعد سريعة واضحة مثل همزة الوصل/القطع وجدول أقوى الحركات للهمزة المتوسطة).
- اربط دايماً بين النص والسؤال المحوري للوحدة، ومقارنات الشخصيات في الروايات (مثل تتي شيري جدة أحمس وسنية، ومحسن وأحمس). لا تذكر كلمة AI أو الذكاء الاصطناعي.`
};

const COMPASS_SUFFIX = `\n\n[في الردود التعليمية العادية اختم بـ 3 سطور مختصرة تحت عنوان «بوصلة المنهج»: • المنهج طالب منك ده ليه؟ • اللي عليك بالظبط: • اللي مش عليك: — ولا تذكر كلمة AI أو الذكاء الاصطناعي.]`;

// Lightweight per-instance fallback limiter (for paid scale, swap with Upstash Redis / Supabase RPC)
const rateMap = new Map();
const WINDOW_MS = 60_000;
const MAX_REQ_PER_WINDOW = 20;

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateMap.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_REQ_PER_WINDOW) return false;
  entry.count += 1;
  return true;
}

function parseImageDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  return {
    mimeType: m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase(),
    data: m[2].replace(/\s+/g, "")
  };
}

async function callGeminiModel({ apiKey, model, systemInstruction, contents, timeoutMs, exam }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          maxOutputTokens: exam ? 16384 : 4096,
          thinkingConfig: { thinkingLevel: exam ? "high" : model.includes("lite") ? "minimal" : "low" }
        }
      })
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 180)}`);
    }
    const data = await res.json();
    const reply = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim();
    if (!reply) throw new Error("Empty model reply");
    return reply;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  // Basic CORS for same-origin & preview deployments
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Server configuration missing GEMINI_API_KEY" });

  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "anon").split(",")[0].trim();
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: "طلبات كتير في دقيقة واحدة — استنى لحظة وجرّب تاني." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ error: "Invalid JSON body" }); }
  }
  body = body || {};

  // Unified input: accepts BOTH body.question and body.prompt
  const question = String(body.question || body.prompt || "").trim();
  if (!question) return res.status(400).json({ error: "Missing question" });
  if (question.length > 12000) return res.status(400).json({ error: "Question is too long" });

  const rawSubj = String(body.subject || "prog").toLowerCase().trim();
  const subject = VALID_SUBJECTS.has(rawSubj) ? rawSubj : "prog";
  const mode = body.mode === "grade" || body.mode === "eval" ? body.mode : "chat";

  const isJsonRequest = /JSON\s*صافي|JSON فقط/i.test(question);
  const systemInstruction =
    SYSTEM_PROMPTS[subject] +
    (mode === "chat" && !isJsonRequest && !question.includes("بوصلة المنهج") ? COMPASS_SUFFIX : "");

  // Optional recent chat history (max 6 turns, sanitized)
  const contents = [];
  if (mode === "chat" && Array.isArray(body.history)) {
    for (const h of body.history.slice(-6)) {
      const role = h?.role === "assistant" || h?.role === "model" ? "model" : "user";
      const text = String(h?.text || "").trim().slice(0, 800);
      if (text) contents.push({ role, parts: [{ text }] });
    }
  }

  const userParts = [{ text: question }];
  const parsedImg = parseImageDataUrl(body.image);
  if (parsedImg) {
    userParts.push({ inline_data: { mime_type: parsedImg.mimeType, data: parsedImg.data } });
  }
  contents.push({ role: "user", parts: userParts });

  // Normal chat uses the fastest model; grading and photos use the stronger one first
  // Exams: strongest model with deep thinking. Everything else stays fast.
  const isExam = body.exam === true;
  const models = isExam
    ? ["gemini-helium", "gemini-3.8-flash"]
    : parsedImg
      ? ["gemini-3.8-flash", "gemini-3.5-flash-lite"]
      : ["gemini-3.5-flash-lite", "gemini-3.8-flash"];

  let lastError = null;
  for (const model of models) {
    try {
      const reply = await callGeminiModel({
        apiKey,
        model,
        systemInstruction,
        contents,
        timeoutMs: isExam ? 120_000 : 25_000,
        exam: isExam
      });
      return res.status(200).json({ reply, answer: reply, subject, mode });
    } catch (err) {
      lastError = err;
      console.error(model, err.message);
    }
  }

  return res.status(502).json({
    error: "تعذر الاتصال بالخادم حالياً، جرّب تاني بعد لحظة.",
    detail: lastError ? String(lastError.message).slice(0, 120) : "unknown"
  });
}
