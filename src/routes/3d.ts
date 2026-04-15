import { Hono } from "hono"
import { getUserId } from "../lib/supabase"
import { checkBalance, deduct, getCreditCost } from "../lib/credits"
import { getApiKeys, withApiFallback } from "../lib/apiFallback"

export const threeDRoutes = new Hono()

const TRIPO_KEYS = getApiKeys("TRIPO_API_KEY")
const HYPERREAL_KEYS = getApiKeys("HYPERREAL_API_KEY")
const TRIPO_BASE = "https://api.tripo3d.ai/v2/openapi"

// POST /v1/generate/3d/text
threeDRoutes.post("/text", async (c) => {
  const userId = getUserId(c)
  const { prompt, model_version, texture, provider } = await c.req.json()
  if (!prompt) return c.json({ error: "prompt is required" }, 400)

  const cost = await getCreditCost("image_to_3d")
  await checkBalance(userId, cost)

  try {
    let taskId: string

    if (provider === "hyperreal") {
      const result = await generateWithHyperreal(prompt, { art_style: "realistic" })
      const remaining = await deduct(userId, cost, "image_to_3d", { type: "text", prompt, provider: "hyperreal" })
      return c.json({ url: result.url, status: "completed", creditsCost: cost, creditsRemaining: remaining })
    }

    // Default: Tripo
    taskId = await withApiFallback(
      TRIPO_KEYS,
      async (apiKey) => {
        const payload: Record<string, any> = {
          type: "text_to_model",
          prompt: prompt.trim(),
          model_version: model_version || "v2.5-20250123",
        }
        if (texture !== undefined) payload.texture = texture

        const res = await fetch(`${TRIPO_BASE}/task`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
          body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error(`Tripo error: ${res.status}`)
        const data = await res.json() as any
        if (data.code !== 0) throw new Error(`Tripo error code: ${data.code}`)
        return data.data.task_id as string
      },
      () => true,
      1
    )

    const remaining = await deduct(userId, cost, "image_to_3d", { type: "text", prompt })
    return c.json({ taskId, status: "pending", creditsCost: cost, creditsRemaining: remaining })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "3D gen failed", status: "failed" }, 500)
  }
})

// POST /v1/generate/3d/image
threeDRoutes.post("/image", async (c) => {
  const userId = getUserId(c)
  const { image_url, image_urls, model_version, texture } = await c.req.json()
  if (!image_url && !image_urls?.length) return c.json({ error: "image_url or image_urls required" }, 400)

  const cost = await getCreditCost("image_to_3d")
  await checkBalance(userId, cost)

  try {
    const taskId = await withApiFallback(
      TRIPO_KEYS,
      async (apiKey) => {
        const isMulti = image_urls?.length > 1
        const payload: Record<string, any> = {
          type: isMulti ? "multi_view_to_model" : "image_to_model",
          model_version: model_version || "v2.5-20250123",
        }
        if (isMulti) {
          payload.files = image_urls.map((url: string) => ({ type: "jpg", url }))
        } else {
          payload.file = { type: "jpg", url: image_url || image_urls[0] }
        }
        if (texture !== undefined) payload.texture = texture

        const res = await fetch(`${TRIPO_BASE}/task`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
          body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error(`Tripo error: ${res.status}`)
        const data = await res.json() as any
        if (data.code !== 0) throw new Error(`Tripo error code: ${data.code}`)
        return data.data.task_id as string
      },
      () => true,
      1
    )

    const remaining = await deduct(userId, cost, "image_to_3d", { type: "image" })
    return c.json({ taskId, status: "pending", creditsCost: cost, creditsRemaining: remaining })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "3D gen failed", status: "failed" }, 500)
  }
})

// GET /v1/generate/3d/status/:taskId — polls Tripo task
threeDRoutes.get("/status/:taskId", async (c) => {
  const taskId = c.req.param("taskId")

  const data = await withApiFallback(
    TRIPO_KEYS,
    async (apiKey) => {
      const res = await fetch(`${TRIPO_BASE}/task/${taskId}`, {
        headers: { "Authorization": `Bearer ${apiKey}` },
      })
      if (!res.ok) throw new Error(`Poll failed: ${res.status}`)
      return await res.json() as any
    },
    () => true,
    1
  )

  const task = data.data
  let status = "pending"
  let url: string | undefined

  if (task.status === "running" || task.status === "queued") status = "processing"
  else if (task.status === "success") {
    status = "completed"
    url = task.output?.model?.url || task.result?.model?.url
  } else if (task.status === "failed") status = "failed"

  return c.json({
    taskId,
    status,
    progress: task.progress || 0,
    url,
    error: task.status === "failed" ? (task.error?.message || "Task failed") : undefined,
  })
})

async function generateWithHyperreal(prompt: string, options?: { art_style?: string }) {
  return await withApiFallback(
    HYPERREAL_KEYS,
    async (apiKey) => {
      const payload = {
        model: "meshy6-text-to-3d",
        input: {
          prompt: prompt.trim(),
          ...(options?.art_style && { art_style: options.art_style }),
        },
      }
      const res = await fetch("https://api.hypereal.cloud/api/v1/3d/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(`Hypereal 3D error: ${res.status}`)
      const data = await res.json() as any
      if (!data.success || !data.outputUrl) throw new Error("Hypereal 3D returned no model URL")
      return { url: data.outputUrl, format: "glb" }
    },
    () => true,
    1
  )
}
