// Tests for api/decision.js with Groq stubbed out (no real key or network).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import handler, { finance, numbersIn, FUNCTIONS } from "../api/decision.js";

const realFetch = globalThis.fetch;
let calls;
const view = (stance) => ({ stance, headline: "Headline.", points: ["One.", "Two."], needs: "Something." });
const ANALYSIS = {
  views: { product: view("support"), supply_chain: view("concerned"), operations: view("concerned"), finance: view("oppose") },
  unit: "order",
  units_per_month: 10000,
  added_revenue_per_unit: 3,
  components: [
    { name: "Courier", step: "deliver", per: "unit", quantity: 1, measure: "drop-off", unit_cost: 3.5 },
    { name: "Insulated box", step: "source", per: "unit", quantity: 2, measure: "liner", unit_cost: 0.25 },
    { name: "Cold storage", step: "store", per: "month", quantity: 200, measure: "square foot", unit_cost: 25 },
    { name: "Order system changes", step: "design", per: "once", quantity: 100, measure: "work day", unit_cost: 600 },
  ],
  assumptions: ["A.", "B."],
};
const NUMBERS = { units_per_month: 10000, added_revenue_per_unit: 3, added_cost_per_unit: 4, added_fixed_cost_per_month: 5000, upfront_cost: 60000 };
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
const ask = { step: "analyze", product: "A meal-kit box", change: "Next-day delivery" };

beforeEach(() => { calls = []; process.env.GROQ_API_KEY = "k"; process.env.GROQ_MODEL = "openai/gpt-oss-20b"; });
afterEach(() => { globalThis.fetch = realFetch; delete process.env.GROQ_MODEL; delete process.env.GROQ_DECISION_MODEL; });

test("finance: a profitable change", () => {
  const f = finance({ units_per_month: 1000, added_revenue_per_unit: 10, added_cost_per_unit: 6, added_fixed_cost_per_month: 1000, upfront_cost: 9000 });
  assert.deepEqual(f, { marginPerUnit: 4, monthlyNet: 3000, firstYearNet: 27000, paybackMonths: 3, breakEvenUnits: 250 });
});
test("finance: a losing change never pays back or breaks even", () => {
  const f = finance(NUMBERS);
  assert.equal(f.monthlyNet, -15000);
  assert.equal(f.firstYearNet, -240000);
  assert.equal(f.paybackMonths, null);
  assert.equal(f.breakEvenUnits, null);
});
test("analyze returns all four views and uses a strict schema", async () => {
  groq(ANALYSIS);
  const r = await call(ask);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "openai/gpt-oss-120b");
  assert.deepEqual(Object.keys(r.json.views), FUNCTIONS);
  assert.deepEqual(r.json.numbers, NUMBERS); // code adds up the breakdown
  assert.deepEqual(r.json.components.map((c) => c.step), ["design", "source", "store", "deliver"]);
  assert.equal(calls[0].response_format.json_schema.strict, true);
  assert.equal(calls[0].reasoning_effort, "low");
});
test("other models get plain JSON mode", async () => {
  process.env.GROQ_DECISION_MODEL = "llama-3.3-70b-versatile";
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
test("a rate limit on both models is reported", async () => {
  groq({ status: 429 });
  assert.equal((await call(ask)).status, 429);
  assert.equal(calls.length, 2);
});
test("recommend gives the AI results calculated by code", async () => {
  groq(REC);
  const r = await call({ ...ask, step: "recommend", views: ANALYSIS.views, numbers: NUMBERS, unit: "order" });
  assert.equal(r.json.verdict, "test_first");
  const sent = JSON.parse(calls[0].messages[1].content).finance_results;
  assert.equal(sent.added_profit_per_month, -15000);
  assert.equal(sent.payback, "never at these numbers");
});
test("bad input is refused without calling the AI", async () => {
  groq(ANALYSIS);
  for (const b of [{}, null, { ...ask, product: " " }, { ...ask, change: "x".repeat(301) }, { ...ask, step: "other" },
    { ...ask, step: "recommend", views: ANALYSIS.views, numbers: { ...NUMBERS, upfront_cost: -1 } },
    { ...ask, step: "recommend", views: {}, numbers: NUMBERS }]) {
    assert.equal((await call(b)).status, 400);
  }
  assert.equal(calls.length, 0);
});
test("CORS: only the website's origin is allowed", async () => {
  const ok = await call(null, { method: "OPTIONS", headers: { origin: "https://mligamari.github.io" } });
  assert.equal(ok.status, 204);
  assert.equal((await call(null, { method: "OPTIONS", headers: { origin: "https://evil.example" } })).status, 403);
});

test("numbersIn reads commas, k and million", () => {
  assert.deepEqual([...numbersIn("Raise $60,000 or 1.5 million from 400 shares at 12.50, 5k more")], [60000, 1.5, 1500000, 400, 12.5, 5, 5000]);
});
test("holdings keeps typed numbers and drops ones the AI made up", async () => {
  groq({ budget: 60000, holdings: [
    { ticker: "$acme", shares: 400, cost: null, price: 187.42, view: "expensive" },
    { ticker: "ACME", shares: 1, cost: 1, price: 1, view: "fair" },
    { ticker: "<b>", shares: 400, cost: null, price: null, view: "fair" },
    { ticker: "BOLT", shares: null, cost: null, price: null, view: "cheap" },
  ] });
  const r = await call({ step: "holdings", query: "Raise $60k from 400 shares of ACME, a bubble, and BOLT, which is cheap" });
  assert.deepEqual(r.json, { budget: 60000, holdings: [
    { ticker: "ACME", shares: 400, cost: null, price: null, view: "expensive" },
    { ticker: "BOLT", shares: null, cost: null, price: null, view: "cheap" },
  ] });
});
test("holdings needs a short note and no product", async () => {
  groq({ budget: null, holdings: [] });
  assert.equal((await call({ step: "holdings", query: "" })).status, 400);
  assert.equal((await call({ step: "holdings", query: "x".repeat(601) })).status, 400);
  assert.equal((await call({ step: "holdings", query: "hello" })).status, 200);
});

test("cost lines with impossible values are dropped", async () => {
  const bad = [{ quantity: -1 }, { unit_cost: null }, { step: "magic" }, { per: "week" }, { name: "" }].map((x) => ({ ...ANALYSIS.components[0], ...x }));
  groq({ ...ANALYSIS, components: [...bad, ...ANALYSIS.components] });
  assert.equal((await call(ask)).json.components.length, 4);
});

test("a busy or missing model falls back to the chat's model", async () => {
  for (const status of [429, 404]) {
    calls = [];
    groq({ status }, ANALYSIS);
    assert.equal((await call(ask)).status, 200);
    assert.deepEqual(calls.map((c) => c.model), ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  }
});
test("numbers that can't be right are tried again once", async () => {
  const swap = (i, x) => ({ ...ANALYSIS, components: ANALYSIS.components.map((c, j) => (j === i ? { ...c, ...x } : c)) });
  // whole product counted, salaries charged per order, one day of design
  for (const wrong of [swap(0, { unit_cost: 40 }), swap(3, { per: "unit" }), swap(3, { quantity: 1 })]) {
    calls = [];
    groq(wrong, ANALYSIS);
    assert.deepEqual((await call(ask)).json.numbers, NUMBERS);
    assert.equal(calls.length, 2);
    assert.match(calls[1].messages[0].content, /first try was rejected/);
  }
  calls = [];
  groq(swap(0, { unit_cost: 40 }), { status: 429 }); // a failed second try keeps the first answer
  assert.equal((await call(ask)).status, 200);
});
