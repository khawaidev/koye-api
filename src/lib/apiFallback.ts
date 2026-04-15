/**
 * Multi-key API fallback for the Koye backend.
 * Same pattern as the web app: KEY, KEY1, KEY2, KEY3...
 * Server-side version uses process.env instead of import.meta.env.
 */

export function getApiKeys(baseKeyName: string, maxFallbacks = 10): string[] {
  const keys: string[] = []
  const primary = process.env[baseKeyName] || ""
  if (primary) keys.push(primary)
  for (let i = 1; i <= maxFallbacks; i++) {
    const k = process.env[`${baseKeyName}${i}`] || ""
    if (k) keys.push(k)
  }
  return keys.filter(k => k.trim() !== "")
}

export function getPairedApiKeys(
  baseKeyName1: string,
  baseKeyName2: string,
  maxFallbacks = 10
): Array<{ key1: string; key2: string }> {
  const pairs: Array<{ key1: string; key2: string }> = []
  const pk1 = process.env[baseKeyName1] || ""
  const pk2 = process.env[baseKeyName2] || ""
  if (pk1 && pk2) pairs.push({ key1: pk1, key2: pk2 })
  for (let i = 1; i <= maxFallbacks; i++) {
    const k1 = process.env[`${baseKeyName1}${i}`] || ""
    const k2 = process.env[`${baseKeyName2}${i}`] || ""
    if (k1 && k2) pairs.push({ key1: k1, key2: k2 })
  }
  return pairs.filter(p => p.key1.trim() !== "" && p.key2.trim() !== "")
}

function shouldFallbackToNextKey(error: any): boolean {
  if (!error) return false
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase()
  const retryable = [
    "401", "402", "403", "429", "503",
    "unauthorized", "forbidden", "payment required",
    "insufficient_credits", "insufficient credits",
    "quota", "rate limit", "overloaded", "try again later",
    "invalid api key", "authentication", "invalid key",
  ]
  return retryable.some(k => msg.includes(k))
}

export async function withApiFallback<T>(
  keys: string[],
  apiCall: (key: string) => Promise<T>,
  errorHandler?: (error: any) => boolean,
  maxRetries = 3,
  retryDelay = 1000
): Promise<T> {
  if (keys.length === 0) throw new Error("No API keys provided")
  let lastError: any = null

  for (let i = 0; i < keys.length; i++) {
    for (let retry = 0; retry < maxRetries; retry++) {
      try {
        return await apiCall(keys[i])
      } catch (error) {
        lastError = error
        const isRetryable = errorHandler ? errorHandler(error) : shouldFallbackToNextKey(error)
        const errMsg = error instanceof Error ? error.message : String(error)
        const is503 = errMsg.includes("503") || errMsg.includes("overloaded")

        if (is503 && retry < maxRetries - 1) {
          const delay = retryDelay * Math.pow(2, retry)
          console.warn(`API 503/overload, retrying in ${delay}ms (attempt ${retry + 1}/${maxRetries})`)
          await new Promise(r => setTimeout(r, delay))
          continue
        }
        if (!isRetryable) throw error
        if (retry === maxRetries - 1) break
      }
    }
    if (i < keys.length - 1) {
      console.warn(`API key ${i + 1} failed, trying key ${i + 2}...`)
    }
  }
  throw lastError || new Error("All API keys failed")
}

export async function withPairedApiFallback<T>(
  pairs: Array<{ key1: string; key2: string }>,
  apiCall: (pair: { key1: string; key2: string }) => Promise<T>,
  errorHandler?: (error: any) => boolean
): Promise<T> {
  if (pairs.length === 0) throw new Error("No API key pairs provided")
  let lastError: any = null

  for (let i = 0; i < pairs.length; i++) {
    try {
      return await apiCall(pairs[i])
    } catch (error) {
      lastError = error
      const shouldFallback = errorHandler ? errorHandler(error) : shouldFallbackToNextKey(error)
      if (!shouldFallback) throw error
      if (i < pairs.length - 1) console.warn(`Key pair ${i + 1} failed, trying pair ${i + 2}...`)
    }
  }
  throw lastError || new Error("All API key pairs failed")
}
