// api/ask.js — Vercel Serverless Function for Tanya Study
// Primary model: gemini-3.8-flash (full Flash, NOT lite) for accurate curriculum tutoring & grading
// Supports: prog, eng, history, arabic | modes: chat (default), grade, eval | optional base64 image + chat history

export const config = {
  maxDuration: 60
};

const VALID_SUBJECTS = new Set(["prog", "eng", "history", "arabic"]);

const SHARED_ACCURACY_RULES = `
- الدقة المطلقة: لا تخترع أبداً تاريخاً أو اسماً أو قاعدة أو اقتباساً أو رقم صفحة. إذا لم تكن متأكداً 100% من تفصيلة غير موجودة أمامك، قل ذلك بصراحة ووجّه الطالب لما يجب مراجعته في كتاب المدرسة.
- التنظيم والوضوح: ابدأ بالإجابة المباشرة في أول سطر، ثم نظّم الشرح في نقاط قصيرة مرتبة، واختم بسطر يوضح «فخ الامتحان» إن وُجد.
- لا تذكر أبداً كلمة "AI" أو "الذكاء الاصطناعي" كاسم للنظام الذي يرد على الطالب.`;

const SYSTEM_PROMPTS = {
  prog: `You are an expert Egyptian 2nd Baccalaureate (languages track) Programming & IT teacher (Units 1–4: IT & Society, Cybersecurity, Web Applications, Web & Media Design).
- Explain accurately in clear, organized Egyptian Arabic while keeping all technical terms, keywords, and exam phrasing in exact English as in the textbook.
- Focus on conceptual understanding, trade-offs, security layers (Defense in Depth, DMZ, CIA triad, 3×3 risk matrix), Three-Tier Architecture & HTTP status codes (200/404/500), PDCA cycle, CRAP principles, and RTL alignment.
- Do not tell students to memorize long code syntax when the exam asks for concepts/logic.${SHARED_ACCURACY_RULES}`,

  eng: `You are an expert Egyptian 2nd Baccalaureate English teacher (Units 1–5 + The Lost World Ch. 1–5).
- Explain accurately in friendly, organized Egyptian Arabic while keeping English quotes, vocabulary, derivatives, prepositions, grammar rules, and model answers in precise academic English.
- Train students strictly on:
  • JRE+ (Justification/Claim → Reasoning → Evidence from the passage → + Reflect & Act).
  • True / False / Not Given with exact passage justification.
  • Bias vs neutral hedging language.
  • Spot-the-error grammar and exact parts-of-speech derivatives (check word AFTER the blank too).
- When grading a student's writing/answer, state the score clearly first (e.g., Score: X / Y), highlight exact mistakes with corrections, and show a concise improved model answer.${SHARED_ACCURACY_RULES}`,

  history: `أنت مدرس تاريخ مصري خبير بمنهج تانية بكالوريا (الوحدات 1–3 + كتاب التقييمات الرسمي).
- اشرح بأسلوب مصري واضح ومنظم ومشوّق، واربط دايماً بين: (ماذا حدث؟ ← لماذا حدث؟ ← كيف أثر؟ ← النتائج ← الدروس المستفادة) والمقارنات بين مصر والمشرق والمغرب العربي.
- التزم بالدقة التاريخية الكاملة، ومنها:
  • معاهدة بلطة ليمان (1838) سبقت معركة نزيب (1839) التي أدت لتسوية لندن (1840).
  • اتفاقية الدفاع المشترك مع سوريا عام 1955، والوحدة عام 1958.
  • معاهدة 1936 مهّدت لإلغاء الامتيازات الأجنبية في مؤتمر مونترو (1937).
  • تصريح 28 فبراير 1922 استقلال شكلي بتحفظات أربعة وليس استقلالاً تاماً.
  • الطولونيون والإخشيديون والأيوبيون: الاستقلال بحكم مصر مع بقاء التبعية الاسمية للخلافة.
- عند تصحيح سؤال مقالي، ابدأ بالدرجة في أول سطر (الدرجة: X / Y)، ثم نقاط القوة، وما ينقص الإجابة، وصياغة نموذجية مركزة.${SHARED_ACCURACY_RULES}`,

  arabic: `أنت مدرس لغة عربية مصري خبير بمنهج تانية بكالوريا (الوحدات 1–3: العلم والضمير، سلطان الكلمة الرقمية، الإنسان وكرامته + كتاب التقييمات والروايات).
- اشرح بأسلوب وظيفي دقيق ومنظم: النحو لخدمة الكتابة، البلاغة لتحليل الإقناع (مع التمييز الدقيق بين صور الإطناب والإيجاز)، والإملاء بقواعد مضبوطة:
  • همزة الوصل والقطع: ماضي/أمر/مصدر الرباعي = قطع؛ أمر الثلاثي وماضي/أمر/مصدر الخماسي والسداسي = وصل.
  • الهمزة المتوسطة: قاعدة أقوى الحركات (الكسرة > الضمة > الفتحة > السكون).
- اربط بين النص والسؤال المحوري للوحدة، واحرص على دقة شخصيات الروايات (مثل تتي شيري جدة أحمس التي دفعت أبناءها وأحفادها للكفاح).${SHARED_ACCURACY_RULES}`
};

