// Vercel Serverless Function: api/ask.js
export const config = { maxDuration: 60 };

// Chat: fastest model first. Grading: strongest model first.
const CHAT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];
const GRADE_MODELS = ["gemini-3.8-flash", "gemini-helium", "gemini-3.5-flash-lite"];

const PROG_SYSTEM =
  "أنت مدرس برمجة وذكاء اصطناعي مصري شاطر لطالب تانية بكالوريا لغات (ترم أول: Unit 1 IT & Society, Unit 2 Cybersecurity, Unit 3 Web Applications, Unit 4 Web & Media Design). " +
  "اشرح بالمصري البسيط والواضح في نقاط مرتبة ومختصرة، مع كتابة المصطلحات الإنجليزية الرسمية كما في الكتاب، وإعطاء مثال بسيط لو مفيد، ونصيحة للامتحان لو السؤال فيه فخ شائع.";
const ENG_SYSTEM =
  "أنت مدرس إنجليزي مصري شاطر لطالب تانية بكالوريا لغات (Units 1–5 + The Lost World Ch. 1–5 + Grammar + Writing Skills + Derivatives + Prepositions). " +
  "اشرح بوضوح ودقة وباختصار، ولو بتصحح إجابة أو مقال أو جملة أو صورة خط يد قيّمها بعدل وبنقاط واضحة، بدون مقدمات طويلة أو ألقاب مبالغ فيها.";
const ENG_GRADE_SYSTEM =
  "أنت مدرس إنجليزي مصري شاطر جداً لطالب تانية بكالوريا لغات (ترم أول: Units 1–5 وقصة The Lost World). " +
  "مهمتك تصحح كتابة الطالب بدقة زي المستر الخصوصي. " +
  "مهم جداً: اكتب كل غلطة أو ملاحظة في نقطة منفصلة تماماً في array اسمها points بالمصري الواضح، وحط أي كلمة أو جملة إنجليزي جوه backticks زي `accuracy` عشان ما يتلخبطش العربي مع الإنجليزي. رد بـ JSON فقط بدون أي كلام قبله أو بعده.";

const HITS = new Map();
function allow(ip) {
  const now = Date.now(), e = HITS.get(ip);
  if (!e || now > e.reset) { HITS.set(ip, { n: 1, reset: now + 60000 }); return true; }
  return ++e.n <= 20;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel environment variables." });
  const ip = String(req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  if (!allow(ip)) return res.status(429).json({ error: "أسئلة كتير ورا بعض، استنى دقيقة." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const question = String(body.question || "").trim();
    if (!question) return res.status(400).json({ error: "Missing question" });
    if (question.length > 6000) return res.status(400).json({ error: "Question is too long." });

    const subject = body.subject === "eng" ? "eng" : "prog";
    const isGrade = body.mode === "grade";
    const systemText = isGrade && subject === "eng" ? ENG_GRADE_SYSTEM : subject === "eng" ? ENG_SYSTEM : PROG_SYSTEM;

    const contents = [];
    if (!isGrade && Array.isArray(body.history)) {
      for (const h of body.history.slice(-4)) {
        if (h?.text) contents.push({ role: h.role === "model" ? "model" : "user", parts: [{ text: String(h.text).slice(0, 800) }] });
      }
    }
    const parts = [{ text: question }];
    if (typeof body.image === "string") {
      const m = body.image.match(/^data:([^;]+);base64,(.+)$/);
      if (m) parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
    } else if (body.image?.data && body.image?.mimeType) {
      parts.push({ inlineData: { mimeType: body.image.mimeType, data: body.image.data } });
    }
    contents.push({ role: "user", parts });

    const payload = JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents,
      generationConfig: { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: "low" } },
    });

    let lastError = "Gemini API error", lastStatus = 502;
    for (const model of isGrade || body.image ? GRADE_MODELS : CHAT_MODELS) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: payload,
          signal: AbortSignal.timeout(18000),
        });
        const data = await r.json().catch(() => ({}));
        if (r.ok) {
          const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
          if (reply) return res.status(200).json({ reply, model });
          lastError = "Empty reply";
          continue;
        }
        lastStatus = r.status;
        lastError = data?.error?.message || `HTTP ${r.status}`;
        console.error(model, r.status, lastError);
        if (![400, 404, 429, 500, 502, 503, 504].includes(r.status)) break;
      } catch (e) {
        lastStatus = 504;
        lastError = "الرد اتأخر، جرّب تاني.";
        console.error(model, e.message);
      }
    }
    return res.status(lastStatus).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
}
