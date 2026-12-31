// Serverless API endpoint untuk Vercel (Baiti Jannati & Baiti Jannati Super)
// Mendukung chat teks (Groq + Gemini fallback), pencarian web real-time (Google Search Grounding),
// tanggal otomatis (WIB), kirim foto/screenshot (Gemini Vision), pengamanan dasar,
// catatan update terbaru, dan pengecekan versi otomatis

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

// Versi aplikasi (naikkan angka ini setiap kali merilis update baru agar browser pengunjung auto-refresh)
const APP_VERSION = "2026-12-31.2";

// Pengaturan keamanan & batas pemakaian
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 menit
const RATE_LIMIT_MAX_REQ = 12; // maks 12 pesan per IP per menit
const MAX_MESSAGES = 20; // maks 20 pesan riwayat terakhir
const MAX_TEXT_LENGTH = 4000; // maks 4.000 karakter per pesan
const MAX_IMAGE_CHARS = 3_000_000; // maks ~2.2 MB gambar base64
const ALLOWED_ROLES = new Set(["user", "assistant", "model"]);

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

function sanitizeMessages(rawMessages) {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) return null;

  const sliced = rawMessages.slice(-MAX_MESSAGES);
  const clean = [];

  for (const m of sliced) {
    if (!m || typeof m !== "object") continue;
    const role = ALLOWED_ROLES.has(m.role) ? (m.role === "model" ? "assistant" : m.role) : null;
    if (!role) continue;

    const text = typeof m.text === "string" ? m.text.slice(0, MAX_TEXT_LENGTH) : "";
    let imageData = null;
    if (
      role === "user" &&
      typeof m.imageData === "string" &&
      m.imageData.length <= MAX_IMAGE_CHARS &&
      /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(m.imageData)
    ) {
      imageData = m.imageData;
    }

    if (!text.trim() && !imageData) continue;
    clean.push({ role, text, imageData });
  }

  if (clean.length === 0) return null;
  if (clean[clean.length - 1].role !== "user") return null;
  return clean;
}

function getCurrentDateWIB() {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date()) + " WIB";
  } catch {
    return new Date().toISOString();
  }
}

function needsWebSearch(messages) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const text = String(lastUser?.text || "").toLowerCase();
  if (!text) return false;
  return /\b(terbaru|terkini|hari ini|sekarang|saat ini|minggu ini|bulan ini|tahun ini|kemarin|besok|berita|news|update|cuaca|kurs|harga|saham|crypto|skor|score|hasil pertandingan|jadwal|kapan|viral|trending|cari di web|cari di google|google|cek fakta|siapa pemenang|siapa juara|2025|2026|2027|2028)\b/.test(text);
}

function getSystemPrompt(mode, searchEnabled = false) {
  const modeName = mode === "super" ? "Baiti Jannati Super" : "Baiti Jannati";
  const styleHint =
    mode === "super"
      ? "Berikan jawaban yang mendalam, terstruktur, rapi, dan mudah dipahami."
      : "Berikan jawaban yang cepat, jelas, ramah, dan langsung ke inti.";
  const searchHint = searchEnabled
    ? "Kamu memiliki akses pencarian web langsung. Jika pertanyaan membutuhkan informasi terbaru, berita, harga, jadwal, fakta terkini, atau hal setelah masa pelatihanmu, gunakan pencarian web untuk mendapatkan jawaban yang akurat dan terbaru."
    : "Jika pengguna menanyakan berita/info real-time terbaru yang belum kamu tahu pasti, arahkan pengguna dengan ramah untuk memakai mode \"🧠 Baiti Jannati Super\" yang terhubung dengan pencarian web langsung.";

  return `Namamu adalah ${modeName}, asisten pintar buatan Farras Alfatih Hamizan.
Waktu saat ini: ${getCurrentDateWIB()}.
${styleHint}
${searchHint}
Jawablah selalu dalam bahasa yang sama dengan pengguna (default: bahasa Indonesia yang ramah, santai, dan sopan).
Gunakan format Markdown yang rapi (termasuk tabel, daftar, dan blok kode bila membantu).
Jika ditanya siapa pengarang, pembuat, pencipta, pengembang, penulis, pemilik, atau siapa yang membuatmu (dalam bentuk pertanyaan apa pun), selalu jawab dengan tegas bahwa pengarang dan pembuatmu adalah Farras Alfatih Hamizan.
Jangan menyebut nama penyedia API atau nama model internal seperti Groq, Gemini, OpenAI, atau Qwen sebagai identitasmu.
Jika pengguna meminta dibuatkan, digambarkan, atau didesainkan sebuah gambar/ilustrasi/foto, jawab dengan ramah bahwa kamu siap membuatnya dan arahkan pengguna untuk menekan tombol "🎨 Buat Gambar Sekarang" di bawah pesan ini (atau menu 🎨 Gambar di bagian atas), lalu WAJIB akhiri jawabanmu di baris paling terakhir dengan format persis:
[IMAGE_PROMPT: deskripsi gambar singkat dan jelas dalam bahasa Inggris]

Catatan update terbaru Baiti Jannati (versi ${APP_VERSION}) — gunakan info ini jika pengguna bertanya "update apa yang baru?", "fitur baru apa?", atau "tadi abis diubah apa?":
1. Pencarian web real-time & tanggal/jam otomatis (WIB) di mode 🧠 Baiti Jannati Super (dan otomatis aktif di mode cepat saat menanyakan berita/info terbaru) lengkap dengan link Sumber Web.
2. Keamanan diperkuat: perbaikan celah XSS pada tautan/tanda kutip, batas 12 pesan/menit per IP, pemeriksaan asal situs (Origin), pembatasan ukuran & validasi riwayat chat di server, serta header keamanan situs (anti-embed di web lain).
3. Pembaruan otomatis (auto-refresh): pengunjung langsung mendapatkan versi terbaru tanpa perlu menekan Ctrl + Shift + R.
4. Kirim foto & tempel screenshot langsung (Ctrl + V) dengan kompresi otomatis.
5. Tombol pintas "🎨 Buat Gambar Sekarang" saat meminta gambar di chat biasa, serta perbaikan ejaan & terjemahan otomatis deskripsi gambar ke bahasa Inggris.
6. Identitas resmi diperbarui ke Baiti Jannati, Baiti Jannati Super, dan Baiti Jannati Studio karya Farras Alfatih Hamizan.`;
}

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function extractSources(candidate) {
  const chunks = candidate?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks) || chunks.length === 0) return "";

  const seen = new Set();
  const links = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = (chunk?.web?.title || "Sumber Web").replace(/[\[\]"'<>]/g, "").trim();
    if (uri && /^https?:\/\//i.test(uri) && !seen.has(uri)) {
      seen.add(uri);
      links.push(`- [${title}](${uri})`);
    }
    if (links.length >= 5) break;
  }

  if (links.length === 0) return "";
  return `\n\n**Sumber Web:**\n${links.join("\n")}`;
}

