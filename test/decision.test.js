// Tests for api/decision.js with Groq stubbed out (no real key or network).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import handler, { finance, FUNCTIONS } from "../api/decision.js";

const realFetch = globalThis.fetch;
let calls;
const view = (stance) => ({ stance, headline: "Headline.", points: ["One.", "Two."], needs: "Something." });
export const ANALYSIS = {
  views: { product: view("support"), supply_chain: view("concerned"), operations: view("concerned"), finance: view("oppose") },
  unit: "order",
  numbers: { units_per_month: 10000, added_revenue_per_unit: 3, added_cost_per_unit: 4, added_fixed_cost_per_month: 5000, upfront_cost: 60000 },
  assumptions: ["A.", "B."],
};
const REC = {
  tension: { title: "Speed or margin", explanation: "Product and finance disagree." }, verdict: "test_first", summary: "Test it.",
  reasons: ["R1."], first_step: "One city.", would_change: ["C1."],
};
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
const ask = { step: "analyze", company: "A meal-kit company", change: "Next-day delivery" };

beforeEach(() => { calls = []; process.env.GROQ_API_KEY = "k"; process.env.GROQ_MODEL = "openai/gpt-oss-20b"; });
afterEach(() => { globalThis.fetch = realFetch; delete process.env.GROQ_MODEL; });

test("finance: a profitable change", () => {
  const f = finance({ units_per_month: 1000, added_revenue_per_unit: 10, added_cost_per_unit: 6, added_fixed_cost_per_month: 1000, upfront_cost: 9000 });
  assert.deepEqual(f, { marginPerUnit: 4, monthlyNet: 3000, firstYearNet: 27000, paybackMonths: 3, breakEvenUnits: 250 });
});
test("finance: a losing change never pays back or breaks even", () => {
  const f = finance(ANALYSIS.numbers);
  assert.equal(f.monthlyNet, -15000);
  assert.equal(f.firstYearNet, -240000);
  assert.equal(f.paybackMonths, null);
  assert.equal(f.breakEvenUnits, null);
});
test("analyze returns all four views and uses a strict schema", async () => {
  groq(ANALYSIS);
  const r = await call(ask);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.views), FUNCTIONS);
  assert.equal(calls[0].response_format.json_schema.strict, true);
  assert.equal(calls[0].reasoning_effort, "low");
});
test("other models get plain JSON mode", async () => {
  process.env.GROQ_MODEL = "llama-3.3-70b-versatile";
  groq(ANALYSIS);
  assert.equal((await call(ask)).status, 200);
  assert.equal(calls[0].response_format.type, "json_object");
  assert.equal(calls[0].reasoning_effort, undefined);
});
test("an unusable answer is retried once, then reported", async () => {
  groq({ status: 400 }, ANALYSIS);
  assert.equal((await call(ask)).status, 200);
  assert.equal(calls.length, 2);
  calls = [];
  groq("not json");
  assert.equal((await call(ask)).status, 502);
  assert.equal(calls.length, 2);
});
test("rate limits are not retried", async () => {
  groq({ status: 429 });
  assert.equal((await call(ask)).status, 429);
  assert.equal(calls.length, 1);
});
test("recommend gives the AI results calculated by code", async () => {
  groq(REC);
  const r = await call({ ...ask, step: "recommend", views: ANALYSIS.views, numbers: ANALYSIS.numbers, unit: "order" });
  assert.equal(r.json.verdict, "test_first");
  const sent = JSON.parse(calls[0].messages[1].content).finance_results;
  assert.equal(sent.added_profit_per_month, -15000);
  assert.equal(sent.payback, "never at these numbers");
});
test("bad input is refused without calling the AI", async () => {
  groq(ANALYSIS);
  for (const b of [{}, null, { ...ask, company: " " }, { ...ask, change: "x".repeat(301) }, { ...ask, step: "other" },
    { ...ask, step: "recommend", views: ANALYSIS.views, numbers: { ...ANALYSIS.numbers, upfront_cost: -1 } },
    { ...ask, step: "recommend", views: {}, numbers: ANALYSIS.numbers }]) {
    assert.equal((await call(b)).status, 400);
  }
  assert.equal(calls.length, 0);
});
test("CORS: only the website's origin is allowed", async () => {
  const ok = await call(null, { method: "OPTIONS", headers: { origin: "https://mligamari.github.io" } });
  assert.equal(ok.status, 204);
  assert.equal((await call(null, { method: "OPTIONS", headers: { origin: "https://evil.example" } })).status, 403);
});
