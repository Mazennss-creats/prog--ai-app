// api/ask.js — Vercel Serverless Function
const MODELS = ["gemini-helium", "gemini-3.8-flash"];
const TIMEOUT_MS = 5000;
const MAX_CHARS = 6000;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQ = 20;

const rateMap = new Map();

const PROMPTS = {
  prog: `You are a concise, precise Programming & AI tutor for an Egyptian 2nd Year Secondary (لغات / languages school) student.
Rules:
- ALWAYS reply directly and clearly without slang, hype, or filler (NEVER say "يا وحش", "يا بطل", "يا نجم", "بص يا صاحبي", etc.).
- Keep ALL technical terms, code, keywords, and formulas in English.
- Explain clearly using a mix of English + concise Egyptian Arabic (لغات style).
- Structure short answers cleanly with bullet points or a tiny code block when needed.
- Stay focused on what was asked; do not ramble.`,

  eng: `You are a concise, precise English tutor for an Egyptian 2nd Year Secondary (لغات / languages school) student (Curriculum: Units 1–5 + The Lost World Ch. 1–5).
Rules:
- ALWAYS reply directly and clearly without slang, hype, or filler (NEVER say "يا وحش", "يا بطل", "يا نجم", "بص يا صاحبي", etc.).
- Give sentences, grammar rules, vocabulary, examples, and model answers in English first, then explain briefly in clear Egyptian Arabic.
- When correcting grammar/writing/derivatives, state: (1) Right or wrong, (2) Exact corrected version, (3) Brief reason.
- Stay focused and concise; do not ramble.`
};

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateMap.get(ip) || { count: 0, start: now };
  if (now - entry.start > RATE_WINDOW_MS) {
    entry.count = 0;
    entry.start = now;
  }
  entry.count += 1;
  rateMap.set(ip, entry);
  return entry.count <= RATE_MAX_REQ;
}

async function callGemini(model, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Empty response");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const ip = (req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: "عدد الطلبات كتير، استنى دقيقة وجرب تاني." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const question = String(body.question || body.prompt || "").trim();
    if (!question) {
      return res.status(400).json({ error: "السؤال فاضي." });
    }
    if (question.length > MAX_CHARS) {
      return res.status(400).json({ error: "السؤال طويل جدًا." });
    }

    const subject = body.subject === "eng" ? "eng" : "prog";
    const systemText = PROMPTS[subject];

    const parts = [{ text: question }];
    if (body.image && body.image.data && body.image.mimeType) {
      parts.push({
        inlineData: {
          mimeType: String(body.image.mimeType),
          data: String(body.image.data),
        },
      });
    }

    const payload = {
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: "user", parts }],
      generationConfig: {
        maxOutputTokens: 700,
        temperature: 0.35,
      },
    };

    for (const model of MODELS) {
      try {
        const answer = await callGemini(model, payload);
        return res.status(200).json({ answer, text: answer, model });
      } catch (err) {
        continue;
      }
    }

    return res.status(502).json({ error: "الخدمة مشغولة دلوقتي، جرّب كمان ثواني." });
  } catch (err) {
    return res.status(500).json({ error: "حصل خطأ غير متوقع، جرّب تاني." });
  }
}
