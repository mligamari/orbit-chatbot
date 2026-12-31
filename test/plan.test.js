// Tests for api/plan.js with Groq stubbed out (no real key or network).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import handler, { RATES, cleanEstimate } from "../api/plan.js";

const realFetch = globalThis.fetch;
let calls;
const ESTIMATE = {
  work: [{ task: "Build receipt scanning", job: "software_developer", days: 60 }, { task: "Test it", job: "software_tester", days: 20 }],
  buy: [{ item: "Text reading service", quantity: 3, unit: "month", price: 500 }],
};
const stock = (name, x = {}) => ({ name, price_check: "Overpriced", share_sold: 0.25, sold_usd: 50000, gain_usd: 20000, ...x });
const PLANS = [{ id: "low_tax", tax: 0, stocks: [stock("Chipmaker")] }, { id: "overpriced", tax: 4200, stocks: [stock("Airline")] }];
const PICK = { choice: "overpriced", reason: "Sell the chipmaker because it looks overpriced." };
function groq(...replies) {
  globalThis.fetch = async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    const r = replies[Math.min(calls.length, replies.length) - 1];
    if (r.status) return new Response(JSON.stringify({ error: { message: "x" } }), { status: r.status });
    return new Response(JSON.stringify({ choices: [{ message: { content: typeof r === "string" ? r : JSON.stringify(r) } }] }));
  };
}
async function call(body, extra = {}) {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ""; } };
  await handler({ method: "POST", headers: {}, body, ...extra }, res);
  return { status: res.statusCode, headers: res.headers, json: res.body ? JSON.parse(res.body) : null };
}
const about = { product: "A budgeting app", change: "Scan receipts" };
const ask = { step: "estimate", ...about };

beforeEach(() => { calls = []; process.env.GROQ_API_KEY = "k"; process.env.GROQ_MODEL = "openai/gpt-oss-20b"; });
afterEach(() => { globalThis.fetch = realFetch; delete process.env.GROQ_MODEL; delete process.env.GROQ_PLAN_MODEL; });

test("a day's cost is the yearly wage plus benefits, over 260 days", () => {
  assert.equal(RATES.software_developer.day, 747); // 135,980 / 0.70 / 260
  for (const r of Object.values(RATES)) {
    assert.ok(r.day > 400 && r.day < 800);
    assert.match(r.source, /^https:\/\/www\.bls\.gov\/ooh\//);
  }
});
test("estimate adds the official day cost and its source to each job", async () => {
  groq(ESTIMATE);
  const r = await call(ask);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.work[0], { task: "Build receipt scanning", days: 60, job: "software developer", day_cost: 747, source: RATES.software_developer.source });
  assert.deepEqual(r.json.buy, ESTIMATE.buy);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "openai/gpt-oss-120b");
  assert.equal(calls[0].reasoning_effort, "low");
  assert.equal(calls[0].response_format.json_schema.strict, true);
});
test("lines with impossible values are dropped, and only the first few are kept", () => {
  const w = ESTIMATE.work[0], b = ESTIMATE.buy[0];
  const r = cleanEstimate({ work: [{ ...w, job: "wizard" }, { ...w, days: -1 }, { ...w, days: null }, w, w, w, w], buy: [{ ...b, price: 1e12 }, { ...b, item: "" }, b, b, b] });
  assert.equal(r.work.length, 3);
  assert.equal(r.buy.length, 2);
  assert.equal(cleanEstimate({ work: [], buy: [b] }), null);
  assert.equal(cleanEstimate(null), null);
});
test("something that isn't a product improvement gets a clear message", async () => {
  groq({ work: [], buy: [] });
  const r = await call(ask);
  assert.equal(r.status, 422);
  assert.match(r.json.error, /doesn't look like/);
});
test("finance returns one of the given choices with a reason", async () => {
  groq(PICK);
  const r = await call({ step: "finance", ...about, plans: PLANS });
  assert.deepEqual(r.json, PICK);
  const sent = JSON.parse(calls[0].messages[1].content);
  assert.equal(sent.ways_to_sell[1].tax_usd, 4200);
  assert.equal(sent.ways_to_sell[0].stocks[0].percent_of_holding_sold, 25);
  assert.deepEqual(calls[0].response_format.json_schema.schema.properties.choice.enum, ["low_tax", "overpriced"]);
});
test("a made-up choice is retried once, then reported", async () => {
  groq({ ...PICK, choice: "other" }, PICK);
  assert.equal((await call({ step: "finance", ...about, plans: PLANS })).status, 200);
  assert.equal(calls[1].response_format.type, "json_object");
  calls = [];
  groq("not json");
  assert.equal((await call(ask)).status, 502);
  assert.equal(calls.length, 2);
});
test("a busy or missing model falls back to the chat's model", async () => {
  for (const status of [429, 404]) {
    calls = [];
    groq({ status }, ESTIMATE);
    assert.equal((await call(ask)).status, 200);
    assert.deepEqual(calls.map((c) => c.model), ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  }
  calls = [];
  groq({ status: 429 });
  assert.equal((await call(ask)).status, 429);
  assert.equal(calls.length, 2);
});
test("other models get plain JSON mode", async () => {
  process.env.GROQ_PLAN_MODEL = "llama-3.3-70b-versatile";
  groq(ESTIMATE);
  assert.equal((await call(ask)).status, 200);
  assert.equal(calls[0].response_format.type, "json_object");
  assert.equal(calls[0].reasoning_effort, undefined);
});
test("bad input is refused without calling the AI", async () => {
  groq(ESTIMATE);
  const fin = { step: "finance", ...about };
  for (const b of [{}, null, { ...ask, product: " " }, { ...ask, change: "x".repeat(301) }, { ...ask, step: "other" }, fin, { ...fin, plans: [] },
    { ...fin, plans: [PLANS[0], PLANS[0]] }, { ...fin, plans: [{ ...PLANS[0], tax: "0" }] }, { ...fin, plans: [{ ...PLANS[0], stocks: [stock("A", { share_sold: 2 })] }] }]) {
    assert.equal((await call(b)).status, 400);
  }
  assert.equal(calls.length, 0);
});
test("CORS: only the website's origin is allowed", async () => {
  const pre = (origin) => call(null, { method: "OPTIONS", headers: { origin } });
  assert.equal((await pre("https://mligamari.github.io")).status, 204);
  assert.equal((await pre("https://evil.example")).status, 403);
});
