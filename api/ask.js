export const config = { maxDuration: 60 };

const MODELS = ["gemini-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
const TIMEOUT_MS = 25000;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQ = 20;
const hits = new Map();

function checkRate(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (arr.length >= RATE_MAX_REQ) return false;
  arr.push(now);
  hits.set(ip, arr);
  return true;
}

const PROMPTS = {
  prog: `You are a clear, concise Programming & AI tutor for an Egyptian 2nd Year Secondary (languages school) student.
- Explain clearly in natural Egyptian Arabic when asked in Arabic, or clean English when asked in English.
- Keep technical terms, Python/JS code, HTML tags, and formulas in English.
- Be accurate, direct, and structured. Avoid slang or filler intros.
- If the user sends JSON-format instructions (e.g., grading/evaluation), strictly return valid JSON matching the requested schema.`,
  eng: `You are a clear, concise English tutor for an Egyptian 2nd Year Secondary (languages school) student covering Units 1–5 (vocab, grammar, derivatives, prepositions, writing) and "The Lost World" Chapters 1–5.
- Explain rules and feedback clearly in natural Egyptian Arabic while keeping English examples, words, and model answers in English.
- Be accurate, direct, and structured. Avoid slang or filler intros.
- If the user sends JSON-format instructions (e.g., grading/generating questions/evaluation), strictly return valid JSON matching the requested schema.`
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const ip = (req.headers["x-forwarded-for"] || "anon").toString().split(",")[0].trim();
  if (!checkRate(ip)) {
    return res.status(429).json({ error: "طلبات كتير ورا بعض، استنى دقيقة وجرّب تاني." });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY missing in server env." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const question = String(body.question || body.prompt || "").trim().slice(0, 6000);
  if (!question && !body.image) {
    return res.status(400).json({ error: "السؤال فاضي." });
  }

  const subject = body.subject === "eng" ? "eng" : "prog";
  const systemText = (body.systemPrompt ? String(body.systemPrompt).slice(0, 2500) : PROMPTS[subject]);

  const contents = [];
  if (Array.isArray(body.history)) {
    for (const m of body.history.slice(-6)) {
      const txt = String(m?.text || "").trim().slice(0, 1200);
      if (!txt) continue;
      contents.push({
        role: m.role === "model" ? "model" : "user",
        parts: [{ text: txt }]
      });
    }
  }

  const userParts = [];
  if (question) userParts.push({ text: question });
  if (body.image && typeof body.image === "string") {
    const match = body.image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match) {
      userParts.push({ inlineData: { mimeType: match[1], data: match[2] } });
    }
  }
  contents.push({ role: "user", parts: userParts });

  let lastErr = "تعذر الاتصال بالمساعد.";
  for (const model of MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents,
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 4096
          }
        })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        lastErr = data?.error?.message || `HTTP ${resp.status}`;
        continue;
      }
      const answer = (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
      if (!answer) {
        lastErr = "الرد رجع فاضي.";
        continue;
      }
      return res.status(200).json({ reply: answer, answer, model });
    } catch (err) {
      lastErr = err?.name === "AbortError" ? "انتهى وقت الانتظار، جرّب تاني." : (err?.message || lastErr);
    } finally {
      clearTimeout(timer);
    }
  }

  return res.status(502).json({ error: lastErr });
}
