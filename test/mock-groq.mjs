// Dev-only preload for browser testing without a Groq key:
//   GROQ_API_KEY=fake node --import ./test/mock-groq.mjs dev-server.js
// Replaces fetch calls to api.groq.com with canned replies.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (!String(url).includes("api.groq.com")) return realFetch(url, opts);
  const body = JSON.parse(opts.body);
  const last = body.messages.at(-1).content;
  await new Promise((r) => setTimeout(r, 1200));
  if (/fail/i.test(last)) {
    return new Response(JSON.stringify({ error: { message: "mock failure" } }), { status: 500 });
  }
  if (body.response_format) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(decisionReply(last)) } }] }));
  const content = `**Mock reply** to: ${last}\n\nI received ${body.messages.length - 1} conversation messages using model \`${body.model}\`.\n\n- point one\n- point two\n\n\`\`\`js\nconsole.log("hi");\n\`\`\``;
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
};

// Canned answers for the decision room (api/decision.js).
function decisionReply(user) {
  const { note, product, change, finance_results: f } = JSON.parse(user);
  if (note) {
    return { budget: null, holdings: [
      { ticker: "ACME", shares: 400, cost: 60, price: 999, view: "expensive" },
      { ticker: "BOLT", shares: null, cost: null, price: null, view: "cheap" },
    ] };
  }
  if (f) {
    return {
      tension: { title: "Faster delivery wins customers but costs more per order", explanation: "Product wants speed because customers forget to plan ahead. Finance and supply chain see each faster order costing more than it earns." },
      verdict: f.added_profit_per_month > 0 ? "go" : "test_first",
      summary: "Try it in one city first, because each faster box may cost more than it earns.",
      reasons: ["Product's case depends on customers staying longer, which nobody has measured yet.", "Supply chain can serve one city without a new warehouse."],
      first_step: "Offer it in one city for eight weeks and compare how many customers reorder.",
      would_change: ["Customers stay long enough to cover the extra cost.", "A carrier offers a lower rate."],
    };
  }
  const view = (stance, headline, points, needs) => ({ stance, headline, points, needs });
  return {
    views: {
      product: view("support", "Customers who forget to plan ahead would finally have an option.", ["Busy households decide on dinner late in the week.", `This change (${change}) removes the main reason they skip.`], "Proof that speed is why customers leave."),
      supply_chain: view("concerned", "Stock has to sit closer to customers.", ["Fresh ingredients need more local cold storage.", "Carriers charge more for next-day service."], "A carrier quote for one region."),
      operations: view("concerned", "A later order cutoff squeezes the packing shift.", ["Packing would move into the evening.", "Forecasts have to be updated daily."], "A trial of the evening shift."),
      finance: view("oppose", "Each faster order may cost more than it brings in.", ["Delivery is the biggest added cost.", "The fee may not cover it."], "Evidence that customers stay longer."),
    },
    unit: "order",
    units_per_month: 10000,
    added_revenue_per_unit: 3,
    components: [
      { name: "Order system changes", step: "design", per: "once", quantity: 60, measure: "work day", unit_cost: 600 },
      { name: "Insulated box liner", step: "source", per: "unit", quantity: 2, measure: "liner", unit_cost: 0.25 },
      { name: "Packing line equipment", step: "make", per: "once", quantity: 2, measure: "station", unit_cost: 12000 },
      { name: "Local cold storage", step: "store", per: "month", quantity: 200, measure: "square foot", unit_cost: 25 },
      { name: "Next-day courier surcharge", step: "deliver", per: "unit", quantity: 1, measure: "drop-off", unit_cost: 3.4 },
      { name: "Late-delivery credits", step: "support", per: "unit", quantity: 0.02, measure: "credit", unit_cost: 5 },
    ],
    assumptions: ["One metro area takes part at first.", "Customers pay a small fee for faster delivery."],
  };
}
