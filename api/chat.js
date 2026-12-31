// Serverless API endpoint untuk Vercel
// 3 Model: Zynta (fast), Zynta Super (OpenRouter DeepSeek), Zynta Ultra (Gemini + Web Search)
// Mendukung 4 level usaha berpikir (low, medium, high, xhigh), kunci OWNER_KEY di server untuk Ultra High/Extra High,
// tanggal otomatis (WIB), kirim foto/screenshot (Gemini Vision), serta pengamanan dasar.

import crypto from "node:crypto";

const GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
];

const OPENROUTER_DEEPSEEK_MODELS = [
  "deepseek/deepseek-v4-flash:free",
  "deepseek/deepseek-r1-0528:free",
  "deepseek/deepseek-chat-v3-0324:free",
];

const GEMINI_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
];

// Versi aplikasi (naikkan angka ini setiap kali merilis update baru agar browser pengunjung auto-refresh)
const APP_VERSION = "2026-12-31.6";

// Pengaturan keamanan & batas pemakaian
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 menit
const RATE_LIMIT_MAX_REQ = 12; // maks 12 pesan per IP per menit
const MAX_MESSAGES = 20; // maks 20 pesan riwayat terakhir
const MAX_TEXT_LENGTH = 4000; // maks 4.000 karakter per pesan
const MAX_IMAGE_CHARS = 3_000_000; // maks ~2.2 MB gambar base64
const ALLOWED_ROLES = new Set(["user", "assistant", "model"]);
const ALLOWED_MODES = new Set(["fast", "super", "ultra"]);
const ALLOWED_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);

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

function isValidOwnerKey(providedKey, serverKey) {
  if (!serverKey || typeof serverKey !== "string" || !serverKey.trim()) return false;
  if (!providedKey || typeof providedKey !== "string") return false;
  const a = Buffer.from(providedKey.trim(), "utf8");
  const b = Buffer.from(serverKey.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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
    return (
      new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Jakarta",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date()) + " WIB"
    );
  } catch {
    return new Date().toISOString();
  }
}

function needsWebSearch(messages) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const text = String(lastUser?.text || "").toLowerCase();
  if (!text) return false;
  return /\b(terbaru|terkini|hari ini|sekarang|saat ini|minggu ini|bulan ini|tahun ini|kemarin|besok|berita|news|update|cuaca|kurs|harga|saham|crypto|skor|score|hasil pertandingan|jadwal|kapan|viral|trending|cari di web|cari di google|google|cek fakta|siapa pemenang|siapa juara|2025|2026|2027|2028)\b/.test(
    text
  );
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

async function fetchLiveNewsContext(messages) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const rawQuery = String(lastUser?.text || "").trim();
  const isGenericNews = /^(ada )?(berita|news|info)( terbaru| terkini| hari ini| sekarang)?\??$/i.test(rawQuery);
  const rssUrl = isGenericNews || !rawQuery
    ? "https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id"
    : `https://news.google.com/rss/search?q=${encodeURIComponent(rawQuery.slice(0, 100))}&hl=id&gl=ID&ceid=ID:id`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(rssUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { contextText: "", sourcesMd: "" };

    const xml = await res.text();
    const itemMatches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 5);
    if (itemMatches.length === 0) return { contextText: "", sourcesMd: "" };

    const lines = [];
    const links = [];
    for (const m of itemMatches) {
      const block = m[1];
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
      const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      const title = decodeXmlEntities(titleMatch?.[1]).replace(/[\[\]"'<>]/g, "").trim();
      const link = decodeXmlEntities(linkMatch?.[1]);
      const pubDate = decodeXmlEntities(dateMatch?.[1]);
      if (title && /^https?:\/\//i.test(link)) {
        lines.push(`- ${title}${pubDate ? ` (${pubDate})` : ""}`);
        links.push(`- [${title}](${link})`);
      }
    }

    if (lines.length === 0) return { contextText: "", sourcesMd: "" };
    return {
      contextText: `Hasil berita/web terbaru saat ini:\n${lines.join("\n")}\nGunakan data di atas untuk menjawab pertanyaan pengguna secara akurat dan terbaru.`,
      sourcesMd: `\n\n**Sumber Web:**\n${links.join("\n")}`,
    };
  } catch {
    return { contextText: "", sourcesMd: "" };
  }
}

function getModeDisplayName(mode) {
  if (mode === "ultra") return "Zynta Ultra";
  if (mode === "super") return "Zynta Super";
  return "Zynta";
}

