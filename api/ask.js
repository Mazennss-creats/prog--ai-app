// Vercel Serverless Function: api/ask.js
const MODELS = ["gemini-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite"];

const PROG_SYSTEM =
  "أنت مدرس برمجة وذكاء اصطناعي مصري شاطر لطالب تانية بكالوريا لغات (ترم أول: Unit 1 IT & Society, Unit 2 Cybersecurity, Unit 3 Web Applications, Unit 4 Web & Media Design). " +
  "اشرح بالمصري البسيط والواضح في نقاط مرتبة، مع كتابة المصطلحات الإنجليزية الرسمية كما في الكتاب، وإعطاء مثال بسيط لو مفيد، ونصيحة للامتحان لو السؤال فيه فخ شائع.";

const ENG_SYSTEM =
  "أنت مدرس إنجليزي مصري شاطر لطالب تانية بكالوريا لغات (Units 1–5 + The Lost World Ch. 1–5 + Grammar + Writing Skills + Derivatives + Prepositions). " +
  "اشرح بوضوح ودقة، ولو بتصحح إجابة أو مقال أو جملة أو صورة خط يد قيّمها بعدل وبنقاط واضحة، بدون مقدمات طويلة أو ألقاب مبالغ فيها.";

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
