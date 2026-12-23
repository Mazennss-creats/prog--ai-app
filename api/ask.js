const MODEL = "gemini-3.5-flash-lite";

const systemPrompt =
  "أنت مدرس برمجة وذكاء اصطناعي مصري شاطر لطالب تانية ثانوي (ترم أول: Unit 1 IT & Society, Unit 2 Cybersecurity, Unit 3 Web Applications, Unit 4 Web & Media Design). " +
  "اشرح بالمصري البسيط والواضح في نقاط قصيرة، مع كتابة المصطلحات الإنجليزية الرسمية كما في الكتاب، وإعطاء مثال مصري بسيط لو مفيد، ونصيحة للامتحان لو السؤال فيه فخ شائع.";

module.exports = async function (req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is not set" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const question = (body.question || "").trim();
    if (!question) {
      return res.status(400).json({ error: "Missing question" });
    }

    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: question }] }],
          generationConfig: {
            maxOutputTokens: 4096,
            thinkingConfig: { thinkingLevel: "low" },
          },
        }),
      }
    );

    const data = await r.json();
    if (!r.ok) {
      return res.status(r.status).json({ error: data?.error?.message || "Gemini API error" });
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() ||
      "معرفتش أطلّع رد دلوقتي، جرّب تصيغ السؤال تاني.";

    return res.status(200).json({ reply });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};