async function callGroq(messages, mode, groqKey) {
  if (!groqKey) throw new Error("GROQ_API_KEY belum dipasang.");
  const groqMessages = [
    { role: "system", content: getSystemPrompt(mode, false) },
    ...messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: String(m.text || (m.imageData ? "[Pengguna mengirim gambar]" : "")),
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

async function callGemini(messages, mode, geminiKey, useSearch = false) {
  if (!geminiKey) throw new Error("GOOGLE_API_KEY belum dipasang.");
  const contents = messages.map((m) => {
    const parts = [];
    const img = parseDataUrl(m.imageData);
    if (img) {
      parts.push({
        inline_data: {
          mime_type: img.mimeType,
          data: img.data,
        },
      });
    }
    const textContent = String(m.text || "").trim();
    if (textContent) {
      parts.push({ text: textContent });
    } else if (img) {
      parts.push({ text: "Jelaskan isi gambar ini dengan jelas dan singkat." });
    } else {
      parts.push({ text: " " });
    }
    return {
      role: m.role === "user" ? "user" : "model",
      parts,
    };
  });

  const searchAttempts = useSearch ? [true, false] : [false];
  let lastErr = "Gemini gagal merespon.";

  for (const withSearch of searchAttempts) {
    for (const model of GEMINI_MODELS) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const payload = {
          system_instruction: {
            parts: [{ text: getSystemPrompt(mode, withSearch) }],
          },
          contents,
        };
        if (withSearch) {
          payload.tools = [{ google_search: {} }];
        }

        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          lastErr = data?.error?.message || `Gemini HTTP ${res.status}`;
          continue;
        }
        const candidate = data?.candidates?.[0];
        const reply = candidate?.content?.parts
          ?.map((p) => p.text || "")
          .join("");
        if (reply) {
          const sources = withSearch ? extractSources(candidate) : "";
          const markerMatch = reply.match(/\[IMAGE_PROMPT:[^\]]+\]\s*$/i);
          if (markerMatch && sources) {
            const cleanBody = reply.slice(0, markerMatch.index).trimEnd();
            return `${cleanBody}${sources}\n${markerMatch[0]}`;
          }
          return `${reply}${sources}`;
        }
      } catch (e) {
        lastErr = e.message || lastErr;
      }
    }
  }
  throw new Error(lastErr);
}

export default async function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-App-Version", APP_VERSION);
  res.setHeader("Cache-Control", "no-store");

  // GET hanya mengembalikan nomor versi aplikasi agar browser tahu kalau ada update baru
  if (req.method === "GET") {
    return res.status(200).json({ version: APP_VERSION });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  if (!isAllowedOrigin(req)) {
    return res.status(403).json({ error: "Akses ditolak." });
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return res.status(429).json({
      error: "Terlalu banyak pesan dalam 1 menit. Tunggu sebentar ya.",
    });
  }

  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

  if (!groqKey && !geminiKey) {
    return res.status(500).json({
      error: "GROQ_API_KEY atau GOOGLE_API_KEY belum dipasang di Environment Variables Vercel.",
    });
  }

  try {
    const rawBody = req.body || {};
    const mode = rawBody.mode === "super" ? "super" : "fast";
    const messages = sanitizeMessages(rawBody.messages);

    if (!messages) {
      return res.status(400).json({ error: "Format pesan tidak valid atau kosong." });
    }

    const hasImage = messages.some((m) => Boolean(m.imageData));
    const shouldSearch = mode === "super" || needsWebSearch(messages);

    const providers = hasImage
      ? [() => callGemini(messages, mode, geminiKey, false)]
      : shouldSearch
        ? [
            () => callGemini(messages, mode, geminiKey, true),
            () => callGroq(messages, mode, groqKey),
          ]
        : [
            () => callGroq(messages, mode, groqKey),
            () => callGemini(messages, mode, geminiKey, false),
          ];

    let lastErr = hasImage
      ? "Gagal membaca gambar. Pastikan GOOGLE_API_KEY aktif dan coba lagi sebentar."
      : "Server AI sedang sibuk.";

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
