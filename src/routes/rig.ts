import { Hono } from "hono"
import { getUserId } from "../lib/supabase"
import { checkBalance, deduct, getCreditCost } from "../lib/credits"
import { getApiKeys, withApiFallback } from "../lib/apiFallback"

export const rigRoutes = new Hono()

const TRIPO_KEYS = getApiKeys("TRIPO_API_KEY")
const TRIPO_BASE = "https://api.tripo3d.ai/v2/openapi"

// POST /v1/generate/3d/rig
rigRoutes.post("/", async (c) => {
  const userId = getUserId(c)
  const { model_url, rig_type } = await c.req.json()
  if (!model_url) return c.json({ error: "model_url is required" }, 400)

  const cost = await getCreditCost("auto_rig")
  await checkBalance(userId, cost)

  try {
    // Step 1: Import model
    const importTaskId = await withApiFallback(
      TRIPO_KEYS,
      async (apiKey) => {
        const res = await fetch(`${TRIPO_BASE}/task`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
          body: JSON.stringify({ type: "import_model", file: { type: "glb", url: model_url } }),
        })
        if (!res.ok) throw new Error(`Model import failed: ${res.status}`)
        const data = await res.json() as any
        if (data.code !== 0) throw new Error(`Import error: ${data.code}`)
        return data.data.task_id as string
      },
      () => true,
      1
    )

    // Wait for import
    let imported = false
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 2000))
      const pollData = await withApiFallback(
        TRIPO_KEYS,
        async (apiKey) => {
          const res = await fetch(`${TRIPO_BASE}/task/${importTaskId}`, {
            headers: { "Authorization": `Bearer ${apiKey}` },
          })
          return await res.json() as any
        },
        () => true,
        1
      )
      if (pollData.data?.status === "success") { imported = true; break }
      if (pollData.data?.status === "failed") return c.json({ error: "Model import failed", status: "failed" }, 500)
    }
    if (!imported) return c.json({ error: "Model import timed out", status: "failed" }, 500)

    // Step 2: Rig
    const rigTaskId = await withApiFallback(
      TRIPO_KEYS,
      async (apiKey) => {
        const res = await fetch(`${TRIPO_BASE}/task`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
          body: JSON.stringify({
            type: "animate_rig",
            original_model_task_id: importTaskId,
            out_format: "glb",
            rig_type: rig_type || "biped",
          }),
        })
        if (!res.ok) throw new Error(`Rigging failed: ${res.status}`)
        const data = await res.json() as any
        if (data.code !== 0) throw new Error(`Rig error: ${data.code}`)
        return data.data.task_id as string
      },
      () => true,
      1
    )

    const remaining = await deduct(userId, cost, "auto_rig", { model_url, rig_type })
    return c.json({ taskId: rigTaskId, status: "pending", creditsCost: cost, creditsRemaining: remaining })
  } catch (err: any) {
    if (err.status === 402) return c.json({ error: err.message, status: "failed" }, 402)
    return c.json({ error: err.message || "Rigging failed", status: "failed" }, 500)
  }
})
