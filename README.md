# Fawwas AI

Website AI chat sederhana buatan sendiri menggunakan **Gemini (`gemini-3.8-flash`)** — 100% bersih tanpa tulisan NextChat.

## Isi Folder
- `index.html` → Tampilan website **Fawwas AI** (riwayat chat otomatis tersimpan di browser).
- `api/chat.js` → Penghubung aman ke **Gemini API** (`gemini-3.8-flash`) lengkap dengan `SYSTEM_PROMPT` nama & kepribadian Fawwas AI.
- `vercel.json` → Pengaturan jalur (*routing*) agar siap langsung di-deploy ke **Vercel**.

## Cara Membuka di VS Code
1. Ekstrak file `fawwas-ai.zip`.
2. Buka **VS Code** → klik **File → Open Folder...** → pilih folder `fawwas-ai`.
3. Kamu bebas mengganti nama, warna, atau teks `SYSTEM_PROMPT` di dalam `index.html` dan `api/chat.js`.

## Cara Deploy ke Vercel
1. Buat repository baru di **GitHub** (misalnya `fawwas-ai-web`), lalu upload ke-3 file & folder ini (`index.html`, `vercel.json`, dan folder `api/chat.js`).
2. Buka **Vercel** → klik **Add New... → Project** → pilih repository `fawwas-ai-web` → klik **Import**.
3. Di bagian **Environment Variables**, tambahkan:
   - **Key:** `GOOGLE_API_KEY`
   - **Value:** *(tempel API key dari Google AI Studio)*
4. Klik **Deploy**!
5. Setelah hijau (**Ready**), kamu bisa pasang domain **`fawwas-ai.vercel.app`** di menu **Domains** proyek barumu (hapus dulu domain itu dari proyek NextChat lama kalau mau dipindah).
