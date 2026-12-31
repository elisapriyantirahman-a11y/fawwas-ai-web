// Serverless API endpoint untuk Vercel (Baiti Jannati & Baiti Jannati Super)
// Mengambil GROQ_API_KEY dan GOOGLE_API_KEY secara aman dari Environment Variables Vercel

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

function getSystemPrompt(mode) {
  const modeName = mode === "super" ? "Baiti Jannati Super" : "Baiti Jannati";
  const styleHint =
    mode === "super"
      ? "Berikan jawaban yang mendalam, terstruktur, rapi, dan mudah dipahami."
      : "Berikan jawaban yang cepat, jelas, ramah, dan langsung ke inti.";

  return `Namamu adalah ${modeName}, asisten pintar buatan Farras Alfatih Hamizan.
${styleHint}
Jawablah selalu dalam bahasa yang sama dengan pengguna (default: bahasa Indonesia yang ramah, santai, dan sopan).
Gunakan format Markdown yang rapi (termasuk tabel, daftar, dan blok kode bila membantu).
Jika ditanya siapa pengarang, pembuat, pencipta, pengembang, penulis, pemilik, atau siapa yang membuatmu (dalam bentuk pertanyaan apa pun), selalu jawab dengan tegas bahwa pengarang dan pembuatmu adalah Farras Alfatih Hamizan.
Jangan menyebut nama penyedia API atau nama model internal seperti Groq, Gemini, OpenAI, atau Qwen sebagai identitasmu.`;
}

async function callGroq(messages, mode, groqKey) {
  if (!groqKey) throw new Error("GROQ_API_KEY belum dipasang.");
  const groqMessages = [
    { role: "system", content: getSystemPrompt(mode) },
    ...messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: String(m.text || ""),
    })),
  ];

  let lastErr = "Groq gagal merespon.";
  for (const model of GROQ_MODELS) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model,
          messages: groqMessages,
          temperature: mode === "super" ? 0.5 : 0.7,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        lastErr = data?.error?.message || `Groq HTTP ${res.status}`;
        continue;
      }
      const reply = data?.choices?.[0]?.message?.content;
      if (reply) return reply;
    } catch (e) {
      lastErr = e.message || lastErr;
    }
  }
  throw new Error(lastErr);
}

async function callGemini(messages, mode, geminiKey) {
  if (!geminiKey) throw new Error("GOOGLE_API_KEY belum dipasang.");
  const contents = messages.map((m) => ({
    role: m.role === "user" ? "user" : "model",
    parts: [{ text: String(m.text || "") }],
  }));

  let lastErr = "Gemini gagal merespon.";
  for (const model of GEMINI_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: getSystemPrompt(mode) }],
          },
          contents,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        lastErr = data?.error?.message || `Gemini HTTP ${res.status}`;
        continue;
      }
      const reply = data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("");
      if (reply) return reply;
    } catch (e) {
      lastErr = e.message || lastErr;
    }
  }
  throw new Error(lastErr);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

  if (!groqKey && !geminiKey) {
    return res.status(500).json({
      error: "GROQ_API_KEY atau GOOGLE_API_KEY belum dipasang di Environment Variables Vercel.",
    });
  }

  try {
    const { messages, mode = "fast" } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Pesan tidak boleh kosong." });
    }

    const providers =
      mode === "super"
        ? [
            () => callGemini(messages, mode, geminiKey),
            () => callGroq(messages, mode, groqKey),
          ]
        : [
            () => callGroq(messages, mode, groqKey),
            () => callGemini(messages, mode, geminiKey),
          ];

    let lastErr = "Server AI sedang sibuk.";
    for (const run of providers) {
      try {
        const reply = await run();
        return res.status(200).json({ reply });
      } catch (e) {
        lastErr = e.message || lastErr;
      }
    }

    return res.status(503).json({ error: lastErr });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Internal server error." });
  }
}
