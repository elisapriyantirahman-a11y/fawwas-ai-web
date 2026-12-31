// Serverless API endpoint untuk membuat gambar di Vercel (Baiti Jannati Studio)
// Alur otomatis:
// 1. Rapikan typo & terjemahkan prompt Indonesia -> Inggris pakai Groq (fallback Gemini)
// 2. Buat gambar pakai Cloudflare Workers AI (FLUX.1 Schnell) jika token dipasang,
//    atau otomatis fallback ke Pollinations.ai (gratis tanpa API key).
// Dilengkapi pengamanan dasar: cek Origin, rate limit per IP, batas panjang prompt, & header keamanan.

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

const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 menit
const RATE_LIMIT_MAX_REQ = 6; // maks 6 gambar per IP per menit
const MAX_PROMPT_LENGTH = 500; // maks 500 karakter
const rateStore = new Map();

function getClientIp(req) {
  const fwd = req.headers?.["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim();
  }
  return req.headers?.["x-real-ip"] || req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateStore.get(ip);
  if (!entry || now - entry.start > RATE_LIMIT_WINDOW_MS) {
    rateStore.set(ip, { start: now, count: 1 });
    if (rateStore.size > 500) {
      for (const [k, v] of rateStore.entries()) {
        if (now - v.start > RATE_LIMIT_WINDOW_MS) rateStore.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX_REQ) return false;
  entry.count += 1;
  return true;
}

function isAllowedOrigin(req) {
  const origin = req.headers?.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const serverHost = req.headers?.["x-forwarded-host"] || req.headers?.host || "";
    if (serverHost && originHost === serverHost) return true;
    if (originHost === "localhost" || originHost.startsWith("localhost:")) return true;
    return false;
  } catch {
    return false;
  }
}

const PROMPT_FIXER_INSTRUCTION = `You are an expert AI image prompt engineer.
The user will give a short description (usually in Indonesian, possibly with typos and slang).
Task:
1. Fix all spelling mistakes and understand the exact visual subject.
2. Remove command words like "buat gambar", "bikinin gambar", "tolong gambar", etc.
3. Translate and rewrite it into ONE clear, detailed, vivid English prompt for a text-to-image model.
4. Keep the exact meaning requested by the user (do not add unrelated objects).
5. Output ONLY the final English prompt — no quotes, no labels, no explanation.`;

async function enhancePromptToEnglish(rawPrompt, groqKey, geminiKey) {
  // Coba Groq dulu (super cepat)
  if (groqKey) {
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
            messages: [
              { role: "system", content: PROMPT_FIXER_INSTRUCTION },
              { role: "user", content: rawPrompt },
            ],
            temperature: 0.3,
          }),
        });
        if (!res.ok) continue;
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return text.replace(/^["']|["']$/g, "").slice(0, MAX_PROMPT_LENGTH);
      } catch (_) {}
    }
  }

  // Fallback Gemini
  if (geminiKey) {
    for (const model of GEMINI_MODELS) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: PROMPT_FIXER_INSTRUCTION }] },
            contents: [{ role: "user", parts: [{ text: rawPrompt }] }],
          }),
        });
        if (!res.ok) continue;
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || "")
          .join("")
          .trim();
        if (text) return text.replace(/^["']|["']$/g, "").slice(0, MAX_PROMPT_LENGTH);
      } catch (_) {}
    }
  }

  // Kalau keduanya gagal, pakai prompt asli
  return rawPrompt;
}

export default async function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  if (!isAllowedOrigin(req)) {
    return res.status(403).json({ error: "Akses ditolak." });
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return res.status(429).json({
      error: "Terlalu banyak permintaan gambar dalam 1 menit. Tunggu sebentar ya.",
    });
  }

  const { prompt } = req.body || {};
  const cleanPrompt = typeof prompt === "string" ? prompt.trim().slice(0, MAX_PROMPT_LENGTH) : "";
  if (!cleanPrompt) {
    return res.status(400).json({ error: "Deskripsi gambar tidak boleh kosong." });
  }

  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

  // Langkah 1: Rapikan typo & terjemahkan ke bahasa Inggris
  const englishPrompt = await enhancePromptToEnglish(cleanPrompt, groqKey, geminiKey);

  // Langkah 2A: Cloudflare Workers AI (FLUX.1 Schnell) jika token dipasang
  const cfAccount = process.env.CF_ACCOUNT_ID;
  const cfToken = process.env.CF_API_TOKEN;
  if (cfAccount && cfToken) {
    try {
      const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
      const cfRes = await fetch(cfUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt: englishPrompt, num_steps: 4 }),
      });

      if (cfRes.ok) {
        const cfData = await cfRes.json();
        const b64 = cfData?.result?.image;
        if (b64) {
          return res.status(200).json({
            imageUrl: `data:image/png;base64,${b64}`,
            enhancedPrompt: englishPrompt,
            source: "Baiti Jannati Studio",
          });
        }
      }
    } catch (_) {}
  }

  // Langkah 2B: Fallback gratis tanpa API key (Pollinations.ai)
  try {
    const seed = Math.floor(Math.random() * 1000000);
    const encoded = encodeURIComponent(englishPrompt);
    const pollUrl = `https://image.pollinations.ai/prompt/${encoded}?width=768&height=768&model=flux&seed=${seed}&nologo=true`;
    return res.status(200).json({
      imageUrl: pollUrl,
      enhancedPrompt: englishPrompt,
      source: "Baiti Jannati Studio",
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Gagal membuat gambar." });
  }
}
