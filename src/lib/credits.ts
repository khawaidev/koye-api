import { supabase } from "./supabase"

export async function getBalance(userId: string): Promise<number> {
  const { data, error } = await supabase.rpc("get_user_credit_balance", {
    p_user_id: userId,
  })
  if (error) throw error
  return data || 0
}

export async function checkBalance(userId: string, required: number) {
  const balance = await getBalance(userId)
  if (balance < required) {
    throw Object.assign(new Error(`Insufficient credits. Need ${required}, have ${balance}.`), {
      status: 402,
      balance,
      required,
    })
  }
  return balance
}

export async function deduct(userId: string, amount: number, feature: string, meta: Record<string, any> = {}) {
  const { data, error } = await supabase.rpc("deduct_user_credits", {
    p_user_id: userId,
    p_credits_amount: amount,
    p_feature_type: feature,
    p_metadata: meta,
  })
  if (error) throw error
  return data || 0
}

export async function getCreditCost(feature: string, opts: Record<string, any> = {}): Promise<number> {
  let query = supabase.from("credit_costs").select("credits").eq("feature_type", feature)
  if (opts.sub_type) query = query.eq("sub_type", opts.sub_type)
  if (opts.resolution) query = query.eq("resolution", opts.resolution)

  const { data, error } = await query.limit(1).single()
  if (error) {
    console.warn(`[credits] Cost not found for ${feature}, defaulting to 1`)
    return 1
  }
  return data?.credits || 1
}

export async function getUserSubscription(userId: string) {
  const { data, error } = await supabase.rpc("get_user_subscription", { p_user_id: userId })
  if (error) throw error
  return data?.[0] ?? null
}
