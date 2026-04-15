import { createClient } from "@supabase/supabase-js"

const url = process.env.SUPABASE_URL!
const key = process.env.SUPABASE_SERVICE_KEY!

export const supabase = createClient(url, key)

export function getUserId(c: any): string {
  const id = c.req.header("X-User-Id")
  if (!id) throw new Error("Missing X-User-Id header")
  return id
}
