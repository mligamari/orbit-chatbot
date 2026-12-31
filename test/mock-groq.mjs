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
  if (body.response_format) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(planReply(last)) } }] }));
  const content = `**Mock reply** to: ${last}\n\nI received ${body.messages.length - 1} conversation messages using model \`${body.model}\`.\n\n- point one\n- point two\n\n\`\`\`js\nconsole.log("hi");\n\`\`\``;
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
};

// Canned answers for the product planner (api/plan.js).
function planReply(user) {
  const { improvement, ways_to_sell: ways } = JSON.parse(user);
  if (ways) {
    const pick = ways.find((w) => w.id === "balanced") || ways[0];
    return { choice: pick.id, reason: "Sell part of the chipmaker because it looks overpriced, and use the airline's loss to cancel the tax. The company keeps its underpriced grocery stock." };
  }
  if (/world peace/i.test(improvement)) return { work: [], buy: [] };
  return {
    work: [
      { task: "Build the receipt scanner", job: "software_developer", days: 70 },
      { task: "Design the scan screens", job: "interface_designer", days: 20 },
      { task: "Test it on real receipts", job: "software_tester", days: 25 },
    ],
    buy: [{ item: "Text reading service", quantity: 6, unit: "month", price: 400 }],
  };
}