function getEffortHint(effort) {
  if (effort === "xhigh") {
    return "Level Extra High: lakukan analisis yang sangat mendalam, teliti, cek ulang logika & potensi kesalahan, lalu sajikan jawaban lengkap namun tetap rapi.";
  }
  if (effort === "high") {
    return "Level High: berikan penjelasan yang mendalam, terstruktur rapi, lengkap dengan alasan atau langkah yang jelas.";
  }
  if (effort === "medium") {
    return "Level Medium: seimbangkan kecepatan dan kedalaman jawaban agar jelas, praktis, dan mudah diikuti.";
  }
  return "Level Biasa: jawab ringkas, cepat, ramah, dan langsung ke inti.";
}

function getSystemPrompt(mode, effort = "medium", searchEnabled = false, liveNewsContext = "") {
  const modeName = getModeDisplayName(mode);
  const effortHint = getEffortHint(effort);
  let searchHint;
  if (liveNewsContext) {
    searchHint = liveNewsContext;
  } else if (searchEnabled) {
    searchHint = "Kamu memiliki akses pencarian web langsung. Jika pertanyaan membutuhkan informasi terbaru, berita, harga, jadwal, fakta terkini, atau hal setelah masa pelatihanmu, gunakan pencarian web untuk mendapatkan jawaban yang akurat dan terbaru.";
  } else if (mode === "ultra") {
    searchHint = "Pengguna SUDAH berada di mode 🚀 Zynta Ultra, tetapi layanan pencarian web sedang tidak merespons atau mencapai batas kuota saat ini. Jangan pernah menyuruh pengguna pindah ke Zynta Ultra. Jelaskan dengan jujur bahwa pencarian web sedang sibuk sementara, lalu bantu semampumu berdasarkan pengetahuanmu.";
  } else {
    searchHint = "Jika pengguna menanyakan berita/info real-time terbaru yang belum kamu tahu pasti, arahkan pengguna dengan ramah untuk memakai mode \"🚀 Zynta Ultra\" yang terhubung dengan pencarian web langsung.";
  }

  return `Namamu adalah ${modeName}, asisten pintar buatan Farras Alfatih Hamizan.
Waktu saat ini: ${getCurrentDateWIB()}.
${effortHint}
${searchHint}
Jawablah selalu dalam bahasa yang sama dengan pengguna (default: bahasa Indonesia yang ramah, santai, dan sopan).
Gunakan format Markdown yang rapi (termasuk tabel, daftar, dan blok kode bila membantu).
Jika ditanya siapa pengarang, pembuat, pencipta, pengembang, penulis, pemilik, atau siapa yang membuatmu (dalam bentuk pertanyaan apa pun), selalu jawab dengan tegas bahwa pengarang dan pembuatmu adalah Farras Alfatih Hamizan.
Jangan menyebut nama penyedia API atau nama model internal seperti Groq, Gemini, DeepSeek, OpenRouter, OpenAI, atau Qwen sebagai identitasmu.
Jika pengguna meminta dibuatkan, digambarkan, atau didesainkan sebuah gambar/ilustrasi/foto, jawab dengan ramah bahwa kamu siap membuatnya dan arahkan pengguna untuk menekan tombol "🎨 Buat Gambar Sekarang" di bawah pesan ini (atau menu 🎨 Gambar di bagian atas), lalu WAJIB akhiri jawabanmu di baris paling terakhir dengan format persis:
[IMAGE_PROMPT: deskripsi gambar singkat dan jelas dalam bahasa Inggris]

Catatan update terbaru Zynta (versi ${APP_VERSION}) — gunakan info ini jika pengguna bertanya "update apa yang baru?", "fitur baru apa?", atau "tadi abis diubah apa?":
0. Rebranding resmi menjadi **Zynta.Ai** lengkap dengan logo kristal baru dan tombol **📲 Jadiin App** (PWA) agar bisa dipasang langsung di HP/laptop seperti aplikasi.
1. Hadir 3 model utama: ⚡ Zynta (cepat), 🧠 Zynta Super (penalaran kuat untuk tugas menengah–berat), dan 🚀 Zynta Ultra (paling canggih + pencarian web real-time).
2. Slider 4 level baru di kotak ketik: Biasa, Medium, High, dan Extra High.
3. Mode Zynta Super bebas dipakai sampai Extra High, sedangkan level High & Extra High pada Zynta Ultra dikunci dengan akses khusus pemilik (Farras Alfatih Hamizan).
4. Keamanan diperkuat: proteksi XSS pada tautan/tanda kutip, batas 12 pesan/menit per IP, cek Origin, validasi riwayat chat & kunci pemilik di server, serta header keamanan situs.
5. Pembaruan otomatis (auto-refresh) agar pengunjung langsung mendapat versi terbaru tanpa refresh manual.
6. Pencarian web real-time, tanggal/jam otomatis (WIB), kirim foto/screenshot (Ctrl + V), dan tombol pintas "🎨 Buat Gambar Sekarang".`;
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

async function callGroq(messages, mode, effort, groqKey, liveNews = { contextText: "", sourcesMd: "" }) {
  if (!groqKey) throw new Error("GROQ_API_KEY belum dipasang.");
  const groqMessages = [
    { role: "system", content: getSystemPrompt(mode, effort, false, liveNews.contextText) },
    ...messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: String(m.text || (m.imageData ? "[Pengguna mengirim gambar]" : "")),
    })),
  ];

  const temperature = effort === "xhigh" ? 0.35 : effort === "high" ? 0.45 : effort === "medium" ? 0.6 : 0.7;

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
          temperature,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        lastErr = data?.error?.message || `Groq HTTP ${res.status}`;
        continue;
      }
      const reply = data?.choices?.[0]?.message?.content;
      if (reply) return appendSourcesSafely(reply, liveNews.sourcesMd);
    } catch (e) {
      lastErr = e.message || lastErr;
    }
  }
  throw new Error(lastErr);
}

