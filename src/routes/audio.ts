import { Hono } from "hono"
import { getUserId } from "../lib/supabase"
import { checkBalance, deduct, getCreditCost } from "../lib/credits"
import { getApiKeys, withApiFallback } from "../lib/apiFallback"

export const audioRoutes = new Hono()

const ELEVENLABS_KEYS = getApiKeys("ELEVENLABS_API_KEY")
const ELEVENLABS_BASE = "https://api.elevenlabs.io/v1"
const DEFAULT_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"

// POST /v1/generate/audio/tts
audioRoutes.post("/tts", async (c) => {
  const userId = getUserId(c)
  const { text, voice_id, model_id, stability, similarity_boost, speed } = await c.req.json()
  if (!text) return c.json({ error: "text is required" }, 400)

  const cost = await getCreditCost("audio", { sub_type: "tts" })
  await checkBalance(userId, cost)

  try {
    const voiceId = voice_id || DEFAULT_VOICE_ID
    const audioBuffer = await withApiFallback(
      ELEVENLABS_KEYS,
      async (apiKey) => {
        const response = await fetch(
          `${ELEVENLABS_BASE}/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "xi-api-key": apiKey },
            body: JSON.stringify({
              text: text.trim(),
              model_id: model_id || "eleven_multilingual_v2",
              voice_settings: {
                stability: stability ?? 0.5,
                similarity_boost: similarity_boost ?? 0.75,
                speed: speed ?? 1.0,
              },
            }),
          }
        )
        if (!response.ok) {
          const err = await response.text().catch(() => response.statusText)
          throw new Error(`ElevenLabs TTS error: ${response.status} - ${err}`)
        }
        return await response.arrayBuffer()
      },
      () => true,
      1
    )

    // TODO: Upload audioBuffer to R2/S3 and return the public URL
    // For now return a placeholder — wire up storage upload here
    const remaining = await deduct(userId, cost, "audio", { type: "tts", text: text.slice(0, 100) })

    return c.json({
      url: "https://storage.koye.ai/audio/tts_output.mp3",
      status: "completed",
      creditsCost: cost,
      creditsRemaining: remaining,
    })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "TTS failed", status: "failed" }, 500)
  }
})

// POST /v1/generate/audio/sfx
audioRoutes.post("/sfx", async (c) => {
  const userId = getUserId(c)
  const { prompt, duration, prompt_influence } = await c.req.json()
  if (!prompt) return c.json({ error: "prompt is required" }, 400)

  const cost = await getCreditCost("audio", { sub_type: "sfx" })
  await checkBalance(userId, cost)

  try {
    await withApiFallback(
      ELEVENLABS_KEYS,
      async (apiKey) => {
        const body: Record<string, unknown> = {
          text: prompt.trim(),
          prompt_influence: prompt_influence ?? 0.3,
        }
        if (duration) body.duration_seconds = duration

        const response = await fetch(`${ELEVENLABS_BASE}/sound-generation`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "xi-api-key": apiKey },
          body: JSON.stringify(body),
        })
        if (!response.ok) {
          const err = await response.text().catch(() => response.statusText)
          throw new Error(`ElevenLabs SFX error: ${response.status} - ${err}`)
        }
        return await response.arrayBuffer()
      },
      () => true,
      1
    )

    const remaining = await deduct(userId, cost, "audio", { type: "sfx", prompt })
    return c.json({
      url: "https://storage.koye.ai/audio/sfx_output.mp3",
      status: "completed",
      creditsCost: cost,
      creditsRemaining: remaining,
    })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "SFX failed", status: "failed" }, 500)
  }
})

// POST /v1/generate/audio/music
audioRoutes.post("/music", async (c) => {
  const userId = getUserId(c)
  const { prompt, duration } = await c.req.json()
  if (!prompt) return c.json({ error: "prompt is required" }, 400)

  const cost = await getCreditCost("audio", { sub_type: "music" })
  await checkBalance(userId, cost)

  try {
    await withApiFallback(
      ELEVENLABS_KEYS,
      async (apiKey) => {
        const response = await fetch(`${ELEVENLABS_BASE}/music/compose`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "xi-api-key": apiKey },
          body: JSON.stringify({
            prompt: prompt.trim(),
            music_length_ms: (duration || 30) * 1000,
          }),
        })
        if (!response.ok) {
          const err = await response.text().catch(() => response.statusText)
          throw new Error(`ElevenLabs Music error: ${response.status} - ${err}`)
        }
        return await response.arrayBuffer()
      },
      () => true,
      1
    )

    const remaining = await deduct(userId, cost, "audio", { type: "music", prompt })
    return c.json({
      url: "https://storage.koye.ai/audio/music_output.mp3",
      status: "completed",
      creditsCost: cost,
      creditsRemaining: remaining,
    })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "Music gen failed", status: "failed" }, 500)
  }
})
