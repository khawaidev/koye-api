import { Hono } from "hono"
import { getUserId } from "../lib/supabase"
import { getBalance, getUserSubscription } from "../lib/credits"

export const creditRoutes = new Hono()

// GET /v1/user/credits
creditRoutes.get("/credits", async (c) => {
  const userId = getUserId(c)
  const credits = await getBalance(userId)
  const sub = await getUserSubscription(userId).catch(() => null)

  // Get today's usage
  const { supabase } = await import("../lib/supabase")
  const features = ["image_generation", "image_to_3d", "auto_rig", "chat_message"]
  const usage = []

  for (const feature of features) {
    const { data } = await supabase.rpc("get_user_usage_today", {
      p_user_id: userId,
      p_feature_type: feature,
    })
    const limits: Record<string, number> = {
      image_generation: sub?.limits?.imageGenerationsPerDayKoye2dv2 ?? 3,
      image_to_3d: sub?.limits?.imageTo3dPerDay ?? 2,
      auto_rig: sub?.limits?.autoRigPerDay ?? 2,
      chat_message: sub?.limits?.chatMessagesPerDay ?? -1,
    }
    usage.push({
      feature: feature.replace(/_/g, " "),
      used: data || 0,
      limit: limits[feature] ?? -1,
    })
  }

  return c.json({
    credits,
    plan: sub?.plan_display_name ?? "Free",
    usage,
  })
})
