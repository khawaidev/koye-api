import { Hono } from "hono"
import { getUserId } from "../lib/supabase"
import { checkBalance, deduct, getCreditCost } from "../lib/credits"
import { getApiKeys, withApiFallback } from "../lib/apiFallback"

export const videoRoutes = new Hono()

const RUNWAY_KEYS = getApiKeys("RUNWAYML_API_KEY")
const RUNWAY_BASE = "https://api.dev.runwayml.com/v1"
const RUNWAY_VERSION = "2024-11-06"

type VideoModel = "gen4.5" | "gen4_turbo" | "alpha4_turbo" | "gen3a_turbo" | "veo3.1" | "veo3.1_fast" | "veo3"

// POST /v1/generate/video
videoRoutes.post("/", async (c) => {
  const userId = getUserId(c)
  const {
    prompt, source_image_url, source_video_url,
    duration, resolution, model, with_audio,
  } = await c.req.json()
  if (!prompt) return c.json({ error: "prompt is required" }, 400)

  const cost = await getCreditCost("video")
  await checkBalance(userId, cost)

  const selectedModel: VideoModel = model || "gen4.5"
  const isI2V = !!source_image_url
  const isV2V = !!source_video_url

  try {
    const result = await withApiFallback(
      RUNWAY_KEYS,
      async (apiKey) => {
        const headers = {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
          "X-Runway-Version": RUNWAY_VERSION,
        }

        let endpoint: string
        let body: any

        if (isV2V) {
          endpoint = `${RUNWAY_BASE}/video_to_video`
          body = {
            model: "gen4_aleph",
            videoUri: source_video_url,
            promptText: prompt.trim(),
          }
        } else if (isI2V) {
          endpoint = `${RUNWAY_BASE}/image_to_video`
          body = {
            model: selectedModel,
            promptText: prompt.trim(),
            promptImage: source_image_url,
            ratio: resolution || "1280:720",
            duration: duration || 10,
            exploreAudio: with_audio ?? true,
          }
        } else {
          endpoint = `${RUNWAY_BASE}/text_to_video`
          body = {
            model: selectedModel,
            promptText: prompt.trim(),
            ratio: resolution || "1280:720",
            duration: duration || 10,
            exploreAudio: with_audio ?? true,
          }
        }

        const createRes = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        })

        if (!createRes.ok) {
          const err = await createRes.json().catch(() => ({}))
          throw new Error(`RunwayML error: ${createRes.status} - ${JSON.stringify(err)}`)
        }

        const { id: taskId } = await createRes.json() as any

        // Poll
        for (let i = 0; i < 120; i++) {
          await new Promise(r => setTimeout(r, 3000))
          const pollRes = await fetch(`${RUNWAY_BASE}/tasks/${taskId}`, { headers })
          if (!pollRes.ok) continue
          const data = await pollRes.json() as any
          if (data.status === "SUCCEEDED" && data.output?.[0]) return data.output[0]
          if (data.status === "FAILED") throw new Error(`RunwayML task failed: ${data.failure || "unknown"}`)
        }
        throw new Error("RunwayML video task timed out")
      },
      () => true,
      1
    )

    const remaining = await deduct(userId, cost, "video", { prompt, model: selectedModel })
    return c.json({
      url: result,
      status: "completed",
      creditsCost: cost,
      creditsRemaining: remaining,
    })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "Video generation failed", status: "failed" }, 500)
  }
})
