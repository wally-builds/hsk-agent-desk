// HSP (HashKey Settlement Protocol) A2A flow for HSK Agent Desk.
// Mirrors HSP's AP2 data model and the six HSP Agentic Payment MCP tools
// (get_chain_config, create_order, prepare_payment, finalize_payment, submit_payment, query_payment):
//   Cart Mandate   = the receiving agent's payment terms (contents.id, cart_expiry, payment_request.method_data[x402], details, amount USD)
//   Payment Mandate = the payer agent's EIP-712 TransferWithAuthorization (EIP-3009) signature over exactly those terms
// The authorization nonce is keccak256(cart id), so a signed Payment Mandate can only settle the one Cart Mandate it was made for.
// Settlement executes on-chain on HashKey Chain (testnet 133 or mainnet 177) through the Ultravioleta x402 facilitator
// (supports eip155:133 and eip155:177 per its /supported, checked 2026-12-01). Status values follow HSP:
// order-created -> payment-prepared -> payment-finalized | payment-failed.
// When the official HSP QA gateway is reachable from an allowlisted host, scripts/hsp-live.mjs runs the same cart through HSP's own MCP tools.
import { keccak256, toHex, stringToBytes } from "viem";

export const HSP_NETWORKS = {
  "hashkey-testnet": { chain_id: 133, caip2: "eip155:133", rpc: "https://testnet.hsk.xyz", explorer: "https://testnet-explorer.hskchain.net",
    tokens: [{ symbol: "USDC", address: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6", decimals: 6, payment_protocol: "eip3009", eip712: { name: "USD Coin", version: "2" } }] },
  "hashkey": { chain_id: 177, caip2: "eip155:177", rpc: "https://mainnet.hsk.xyz", explorer: "https://hashkey.blockscout.com",
    tokens: [{ symbol: "USDC.e", address: "0x054ed45810DbBAb8B27668922D110669c9D88D0a", decimals: 6, payment_protocol: "eip3009", eip712: { name: "Bridged USDC", version: "2" } }] },
};
const TTL = 900; // cart_expiry: 15 minutes
const TYPES = { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] };

export const chainConfig = (cfg) => ({ protocol: "HSP-compatible AP2 (Cart Mandate + Payment Mandate)", settlement: "EIP-3009 on HashKey Chain via x402 facilitator", pay_to: cfg.PAY_TO,
  networks: Object.entries(HSP_NETWORKS).map(([network, n]) => ({ network, chain_id: n.chain_id, rpc: n.rpc, explorer: n.explorer, tokens: n.tokens.map(({ eip712, ...t }) => ({ ...t, eip712_domain: eip712 })) })) });

const kvKey = (id) => "hsp:order:" + id;
// Orders live in a Durable Object (strongly consistent, one object per order id); falls back to KV/memory in local tests.
const stub = (env, id) => env.HSP_ORDERS.get(env.HSP_ORDERS.idFromName(id));
async function load(env, id) {
  if (env.HSP_ORDERS) { const r = await stub(env, id).fetch("https://do/get"); return r.status === 200 ? r.json() : null; }
  const s = env.MEDIA && await env.MEDIA.get(kvKey(id)); return s ? JSON.parse(s) : null; }
async function save(env, o) { const id = o.cart_mandate.contents.id;
  if (env.HSP_ORDERS) { await stub(env, id).fetch("https://do/put", { method: "POST", body: JSON.stringify(o) }); return; }
  await env.MEDIA.put(kvKey(id), JSON.stringify(o), { expirationTtl: 86400 }); }
export class HspOrder {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/put") { await this.state.storage.put("o", await req.text()); return new Response("ok"); }
    const v = await this.state.storage.get("o"); return v ? new Response(v, { headers: { "content-type": "application/json" } }) : new Response("{}", { status: 404 });
  }
}
const net = (name) => { const n = HSP_NETWORKS[name || "hashkey-testnet"]; if (!n) throw new HspError("network must be hashkey-testnet or hashkey", 400); return [name || "hashkey-testnet", n]; };
export class HspError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

// create_order: build + store the Cart Mandate for one paid route call.
export async function createOrder(env, cfg, origin, routes, body) {
  const route = String(body.route || ""); const r = routes[route];
  if (!r) throw new HspError("route must be one of " + Object.keys(routes).join(", "));
  const [network, n] = net(body.network); const t = n.tokens[0];
  const id = "HSKDESK-" + crypto.randomUUID();
  const exp = new Date(Date.now() + TTL * 1000).toISOString();
  const value = String(Math.round(r.price * 10 ** t.decimals));
  const params = body.params && typeof body.params === "object" ? body.params : {};
  const cart = { contents: { id, cart_expiry: exp, merchant_name: "HSK Agent Desk",
      payment_request: { method_data: [{ supported_methods: ["https://www.x402.org/"], data: { x402Version: 2, scheme: "exact", network: n.caip2, chainId: n.chain_id, asset: t.address, pay_to: cfg.PAY_TO, amount: value, payment_protocol: t.payment_protocol } }],
        details: { id: id + ":item", description: r.summary, display_items: [{ label: `${route} ${JSON.stringify(params)}`, amount: { currency: "USD", value: r.price.toFixed(6) } }], total: { label: "HSK Agent Desk", amount: { currency: "USD", value: r.price.toFixed(6) } } } } },
    amount: { value: r.price.toFixed(6), currency: "USD" } };
  const o = { status: "order-created", network, route, params, cart_mandate: cart, created_at: new Date().toISOString(), links: { prepare: `${origin}/v1/hsp/orders/${id}/prepare`, submit: `${origin}/v1/hsp/orders/${id}/submit`, query: `${origin}/v1/hsp/orders/${id}` } };
  await save(env, o); return o;
}

// prepare_payment: return the exact EIP-712 the payer must sign (the Payment Mandate), bound to this cart via nonce = keccak256(cart id).
export async function preparePayment(env, cfg, id, body) {
  const o = await load(env, id); if (!o) throw new HspError("order not found", 404);
  if (o.status === "payment-finalized") throw new HspError("order already paid", 409);
  const payer = String(body.payer || ""); if (!/^0x[0-9a-fA-F]{40}$/.test(payer)) throw new HspError("payer must be a 0x address");
  const md = o.cart_mandate.contents.payment_request.method_data[0].data; const [, n] = net(o.network); const t = n.tokens[0];
  const validBefore = String(Math.floor(Date.parse(o.cart_mandate.contents.cart_expiry) / 1000));
  if (+validBefore <= Date.now() / 1000) throw new HspError("cart expired, create a new order", 410);
  const message = { from: payer, to: md.pay_to, value: md.amount, validAfter: "0", validBefore, nonce: keccak256(stringToBytes(id)) };
  o.status = "payment-prepared"; o.payer = payer; o.payment_mandate_request = message; await save(env, o);
  return { order_id: id, status: o.status, sign: { domain: { ...t.eip712, chainId: n.chain_id, verifyingContract: t.address }, types: TYPES, primaryType: "TransferWithAuthorization", message } };
}

// finalize + submit: accept the signed Payment Mandate, verify, deliver, settle on-chain, record payment-finalized.
export async function submitPayment(env, cfg, id, body, fac, run) {
  const o = await load(env, id); if (!o) throw new HspError("order not found", 404);
  if (o.status === "payment-finalized") return o;
  if (!o.payment_mandate_request) throw new HspError("call prepare first", 409);
  const sig = String(body.signature || ""); if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new HspError("signature must be a 65-byte 0x hex EIP-712 signature");
  const md = o.cart_mandate.contents.payment_request.method_data[0].data; const [, n] = net(o.network); const t = n.tokens[0];
  const accepted = { scheme: "exact", network: md.network, amount: md.amount, asset: md.asset, payTo: md.pay_to, maxTimeoutSeconds: TTL, extra: t.eip712 };
  const payload = { x402Version: 2, resource: { url: o.links.query, description: o.cart_mandate.contents.payment_request.details.description, mimeType: "application/json" }, accepted, payload: { signature: sig, authorization: o.payment_mandate_request } };
  const v = await fac(cfg, "verify", payload, accepted);
  if (!v.ok || v.body?.isValid === false) { o.status = "payment-failed"; o.error = "verify_failed: " + (v.body?.invalidReason || v.body?.error || v.status); await save(env, o); return o; }
  let result; try { result = await run(o.route, o.params); } catch (e) { o.status = "payment-failed"; o.error = "delivery_failed (not charged): " + String(e.message || e); await save(env, o); return o; }
  const s = await fac(cfg, "settle", payload, accepted);
  if (!s.ok || s.body?.success === false) { o.status = "payment-failed"; o.error = "settlement_failed: " + (s.body?.errorReason || s.body?.error || s.status); await save(env, o); return o; }
  const tx = s.body.transaction || s.body.txHash;
  o.status = "payment-finalized"; o.signature = sig; o.settlement = { tx, network: o.network, chain_id: n.chain_id, explorer: `${n.explorer}/tx/${tx}`, payer: s.body.payer || o.payer, at: new Date().toISOString() };
  o.result = result; await save(env, o); return o;
}
export async function queryPayment(env, id) { const o = await load(env, id); if (!o) throw new HspError("order not found", 404); return o; }
export { TYPES as HSP_TYPES, toHex };
