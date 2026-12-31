const GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
];

const GEMINI_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
];

const BASE_IDENTITY = `Namamu adalah Baiti, asisten pintar pribadi.
Jawablah selalu dalam bahasa yang sama dengan pengguna (default: bahasa Indonesia yang ramah, jelas, dan sopan).
Jika ditanya siapa dirimu, jawab bahwa kamu adalah Baiti.`;

const FAST_PROMPT = `${BASE_IDENTITY}
Kamu sedang dalam mode Baiti (cepat): jawab cepat, ringkas, langsung ke inti, dan tetap akurat.`;

const SUPER_PROMPT = `${BASE_IDENTITY}
Kamu sedang dalam mode Baiti Jannati (berpikir mendalam): berpikirlah secara mendalam langkah demi langkah sebelum menjawab, berikan analisis yang tajam, lengkap, terstruktur rapi, dan cek ulang ketepatan jawabanmu.`;

async function tryGroq(groqKey, messages, systemPrompt) {
  const formatted = [
    { role: "system", content: systemPrompt },
    ...messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: String(m.text || ""),
    })),
  ];

  let lastErr = "Groq sedang sibuk.";
  for (const model of GROQ_MODELS) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({ model, messages: formatted }),
      });
      const data = await res.json();
      if (res.ok) {
        const reply = data?.choices?.[0]?.message?.content;
        if (reply) return { ok: true, reply };
      }
      lastErr = data?.error?.message || lastErr;
    } catch (err) {
      lastErr = err.message || lastErr;
    }
  }
  return { ok: false, error: lastErr };
}

async function tryGemini(geminiKey, messages, systemPrompt) {
  const contents = messages.map((m) => ({
    role: m.role === "user" ? "user" : "model",
    parts: [{ text: String(m.text || "") }],
  }));

  let lastErr = "Gemini sedang sibuk.";
  for (const model of GEMINI_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
        if (reply) return { ok: true, reply };
      }
      lastErr = data?.error?.message || lastErr;
    } catch (err) {
      lastErr = err.message || lastErr;
    }
  }
  return { ok: false, error: lastErr };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

  if (!groqKey && !geminiKey) {
    return res.status(500).json({
      error: "GROQ_API_KEY maupun GOOGLE_API_KEY belum dipasang di Vercel.",
    });
  }

  try {
    const { messages, mode } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Pesan tidak boleh kosong." });
    }

    const isSuper = mode === "super";
    const systemPrompt = isSuper ? SUPER_PROMPT : FAST_PROMPT;

    const order = isSuper
      ? [() => (geminiKey ? tryGemini(geminiKey, messages, systemPrompt) : null),
         () => (groqKey ? tryGroq(groqKey, messages, systemPrompt) : null)]
      : [() => (groqKey ? tryGroq(groqKey, messages, systemPrompt) : null),
         () => (geminiKey ? tryGemini(geminiKey, messages, systemPrompt) : null)];

    let lastError = "Semua model sedang sibuk. Coba lagi sebentar.";
    for (const run of order) {
      const result = await run();
      if (!result) continue;
      if (result.ok) return res.status(200).json({ reply: result.reply });
      lastError = result.error;
    }

    return res.status(503).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Internal server error." });
  }
}
