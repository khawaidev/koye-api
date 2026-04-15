import { Hono } from "hono"
import { getUserId } from "../lib/supabase"
import { checkBalance, deduct, getCreditCost } from "../lib/credits"
import { getApiKeys, withApiFallback } from "../lib/apiFallback"

export const imageRoutes = new Hono()

const HYPERREAL_KEYS = getApiKeys("HYPERREAL_API_KEY")
const RUNWAY_KEYS = getApiKeys("RUNWAYML_API_KEY")

type ImageModel = "gpt-4o-image" | "nano-banana-t2i" | "gen4_image_turbo" | "gen4_image"

interface ImageGenResult {
  url: string
  creditsUsed?: number
}

// POST /v1/generate/image
imageRoutes.post("/", async (c) => {
  const userId = getUserId(c)
  const { prompt, style, resolution, model, source_image_url } = await c.req.json()
  if (!prompt) return c.json({ error: "prompt is required" }, 400)

  const cost = await getCreditCost("image_generation")
  await checkBalance(userId, cost)

  const fullPrompt = [prompt, style].filter(Boolean).join(", ")
  const selectedModel: ImageModel = model || "gpt-4o-image"

  try {
    let url: string

    if (selectedModel === "gen4_image_turbo" || selectedModel === "gen4_image") {
      url = await generateWithRunway(fullPrompt, selectedModel, resolution, source_image_url)
    } else {
      url = await generateWithHyperreal(fullPrompt, selectedModel, resolution)
    }

    const remaining = await deduct(userId, cost, "image_generation", { prompt: fullPrompt, model: selectedModel })

    return c.json({
      url,
      status: "completed",
      creditsCost: cost,
      creditsRemaining: remaining,
    })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "Image generation failed", status: "failed" }, 500)
  }
})

async function generateWithHyperreal(prompt: string, model: string, resolution?: string): Promise<string> {
  const modelsToTry = model === "gpt-4o-image"
    ? ["gpt-4o-image", "nano-banana-t2i"] as const
    : ["nano-banana-t2i", "gpt-4o-image"] as const

  let lastError: any = null

  for (const modelSlug of modelsToTry) {
    try {
      return await withApiFallback(
        HYPERREAL_KEYS,
        async (apiKey) => {
          const payload: Record<string, any> = { prompt: prompt.trim() }

          if (modelSlug === "gpt-4o-image") {
            payload.model = "gpt-4o-image"
            payload.size = resolution || "1024x1024"
          } else {
            payload.model = "nano-banana-t2i"
            if (resolution) payload.aspect_ratio = resolution
          }

          const response = await fetch("https://api.hypereal.tech/v1/images/generate", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
            body: JSON.stringify(payload),
          })

          if (!response.ok) {
            const errorText = await response.text().catch(() => response.statusText)
            throw new Error(`Hyperreal API error: ${response.status} - ${errorText}`)
          }

          const data = await response.json() as any
          if (!data.data?.[0]?.url) throw new Error("Hyperreal returned no image URL")
          return data.data[0].url
        },
        () => true,
        1
      )
    } catch (error: any) {
      lastError = error
      const msg = error.message || ""
      if (msg.includes("500") || msg.includes("402") || msg.includes("insufficient")) continue
      throw error
    }
  }
  throw lastError || new Error("All Hyperreal image models failed")
}

async function generateWithRunway(prompt: string, model: string, resolution?: string, sourceImageUrl?: string): Promise<string> {
  const isI2I = !!sourceImageUrl

  return await withApiFallback(
    RUNWAY_KEYS,
    async (apiKey) => {
      const body: any = {
        model,
        promptText: prompt.trim(),
        ratio: resolution || "1024:1024",
      }
      if (isI2I && sourceImageUrl) {
        body.referenceImages = [{ uri: sourceImageUrl, useType: "subject" }]
        body.promptText = `@subject ${prompt.trim()}`
      }

      const res = await fetch("https://api.dev.runwayml.com/v1/text_to_image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
          "X-Runway-Version": "2024-11-06",
        },
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(`RunwayML error: ${res.status} - ${JSON.stringify(err)}`)
      }

      const { id: taskId } = await res.json() as any

      // Poll for result
      for (let i = 0; i < 120; i++) {
        await new Promise(r => setTimeout(r, 3000))
        const pollRes = await fetch(`https://api.dev.runwayml.com/v1/tasks/${taskId}`, {
          headers: {
            "Authorization": `Bearer ${apiKey}`,
            "X-Runway-Version": "2024-11-06",
          },
        })
        if (!pollRes.ok) continue
        const data = await pollRes.json() as any
        if (data.status === "SUCCEEDED" && data.output?.[0]) return data.output[0]
        if (data.status === "FAILED") throw new Error(`RunwayML task failed: ${data.failure || "unknown"}`)
      }
      throw new Error("RunwayML task timed out")
    },
    () => true,
    1
  )
}