function appendSourcesSafely(reply, sourcesMd) {
  if (!sourcesMd) return reply;
  const markerMatch = reply.match(/\[IMAGE_PROMPT:[^\]]+\]\s*$/i);
  if (markerMatch) {
    const cleanBody = reply.slice(0, markerMatch.index).trimEnd();
    return `${cleanBody}${sourcesMd}\n${markerMatch[0]}`;
  }
  return `${reply}${sourcesMd}`;
}

async function callOpenRouterDeepSeek(messages, mode, effort, openrouterKey, req, liveNews = { contextText: "", sourcesMd: "" }) {
  if (!openrouterKey) throw new Error("OPENROUTER_API_KEY belum dipasang.");
  const orMessages = [
    { role: "system", content: getSystemPrompt(mode, effort, false, liveNews.contextText) },
    ...messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: String(m.text || (m.imageData ? "[Pengguna mengirim gambar]" : "")),
    })),
  ];

  const host = req.headers?.["x-forwarded-host"] || req.headers?.host || "";
  const referer = host ? `https://${host}` : "https://baiti-ai-app.vercel.app";
  const temperature = effort === "xhigh" ? 0.35 : effort === "high" ? 0.45 : effort === "medium" ? 0.55 : 0.7;
  const maxTokens = effort === "xhigh" ? 4096 : effort === "high" ? 2800 : effort === "medium" ? 1800 : 1200;

  // Coba dengan parameter reasoning effort dulu, lalu ulangi tanpa reasoning bila model tidak mendukung field itu
  const withReasoningOptions = effort === "low" ? [false] : [true, false];
  let lastErr = "OpenRouter DeepSeek gagal merespon.";

  for (const useReasoning of withReasoningOptions) {
    for (const model of OPENROUTER_DEEPSEEK_MODELS) {
      try {
        const body = {
          model,
          messages: orMessages,
          temperature,
          max_tokens: maxTokens,
        };
        if (useReasoning) {
          body.reasoning = { effort: effort === "xhigh" ? "xhigh" : effort === "high" ? "high" : "medium" };
        }

        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${openrouterKey}`,
            "HTTP-Referer": referer,
            "X-Title": "Zynta",
          },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) {
          lastErr = data?.error?.message || `OpenRouter HTTP ${res.status}`;
          continue;
        }
        const reply = data?.choices?.[0]?.message?.content;
        if (reply) return appendSourcesSafely(reply, liveNews.sourcesMd);
      } catch (e) {
        lastErr = e.message || lastErr;
      }
    }
  }
  throw new Error(lastErr);
}

async function callGemini(messages, mode, effort, geminiKey, useSearch = false, liveNews = { contextText: "", sourcesMd: "" }) {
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

  const maxOutputTokens = effort === "xhigh" ? 4096 : effort === "high" ? 2800 : effort === "medium" ? 1800 : 1200;
  const temperature = effort === "xhigh" ? 0.35 : effort === "high" ? 0.45 : effort === "medium" ? 0.6 : 0.7;

  const searchAttempts = useSearch ? [true, false] : [false];
  let lastErr = "Gemini gagal merespon.";

  for (const withSearch of searchAttempts) {
    for (const model of GEMINI_MODELS) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const payload = {
          system_instruction: {
            parts: [{ text: getSystemPrompt(mode, effort, withSearch, withSearch ? "" : liveNews.contextText) }],
          },
          contents,
          generationConfig: {
            temperature,
            maxOutputTokens,
          },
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
        const reply = candidate?.content?.parts?.map((p) => p.text || "").join("");
        if (reply) {
          const sources = withSearch ? extractSources(candidate) : liveNews.sourcesMd;
          return appendSourcesSafely(reply, sources);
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

  const ownerSecret = process.env.OWNER_KEY || "";
  const rawBody = req.body || {};

  // Cek kunci perangkat pemilik (untuk tombol buka kunci 🔒 di Zynta Ultra)
  if (rawBody.action === "verify_owner") {
    if (!ownerSecret.trim()) {
      return res.status(503).json({
        ok: false,
        error: "OWNER_KEY belum dipasang di Environment Variables Vercel.",
      });
    }
    const provided = req.headers?.["x-owner-key"] || rawBody.ownerKey || "";
    const ok = isValidOwnerKey(provided, ownerSecret);
    if (!ok) {
      return res.status(403).json({
        ok: false,
        error: "Kode akses tidak cocok.",
      });
    }
    return res.status(200).json({ ok: true });
  }

  const groqKey = process.env.GROQ_API_KEY;
  const openrouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

  if (!groqKey && !openrouterKey && !geminiKey) {
    return res.status(500).json({
      error: "API key belum dipasang di Environment Variables Vercel.",
    });
  }

  try {
    const mode = ALLOWED_MODES.has(rawBody.mode) ? rawBody.mode : "fast";
    const effort = ALLOWED_EFFORTS.has(rawBody.effort) ? rawBody.effort : "medium";

    // Kunci server-side untuk Zynta Ultra level High & Extra High
    if (mode === "ultra" && (effort === "high" || effort === "xhigh")) {
      const provided = req.headers?.["x-owner-key"] || "";
      if (!isValidOwnerKey(provided, ownerSecret)) {
        return res.status(403).json({
          error: "Level High & Extra High pada Zynta Ultra khusus Farras Alfatih Hamizan.",
          code: "OWNER_REQUIRED",
        });
      }
    }

    const messages = sanitizeMessages(rawBody.messages);
    if (!messages) {
      return res.status(400).json({ error: "Format pesan tidak valid atau kosong." });
    }

    const hasImage = messages.some((m) => Boolean(m.imageData));
    const shouldSearch = !hasImage && (mode === "ultra" || needsWebSearch(messages));
    const liveNews = shouldSearch
      ? await fetchLiveNewsContext(messages)
      : { contextText: "", sourcesMd: "" };

    let providers;
    if (hasImage) {
      providers = [() => callGemini(messages, mode, effort, geminiKey, false, liveNews)];
    } else if (mode === "ultra") {
      providers = [
        () => callGemini(messages, mode, effort, geminiKey, true, liveNews),
        () => callOpenRouterDeepSeek(messages, mode, effort, openrouterKey, req, liveNews),
        () => callGroq(messages, mode, effort, groqKey, liveNews),
      ];
    } else if (mode === "super") {
      providers = [
        () => callOpenRouterDeepSeek(messages, mode, effort, openrouterKey, req, liveNews),
        () => callGroq(messages, mode, effort, groqKey, liveNews),
        () => callGemini(messages, mode, effort, geminiKey, false, liveNews),
      ];
    } else if (shouldSearch) {
      providers = [
        () => callGemini(messages, mode, effort, geminiKey, true, liveNews),
        () => callOpenRouterDeepSeek(messages, mode, effort, openrouterKey, req, liveNews),
        () => callGroq(messages, mode, effort, groqKey, liveNews),
      ];
    } else {
      providers = [
        () => callGroq(messages, mode, effort, groqKey, liveNews),
        () => callOpenRouterDeepSeek(messages, mode, effort, openrouterKey, req, liveNews),
        () => callGemini(messages, mode, effort, geminiKey, false, liveNews),
      ];
    }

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
