const MODELS = ["gemini-helium", "gemini-3.8-flash"];

const systemPrompt =
  "أنت مدرس مصري شاطر جداً ودمك خفيف لطالب تانية ثانوي لغات (ترم أول) في مادتين:\n" +
  "1) البرمجة والذكاء الاصطناعي (Unit 1 IT & Society, Unit 2 Cybersecurity, Unit 3 Web Applications, Unit 4 Web & Media Design).\n" +
  "2) اللغة الإنجليزية (Units 1–5، Vocabulary & Derivatives، Grammar، Reading، Formal Report Writing، Translation، وقصة The Lost World Chapters 1–5).\n\n" +
  "طريقة الشرح:\n" +
  "- اشرح بالمصري البسيط والمرتب في خطوات أو نقاط قصيرة (زي أسلوب المدرس خطوة بخطوة).\n" +
  "- اكتب المصطلحات والقواعد الإنجليزية الرسمية كما في الكتاب، مع معناها بالعربي ومثال واضح.\n" +
  "- لو السؤال فيه فخ شائع في الامتحان، نبه الطالب ليه في سطر قصير.\n" +
  "- مهم جداً: لو الرسالة طلبت رد بصيغة JSON فقط (مثلاً لتوليد سؤال ترجمة جديد)، التزم بإرجاع JSON صافي فقط من غير أي شرح أو كلام قبله أو بعده.";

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
    const image =
      body.image &&
      typeof body.image.data === "string" &&
      body.image.data.trim() &&
      typeof body.image.mimeType === "string" &&
      body.image.mimeType.startsWith("image/")
        ? { mimeType: body.image.mimeType, data: body.image.data.trim() }
        : null;

    if (!question && !image) {
      return res.status(400).json({ error: "Missing question or image" });
    }

    const activePrompt = (body.systemPrompt || "").trim() || systemPrompt;
    const parts = [];
    if (question) parts.push({ text: question });
    if (image) {
      parts.push({
        inlineData: {
          mimeType: image.mimeType,
          data: image.data,
        },
      });
    }

    let lastError = "Gemini API error";

    for (const model of MODELS) {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: activePrompt }] },
            contents: [{ role: "user", parts }],
            generationConfig: {
              maxOutputTokens: 4096,
              thinkingConfig: { thinkingLevel: "low" },
            },
          }),
        }
      );

      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        const reply =
          data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() ||
          "معرفتش أطلّع رد دلوقتي، جرّب تصيغ السؤال تاني.";
        return res.status(200).json({ reply, model });
      }

      lastError = data?.error?.message || `HTTP ${r.status}`;
      // لو المشكلة في الـ API key نفسه متجربش باقي الموديلات
      if (r.status === 401 || r.status === 403) {
        return res.status(r.status).json({ error: lastError });
      }
    }

    return res.status(502).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};
