import { Hono } from "hono"
import { streamSSE } from "hono/streaming"
import { getUserId } from "../lib/supabase"
import { getApiKeys, withApiFallback } from "../lib/apiFallback"

export const llmRoutes = new Hono()

const HYPERREAL_KEYS = getApiKeys("HYPERREAL_API_KEY")
const GEMINI_KEYS = getApiKeys("GEMINI_API_KEY")

type KoyeModel = "gemini-2.5-flash" | "gemini-3-flash" | "gemini-3.1-pro"

// POST /v1/llm/chat — Streaming LLM proxy
// Tries Hyperreal first (for gemini-3-flash / gemini-3.1-pro), falls back to official Gemini API
llmRoutes.post("/chat", async (c) => {
  const userId = getUserId(c)
  const { model, messages, temperature, max_tokens } = await c.req.json()

  const selectedModel: KoyeModel = model || "gemini-2.5-flash"

  // For gemini-2.5-flash, go directly to official Gemini API
  if (selectedModel === "gemini-2.5-flash") {
    return streamGeminiOfficial(c, selectedModel, messages, temperature, max_tokens)
  }

  // For gemini-3-flash / gemini-3.1-pro, try Hyperreal first, fallback to Gemini 2.5 Flash
  try {
    return await streamHyperreal(c, selectedModel, messages, temperature, max_tokens)
  } catch (err) {
    console.warn(`[LLM] Hyperreal ${selectedModel} failed, falling back to gemini-2.5-flash:`, err)
    return streamGeminiOfficial(c, "gemini-2.5-flash", messages, temperature, max_tokens)
  }
})

// GET /v1/llm/models — List available models
llmRoutes.get("/models", async (c) => {
  return c.json({
    models: [
      {
        id: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        provider: "google",
        description: "Fast, reliable. Official Google Gemini API.",
        creditCost: "100 credits per million tokens",
      },
      {
        id: "gemini-3-flash",
        name: "Gemini 3 Flash",
        provider: "hyperreal",
        description: "Fast light coding model via Hyperreal.",
        creditCost: "100 credits per million tokens",
      },
      {
        id: "gemini-3.1-pro",
        name: "Gemini 3.1 Pro",
        provider: "hyperreal",
        description: "Advanced coding & reasoning via Hyperreal.",
        creditCost: "200 credits per million tokens",
      },
    ],
  })
})

async function streamHyperreal(
  c: any,
  model: string,
  messages: Array<{ role: string; content: string }>,
  temperature?: number,
  maxTokens?: number
) {
  // Try each Hyperreal key
  let lastError: any = null

  for (const apiKey of HYPERREAL_KEYS) {
    try {
      const body: any = { model, messages, temperature: temperature ?? 0.8, stream: true }
      if (maxTokens) body.max_tokens = maxTokens

      const response = await fetch("https://api.hypereal.cloud/v1/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      })

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        const errMsg = `Hyperreal error: ${response.status} - ${JSON.stringify(errData)}`
        if ([401, 403, 429].includes(response.status)) {
          lastError = new Error(errMsg)
          continue
        }
        throw new Error(errMsg)
      }

      // Forward the SSE stream directly
      c.header("Content-Type", "text/event-stream")
      c.header("Cache-Control", "no-cache")
      c.header("Connection", "keep-alive")

      return new Response(response.body, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "Connection": "keep-alive",
        },
      })
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      const errMsg = lastError.message.toLowerCase()
      if (errMsg.includes("401") || errMsg.includes("403") || errMsg.includes("429") || errMsg.includes("quota")) {
        continue
      }
      throw lastError
    }
  }

  throw lastError || new Error("All Hyperreal API keys failed")
}

async function streamGeminiOfficial(
  c: any,
  model: string,
  messages: Array<{ role: string; content: string }>,
  temperature?: number,
  maxTokens?: number
) {
  // Convert OpenAI-style messages to Gemini format
  const contents = messages.map((m: any) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }))

  let lastError: any = null

  for (const apiKey of GEMINI_KEYS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${apiKey}&alt=sse`

      const body: any = { contents }
      if (temperature !== undefined) {
        body.generationConfig = { temperature }
        if (maxTokens) body.generationConfig.maxOutputTokens = maxTokens
      }

      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        const errMsg = `Gemini error: ${response.status} - ${JSON.stringify(errData)}`
        if ([401, 403, 429].includes(response.status)) {
          lastError = new Error(errMsg)
          continue
        }
        throw new Error(errMsg)
      }

      // Transform Gemini SSE to OpenAI-compatible SSE format
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()

      const stream = new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder()
          let buffer = ""

          while (true) {
            const { done, value } = await reader.read()
            if (done) {
              controller.enqueue(encoder.encode("data: [DONE]\n\n"))
              controller.close()
              break
            }

            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split("\n")
            buffer = lines.pop() || ""

            for (const line of lines) {
              const trimmed = line.trim()
              if (!trimmed || !trimmed.startsWith("data: ")) continue
              try {
                const json = JSON.parse(trimmed.slice(6))
                const text = json.candidates?.[0]?.content?.parts?.[0]?.text
                if (text) {
                  const chunk = {
                    choices: [{ delta: { content: text } }],
                  }
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
                }
              } catch {}
            }
          }
        },
      })

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "Connection": "keep-alive",
        },
      })
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      const errMsg = lastError.message.toLowerCase()
      if (errMsg.includes("401") || errMsg.includes("403") || errMsg.includes("429") || errMsg.includes("quota")) {
        continue
      }
      throw lastError
    }
  }

  throw lastError || new Error("All Gemini API keys failed")
}
