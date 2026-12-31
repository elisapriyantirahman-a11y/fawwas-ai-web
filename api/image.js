// Serverless API endpoint untuk membuat gambar di Vercel (Baiti)
// Otomatis pakai Cloudflare Workers AI (FLUX.1 Schnell) jika CF_ACCOUNT_ID & CF_API_TOKEN dipasang,
// dan otomatis fallback ke Pollinations.ai (gratis tanpa API key).

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  const { prompt } = req.body || {};
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt) {
    return res.status(400).json({ error: "Deskripsi gambar tidak boleh kosong." });
  }

  const cfAccount = process.env.CF_ACCOUNT_ID;
  const cfToken = process.env.CF_API_TOKEN;

  // 1. Coba Cloudflare Workers AI dulu (jika token dipasang di Vercel)
  if (cfAccount && cfToken) {
    try {
      const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
      const cfRes = await fetch(cfUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt: cleanPrompt, num_steps: 4 }),
      });

      if (cfRes.ok) {
        const cfData = await cfRes.json();
        const b64 = cfData?.result?.image;
        if (b64) {
          return res.status(200).json({
            imageUrl: `data:image/png;base64,${b64}`,
            source: "Baiti Studio",
          });
        }
      }
    } catch (_) {
      // Lanjut fallback ke Pollinations jika Cloudflare gagal
    }
  }

  // 2. Fallback gratis tanpa API key (Pollinations.ai)
  try {
    const seed = Math.floor(Math.random() * 1000000);
    const encoded = encodeURIComponent(cleanPrompt);
    const pollUrl = `https://image.pollinations.ai/prompt/${encoded}?width=768&height=768&seed=${seed}&nologo=true`;
    return res.status(200).json({
      imageUrl: pollUrl,
      source: "Baiti Studio",
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Gagal membuat gambar." });
  }
}
