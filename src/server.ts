import { Hono } from "hono"
import { cors } from "hono/cors"
import { authRoutes } from "./routes/auth"
import { creditRoutes } from "./routes/credits"
import { imageRoutes } from "./routes/image"
import { audioRoutes } from "./routes/audio"
import { videoRoutes } from "./routes/video"
import { threeDRoutes } from "./routes/3d"
import { rigRoutes } from "./routes/rig"
import { llmRoutes } from "./routes/llm"

const app = new Hono()

app.use("*", cors())

app.get("/health", (c) => c.json({ status: "ok", service: "koye-api" }))

// All routes expect X-User-Id header (set by CF Worker after auth)
app.route("/v1/auth", authRoutes)
app.route("/v1/user", creditRoutes)
app.route("/v1/generate/image", imageRoutes)
app.route("/v1/generate/audio", audioRoutes)
app.route("/v1/generate/video", videoRoutes)
app.route("/v1/generate/3d", threeDRoutes)
app.route("/v1/generate/3d/rig", rigRoutes)
app.route("/v1/llm", llmRoutes)

const port = parseInt(process.env.PORT || "3001")
console.log(`[koye-api] Starting on port ${port}`)

export default {
  port,
  fetch: app.fetch,
}