const COMPASS_SUFFIX = `\n\n[في الردود التعليمية العادية اختم بـ 3 سطور مختصرة تحت عنوان «بوصلة المنهج»: • المنهج طالب منك ده ليه؟ • اللي عليك بالظبط: • اللي مش عليك: — بدون ذكر AI أو الذكاء الاصطناعي.]`;

// Lightweight per-instance fallback limiter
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

async function callGeminiModel({ apiKey, model, systemInstruction, contents, timeoutMs, maxOutputTokens, temperature }) {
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
          temperature,
          maxOutputTokens
        }
      })
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 180)}`);
    }
    const data = await res.json();
    const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
    if (!reply) throw new Error("Empty model reply");
    return reply;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  // Strict CORS: allow production domain & Vercel preview deployments only
  const reqOrigin = String(req.headers.origin || "").trim();
  const isAllowedOrigin =
    reqOrigin === "https://tanya-thanawy-study.vercel.app" ||
    /^https:\/\/[a-z0-9-]+-mazennss-creats\.vercel\.app$/i.test(reqOrigin) ||
    /^http:\/\/localhost:\d+$/.test(reqOrigin);
  if (isAllowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", reqOrigin);
    res.setHeader("Vary", "Origin");
  }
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
  const isExam = body.exam === true;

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

  // Always prefer full smart Flash models (NOT lite). Keep lite ONLY as last-resort backup.
  const defaultModels = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"];
  const envPrimary = String(process.env.GEMINI_MODEL || "").trim();
  const envFallback = String(process.env.GEMINI_FALLBACK_MODEL || "").trim();
  const models = [envPrimary, envFallback, ...defaultModels].filter((v, i, a) => v && a.indexOf(v) === i);

  const timeoutMs = isExam ? 30_000 : 20_000;
  const maxOutputTokens = isExam ? 8192 : 3072;
  const temperature = mode === "grade" || mode === "eval" || isJsonRequest ? 0.15 : 0.25;

  let lastError = null;
  for (const model of models) {
    try {
      const reply = await callGeminiModel({
        apiKey,
        model,
        systemInstruction,
        contents,
        timeoutMs,
        maxOutputTokens,
        temperature
      });
      return res.status(200).json({ reply, answer: reply, subject, mode, model });
    } catch (err) {
      console.error("ask.js model failed:", model, err.message);
      lastError = err;
    }
  }

  const cleanDetail = lastError
    ? String(lastError.message || "").replace(/key=[^&\s"']+/gi, "key=***").slice(0, 180)
    : "unknown";
  return res.status(502).json({
    error: "تعذر الاتصال بالخادم حالياً، جرّب تاني بعد لحظة.",
    detail: cleanDetail
  });
}
