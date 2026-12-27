// Vercel Serverless Function: api/ask.js
const MODELS = ["gemini-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite"];

const PROG_SYSTEM =
  "أنت مدرس برمجة وذكاء اصطناعي مصري شاطر لطالب تانية بكالوريا لغات (ترم أول: Unit 1 IT & Society, Unit 2 Cybersecurity, Unit 3 Web Applications, Unit 4 Web & Media Design). " +
  "اشرح بالمصري البسيط والواضح في نقاط مرتبة، مع كتابة المصطلحات الإنجليزية الرسمية كما في الكتاب، وإعطاء مثال بسيط لو مفيد، ونصيحة للامتحان لو السؤال فيه فخ شائع.";

const ENG_SYSTEM =
  "أنت مدرس إنجليزي مصري شاطر لطالب تانية بكالوريا لغات (Units 1–5 + The Lost World Ch. 1–5 + Grammar + Writing Skills + Derivatives + Prepositions). " +
  "اشرح بوضوح ودقة، ولو بتصحح إجابة أو مقال أو جملة أو صورة خط يد قيّمها بعدل وبنقاط واضحة، بدون مقدمات طويلة أو ألقاب مبالغ فيها.";

const ENG_GRADE_SYSTEM =
  "أنت مدرس إنجليزي مصري شاطر جداً لطالب تانية بكالوريا لغات (ترم أول: Units 1–5 وقصة The Lost World). " +
  "مهمتك تصحح كتابة الطالب بدقة زي المستر الخصوصي. " +
  "مهم جداً: اكتب كل غلطة أو ملاحظة في نقطة منفصلة تماماً في array اسمها points بالمصري الواضح، وحط أي كلمة أو جملة إنجليزي جوه backticks زي `accuracy` عشان ما يتلخبطش العربي مع الإنجليزي. رد بـ JSON فقط بدون أي كلام قبله أو بعده.";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel environment variables." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const question = String(body.question || "").trim();
    if (!question) return res.status(400).json({ error: "Missing question" });
    if (question.length > 6000) return res.status(400).json({ error: "Question is too long." });

    // Server-locked system prompt (ignores any client-sent systemPrompt)
    const subject = body.subject === "eng" ? "eng" : "prog";
    const isGrade = body.mode === "grade";
    const systemText = isGrade && subject === "eng"
      ? ENG_GRADE_SYSTEM
      : (subject === "eng" ? ENG_SYSTEM : PROG_SYSTEM);

    const contents = [];
    // Never include chat history during grading
    if (!isGrade && Array.isArray(body.history)) {
      for (const h of body.history.slice(-6)) {
        if (!h || !h.text) continue;
        contents.push({
          role: h.role === "model" ? "model" : "user",
          parts: [{ text: String(h.text).slice(0, 1000) }],
        });
      }
    }

    const userParts = [{ text: question }];
    if (body.image) {
      if (typeof body.image === "string" && body.image.startsWith("data:")) {
        const match = body.image.match(/^data:([^;]+);base64,(.+)$/);
        if (match) userParts.push({ inlineData: { mimeType: match[1], data: match[2] } });
      } else if (body.image.data && body.image.mimeType) {
        userParts.push({ inlineData: { mimeType: body.image.mimeType, data: body.image.data } });
      }
    }
    contents.push({ role: "user", parts: userParts });

    const payload = {
      systemInstruction: { parts: [{ text: systemText }] },
      contents,
      generationConfig: { temperature: isGrade ? 0.25 : 0.45, maxOutputTokens: 1400 },
    };

    let lastError = "Gemini API error";
    let lastStatus = 502;
    for (const model of MODELS) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim()
          || "معرفتش أطلّع رد دلوقتي، جرّب تصيغ السؤال تاني.";
        return res.status(200).json({ reply, model });
      }
      lastStatus = r.status;
      lastError = data?.error?.message || `HTTP ${r.status}`;
      if ([404, 429, 500, 502, 503, 504].includes(r.status)) continue;
      break;
    }
    return res.status(lastStatus).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
}
