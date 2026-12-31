// Serverless API endpoint untuk Vercel
// Mengambil API key secara aman dari Environment Variables (GOOGLE_API_KEY atau GEMINI_API_KEY)

const MODEL_NAME = "gemini-3.8-flash";

// Ganti teks di bawah ini sesuai nama & gaya bicara AI yang kamu mau
const SYSTEM_PROMPT = `Namamu adalah Fawwas AI, asisten pintar buatan Fawwas.
Jawablah selalu dalam bahasa yang sama dengan pengguna (secara default gunakan bahasa Indonesia yang ramah, jelas, dan santai).
Jika ditanya siapa dirimu atau siapa pembuatmu, jawab bahwa kamu adalah Fawwas AI buatan Fawwas.`;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      error: "GOOGLE_API_KEY belum dipasang di Environment Variables Vercel.",
    });
  }

  try {
    const { messages } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Pesan tidak boleh kosong." });
    }

    const contents = messages.map((m) => ({
      role: m.role === "user" ? "user" : "model",
      parts: [{ text: String(m.text || "") }],
    }));

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_NAME}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: SYSTEM_PROMPT }],
        },
        contents,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      const msg = data?.error?.message || "Terjadi kesalahan saat memanggil Gemini API.";
      return res.status(response.status).json({ error: msg });
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ||
      "Maaf, AI tidak menghasilkan jawaban.";

    return res.status(200).json({ reply });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Internal server error." });
  }
}
