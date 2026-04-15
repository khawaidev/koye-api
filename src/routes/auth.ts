import { Hono } from "hono"
import { supabase, getUserId } from "../lib/supabase"
import { getBalance, getUserSubscription } from "../lib/credits"

export const authRoutes = new Hono()

// POST /v1/auth/token — validate token and return user info
authRoutes.post("/token", async (c) => {
  const { token } = await c.req.json()
  if (!token) return c.json({ error: "Token is required" }, 400)

  const { data, error } = await supabase.auth.getUser(token)
  if (error || !data.user) {
    return c.json({ error: "Invalid or expired token" }, 401)
  }

  const user = data.user
  const sub = await getUserSubscription(user.id).catch(() => null)
  const credits = await getBalance(user.id).catch(() => 0)

  return c.json({
    id: user.id,
    email: user.email,
    plan: sub?.plan_display_name ?? "Free",
    credits,
    expiresAt: sub?.expires_at ?? null,
  })
})
