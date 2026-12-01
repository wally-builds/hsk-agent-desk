// Live HSP (HashKey Settlement Protocol) run against the official HSP Agentic Payment MCP server.
// Run ONLY from a host whose fixed egress IP is allowlisted by HSP Operations (hackathon "HSP Agentic Payment — QA Access Request").
//   HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/  PAYER_KEY=0x<testnet-only key>  node scripts/hsp-live.mjs [--dry]
// Flow (HSP guide): get_chain_config -> create_order(cart_mandate from HSK Agent Desk) -> prepare_payment -> sign eip712 as-is
//                   -> finalize_payment -> submit_payment(payment_mandate_json unchanged) -> poll query_payment until payment-finalized.
// Argument names follow the published HSP tool flow; the script prints the live tools/list schemas first and stops if a tool is missing.
import { privateKeyToAccount } from "viem/accounts";
const URL_ = process.env.HSP_MCP_URL || "https://mcp-qa.hashkeymerchant.com/";
const DESK = process.env.DESK_URL || "https://hsk-agent-desk.tariffdata.workers.dev";
const DRY = process.argv.includes("--dry");
let sid = null, n = 0;
async function rpc(method, params = {}) {
  const h = { "content-type": "application/json", accept: "application/json, text/event-stream" }; if (sid) h["mcp-session-id"] = sid;
  const r = await fetch(URL_, { method: "POST", headers: h, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
  if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id");
  const t = await r.text(); if (!r.ok) throw new Error(`HSP MCP HTTP ${r.status}: ${t.slice(0, 160)}`);
  const line = t.includes("data:") ? t.split("\n").filter((l) => l.startsWith("data:")).pop().slice(5) : t;
  const j = JSON.parse(line); if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`); return j.result;
}
const tool = async (name, args) => { const r = await rpc("tools/call", { name, arguments: args }); if (r.isError) throw new Error(`${name}: ${JSON.stringify(r.content)}`);
  return r.structuredContent ?? JSON.parse(r.content?.find((c) => c.type === "text")?.text || "{}"); };

await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "hsk-agent-desk", version: "1.1.0" } });
const { tools } = await rpc("tools/list");
console.log("HSP tools:", tools.map((t) => t.name).join(", "));
for (const t of ["get_chain_config", "create_order", "prepare_payment", "finalize_payment", "submit_payment", "query_payment"]) if (!tools.find((x) => x.name === t)) throw new Error("missing HSP tool " + t);
if (DRY) { for (const t of tools) console.log(t.name, JSON.stringify(t.inputSchema)); process.exit(0); }
const acct = privateKeyToAccount(process.env.PAYER_KEY);
const cfg = await tool("get_chain_config", {}); console.log("chain config:", JSON.stringify(cfg).slice(0, 400));
// The receiving agent (HSK Agent Desk) issues the Cart Mandate; HSP's gateway executes it.
const desk = await (await fetch(DESK + "/v1/hsp/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ route: "/v1/quote", params: { tokenIn: "HSK", tokenOut: "USDT", amount: "1" }, network: "hashkey-testnet" }) })).json();
const cart = { contents: desk.cart_mandate.contents, amount: desk.cart_mandate.amount };
const order = await tool("create_order", { merchant_name: "HSK Agent Desk", pay_to: desk.cart_mandate.contents.payment_request.method_data[0].data.pay_to, cart_mandate: cart });
console.log("create_order:", order.flow_id, order.payment_request_id);
const prep = await tool("prepare_payment", { flow_id: order.flow_id, payer: acct.address, protocol: "eip3009" });
const sig = await acct.signTypedData(prep.eip712);
const fin = await tool("finalize_payment", { signature: sig, payment_payload: prep.payment_payload, payment_mandate_contents: prep.payment_mandate_contents, cart_hash: prep.cart_hash });
const sub = await tool("submit_payment", { payment_mandate_json: fin.payment_mandate_json }); console.log("submit_payment:", sub.status);
for (let i = 0; i < 40; i++) {
  const q = await tool("query_payment", { flow_id: order.flow_id, expected_merchant_name: "HSK Agent Desk" });
  console.log("query_payment:", q.status, q.payment?.tx_signature || "");
  if (q.status === "payment-finalized" || q.status === "payment-failed") break;
  await new Promise((r) => setTimeout(r, 15000));
}
