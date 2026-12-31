# Orbit

A general-purpose AI chatbot powered by [Groq](https://groq.com). Plain HTML, CSS and JavaScript in `public/`, plus one Vercel serverless function (`api/chat.js`) that talks to Groq so your API key stays on the server.

## Project layout

```
api/chat.js          Server endpoint: validates input, trims history, calls Groq
api/plan.js          Product planner: cost estimate, then which stock to sell (used by Michael's website)
public/index.html    The page
public/styles.css    Styles (dark/light themes, responsive layout)
public/app.js        Chat logic in the browser
public/assets/robot.png
dev-server.js        Local-only server (not used on Vercel)
test/                Endpoint tests and a Groq mock for local UI testing
```

## Configuration

| Variable       | Required | Default                   |
| -------------- | -------- | ------------------------- |
| `GROQ_API_KEY` | yes      | none                      |
| `GROQ_MODEL`   | no       | `llama-3.3-70b-versatile` |
| `GROQ_PLAN_MODEL` | no    | `openai/gpt-oss-120b` (the product planner; `GROQ_MODEL` answers if it is busy) |
| `ALLOWED_ORIGINS` | no    | none (https://mligamari.github.io is always allowed) |

`ALLOWED_ORIGINS` lists other websites, comma-separated, whose pages may call `/api/chat` from the browser (CORS). The Chatbot tab on https://mligamari.github.io/mligamari/ uses this endpoint, so that origin is built in.

Never put the key in browser code or commit it. `.env*` files are git-ignored (except `.env.example`).

## Product planner

`POST /api/plan` has two steps:

1. `{"step": "estimate", "product": "...", "change": "..."}` returns the work and purchases an improvement needs. The AI estimates the days and the part prices. The cost of a day of work comes from `RATES` in `api/plan.js`: the median US wage for that job plus benefits, both from the Bureau of Labor Statistics.
2. `{"step": "finance", "product", "change", "plans"}` takes two or three ways to sell stock, already calculated by the page, and returns the one the AI recommends with a short reason.

The AI never does arithmetic. Its answers are checked before they're returned, with one retry. Structured output is strictest on `openai/gpt-oss-20b` and `openai/gpt-oss-120b`; other models use plain JSON mode.

## Run locally (Node 18+)

```bash
cp .env.example .env.local     # then paste your real key into .env.local
npm run dev                    # http://localhost:3000
```

No key yet? Try the UI with canned replies:

```bash
GROQ_API_KEY=fake node --import ./test/mock-groq.mjs dev-server.js
```

Run the endpoint tests (Groq is stubbed, no key needed):

```bash
npm test
```

## Limits built in

- 4,000 characters per message (browser and server)
- Last 20 messages and at most 24,000 characters sent as context
- 1,024 output tokens per reply
- 25 s timeout to Groq on the server, 30 s in the browser
- 200 KB max request body

## Deploy to Vercel

1. Push this folder to a GitHub repo.
2. In Vercel, **Add New → Project**, import the repo. Framework preset: **Other**. No build command needed; Vercel serves `public/` and turns `api/chat.js` into a function.
3. Under **Settings → Environment Variables**, add `GROQ_API_KEY` (and optionally `GROQ_MODEL`).
4. Deploy (or redeploy after adding variables).
