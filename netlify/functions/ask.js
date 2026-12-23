// Netlify Function: netlify/functions/ask.js
// Zero external dependencies — uses built-in fetch (Node 18+)
// Set GEMINI_API_KEY in Netlify → Site configuration → Environment variables

const MODEL = "gemini-3.8-flash"; // Free tier model (you can also use "gemini-3.5-flash-lite")

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Method Not Allowed" }),
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "GEMINI_API_KEY is not set in Netlify environment variables." }),
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const question = (body.question || "").trim();
    if (!question) {
      return {
        statusCode: 400,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing question" }),
      };
    }

    const systemPrompt =
      "أنت مدرس برمجة وذكاء اصطناعي مصري شاطر لطالب تانية ثانوي (ترم أول: Unit 1 IT & Society, Unit 2 Cybersecurity, Unit 3 Web Applications, Unit 4 Web & Media Design). " +
      "اشرح بالمصري البسيط والواضح في نقاط قصيرة، مع كتابة المصطلحات الإنجليزية الرسمية كما في الكتاب، وإعطاء مثال مصري بسيط لو مفيد، ونصيحة للامتحان لو السؤال فيه فخ شائع.";

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: `${systemPrompt}\n\nسؤال الطالب:\n${question}` }],
          },
        ],
        generationConfig: {
          temperature: 0.5,
          maxOutputTokens: 700,
        },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      return {
        statusCode: res.status,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: data?.error?.message || "Gemini API error" }),
      };
    }

    const reply =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim() || "معرفتش أطلّع رد دلوقتي، جرّب تصيغ السؤال تاني.";

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ reply }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: err.message || "Server error" }),
    };
  }
};