# Koye API — Render Backend

## Environment Variables (set in Render dashboard)

```
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_SERVICE_KEY=eyJ...  (service role key, NOT anon key)
TRIPO_API_KEY=tsk_xxx
ELEVENLABS_API_KEY=sk-xxx
RUNWAY_API_KEY=key_xxx
IMAGE_GEN_API_KEY=xxx
PORT=3001
```

## Local Development

```bash
cp .env.example .env
# Fill in your keys
bun install
bun run dev
```

## Deploy to Render

1. Create a new Web Service on render.com
2. Point to this directory
3. Build command: `bun install`
4. Start command: `bun run start`
5. Set environment variables above
