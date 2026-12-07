import "dotenv/config";
import express from "express";
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

interface CachedTtsEntry {
  audioBase64: string;
  mimeType: string;
  voiceUsed: string;
  modelUsed: string;
}

const ttsCache = new Map<string, CachedTtsEntry>();

function hasValidApiKey(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key.length > 10 && key !== "MY_GEMINI_API_KEY");
}

// Dedicated module-scope TTS client using v1beta (required for speechMetadata & speechConfig)
const ttsAi = hasValidApiKey()
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    })
  : null;

async function synthesizeWithGemini(
  text: string,
  preferredVoice: string,
  style: string
): Promise<CachedTtsEntry> {
  if (!ttsAi) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const attempts: Array<{
    model: string;
    voice: string;
    useSpeechMetadata: boolean;
  }> = [
    { model: "gemini-3.8-flash-lite-tts", voice: preferredVoice, useSpeechMetadata: true },
    { model: "gemini-3.8-flash-lite-tts", voice: "Charon", useSpeechMetadata: true },
    { model: "gemini-3.8-flash-tts", voice: preferredVoice, useSpeechMetadata: true },
    { model: "gemini-2.5-flash-preview-tts", voice: preferredVoice, useSpeechMetadata: false },
    { model: "gemini-2.5-flash-preview-tts", voice: "Charon", useSpeechMetadata: false },
  ];

  // Deduplicate identical model+voice attempts
  const seen = new Set<string>();
  const uniqueAttempts = attempts.filter((a) => {
    const key = `${a.model}:${a.voice}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  let lastError: unknown = null;

  for (const attempt of uniqueAttempts) {
    try {
      const part: Record<string, unknown> = { text };
      if (attempt.useSpeechMetadata && style) {
        part.speechMetadata = { style };
      }

      const response = await ttsAi.models.generateContent({
        model: attempt.model,
        contents: [
          {
            role: "user",
            parts: [part as { text: string }],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: attempt.voice,
              },
            },
          },
        },
      });

      const inlineData =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData;

      if (inlineData?.data) {
        return {
          audioBase64: inlineData.data,
          mimeType: inlineData.mimeType || "audio/wav",
          voiceUsed: attempt.voice,
          modelUsed: attempt.model,
        };
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Gemini TTS synthesis failed across all fallback voices");
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      ttsAvailable: Boolean(ttsAi),
    });
  });

  app.post("/api/tts", async (req, res) => {
    try {
      const rawText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      const voiceName =
        typeof req.body?.voiceName === "string" && req.body.voiceName.trim()
          ? req.body.voiceName.trim()
          : "Sulafat";
      const style =
        typeof req.body?.style === "string" && req.body.style.trim()
          ? req.body.style.trim()
          : "Warm, articulate, unhurried documentary narrator with crystal-clear studio diction";

      if (!rawText) {
        res.status(400).json({ error: "Text is required for speech synthesis." });
        return;
      }

      if (rawText.length > 1200) {
        res.status(400).json({ error: "Text exceeds maximum allowed length." });
        return;
      }

      if (!ttsAi) {
        res.status(503).json({
          error: "Gemini API key not available on server; using browser voice fallback.",
          fallback: true,
        });
        return;
      }

      const cacheKey = `${voiceName}::${style}::${rawText}`;
      const cached = ttsCache.get(cacheKey);
      if (cached) {
        res.json(cached);
        return;
      }

      const result = await synthesizeWithGemini(rawText, voiceName, style);

      // Cap cache size cleanly at 120 segments
      if (ttsCache.size > 120) {
        const firstKey = ttsCache.keys().next().value;
        if (firstKey) ttsCache.delete(firstKey);
      }
      ttsCache.set(cacheKey, result);

      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to synthesize narration.";
      res.status(502).json({
        error: message,
        fallback: true,
      });
    }
  });

  app.post(
    "/api/convert-mp4",
    express.raw({ type: "*/*", limit: "250mb" }),
    async (req, res) => {
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length < 100) {
        res.status(400).json({ error: "Valid recorded video payload is required." });
        return;
      }

      const id = crypto.randomUUID();
      const tmpDir = os.tmpdir();
      const inputPath = path.join(tmpDir, `dfa-in-${id}.webm`);
      const outputPath = path.join(tmpDir, `dfa-out-${id}.mp4`);

      try {
        await fs.writeFile(inputPath, body);

        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-i",
            inputPath,
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "60",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-movflags",
            "+faststart",
            outputPath,
          ],
          { maxBuffer: 20 * 1024 * 1024 }
        );

        const mp4Buffer = await fs.readFile(outputPath);
        res.setHeader("Content-Type", "video/mp4");
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="dfa_3d_presentation.mp4"'
        );
        res.setHeader("Content-Length", String(mp4Buffer.length));
        res.send(mp4Buffer);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "FFmpeg MP4 conversion failed.";
        res.status(500).json({ error: message });
      } finally {
        await fs.unlink(inputPath).catch(() => {});
        await fs.unlink(outputPath).catch(() => {});
      }
    }
  );

  if (isProduction) {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Aurelia DFA Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
