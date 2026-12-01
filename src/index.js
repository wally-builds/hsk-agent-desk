// HSK Agent Desk — pay-per-call HashKey Chain intelligence for AI agents.
// x402 v2 ("exact", EIP-3009). Accepts USDC on HashKey Chain (eip155:177, Bridged USDC) AND USDC on Base.
// Verify/settle via the Ultravioleta DAO facilitator (no fee, no account, no API key; supports eip155:177 per /supported, checked 2026-12-01).
import { quote, pools, token, wallet, receipt, InputError, TOKENS, ADDR } from "./chain.js";
export { HspOrder } from "./hsp.js";
import { chainConfig, createOrder, preparePayment, submitPayment, queryPayment, HspError } from "./hsp.js";

const SERVICE = "HSK Agent Desk";
const DEF = {
  PAY_TO: "0xcC4c47c0DaD2D45776184E10A2D24075b81aB23F",
  FACILITATOR_URL: "https://facilitator.ultravioletadao.xyz",
};
const NETS = {
  "eip155:177": { asset: "0x054ed45810DbBAb8B27668922D110669c9D88D0a", extra: { name: "Bridged USDC", version: "2" }, label: "USDC on HashKey Chain" },
  "eip155:8453": { asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", extra: { name: "USD Coin", version: "2" }, label: "USDC on Base" },
};
const ABOUT = "Pay-per-call HashKey Chain data for AI agents: HSKSwap V3 quotes, pool liquidity, token safety grade, wallet balances, and free A2A settlement receipts. Pay with x402 in USDC on HashKey Chain or Base. No signup, no API key. Errors are not charged.";

const ROUTES = {
  "/v1/quote": { price: 0.002, summary: "Best HSKSwap V3 single-hop quote (all fee tiers) for tokenIn->tokenOut", fn: quote,
    params: { tokenIn: "symbol (HSK, USDT, USDC, WETH, WBTC) or 0x address", tokenOut: "symbol or 0x address", amount: "decimal amount of tokenIn (default 1)" }, example: { tokenIn: "HSK", tokenOut: "USDT", amount: "100" } },
  "/v1/pools": { price: 0.003, summary: "Live reserves of the main HSKSwap V3 pools", fn: pools, params: {}, example: {} },
  "/v1/token": { price: 0.01, summary: "Token safety grade on HashKey Chain: ERC-20 checks, owner, upgradeable proxy, HSKSwap liquidity", fn: token,
    params: { address: "0x token contract on HashKey Chain" }, example: { address: "0xF1B50eD67A9e2CC94Ad3c477779E2d4cBfFf9029" } },
  "/v1/wallet": { price: 0.002, summary: "HSK + major token balances and tx count of a HashKey Chain address", fn: wallet,
    params: { address: "0x address" }, example: { address: "0x103040545AC5031A11E8C03dd11324C7333a13C7" } },
};
const FREE = { "/v1/receipt": { summary: "Free: verify an A2A/x402 settlement tx on HashKey Chain (USDC transfers + EIP-3009 authorization)", fn: receipt, params: { tx: "0x tx hash" } } };

const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o, null, 2), { status: s, headers: { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE", ...h } });
const b64 = (o) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))));
const unb64 = (s) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));

function accepts(r, cfg) {
  return Object.entries(NETS).map(([network, n]) => ({ scheme: "exact", network, amount: String(Math.round(r.price * 1e6)), asset: n.asset, payTo: cfg.PAY_TO, maxTimeoutSeconds: 300, extra: n.extra }));
}
function v1accepts(r, cfg, url) {
  return Object.entries(NETS).map(([network, n]) => ({ scheme: "exact", network: network === "eip155:177" ? "hashkey" : "base", maxAmountRequired: String(Math.round(r.price * 1e6)), resource: url,
    description: r.summary, mimeType: "application/json", payTo: cfg.PAY_TO, maxTimeoutSeconds: 300, asset: n.asset, extra: n.extra }));
}
function challenge(path, r, cfg, url, error) {
  const body = { x402Version: 2, error: error || "Payment required", resource: { url, description: r.summary, mimeType: "application/json", serviceName: SERVICE }, accepts: accepts(r, cfg),
    extensions: { bazaar: { info: { input: { type: "http", method: "GET", queryParams: r.example }, output: { type: "json" } } } } };
  return J({ ...body, accepts_v1: v1accepts(r, cfg, url) }, 402, { "PAYMENT-REQUIRED": b64(body), "cache-control": "no-store" });
}
async function fac(cfg, op, payload, req) {
  const res = await fetch(`${cfg.FACILITATOR_URL}/${op}`, { method: "POST", headers: { "content-type": "application/json" }, redirect: "manual",
    body: JSON.stringify({ x402Version: payload.x402Version || 2, paymentPayload: payload, paymentRequirements: req }) });
  const t = await res.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 300) }; }
  return { ok: res.ok, status: res.status, body: j };
}
function pickReq(payload, r, cfg, url) {
  const acc = payload.accepted || {};
  const net = acc.network || payload.network;
  const norm = net === "hashkey" ? "eip155:177" : net === "base" ? "eip155:8453" : net;
  const req = accepts(r, cfg).find((a) => a.network === norm);
  if (!req) return null;
  if (payload.x402Version === 1) return v1accepts(r, cfg, url).find((a) => a.network === (norm === "eip155:177" ? "hashkey" : "base"));
  return req;
}

async function input(req, url) {
  const q = Object.fromEntries(url.searchParams);
  if (req.method !== "POST") return q;
  try { const b = await req.clone().json(); return b && typeof b === "object" && !Array.isArray(b) ? { ...q, ...b } : q; } catch { return q; }
}

function index(origin, cfg) {
  return { name: SERVICE, description: ABOUT, chain: "HashKey Chain (177)", payment: { protocol: "x402 v2 exact (EIP-3009)", networks: Object.entries(NETS).map(([k, v]) => ({ network: k, asset: v.asset, label: v.label })), pay_to: cfg.PAY_TO, facilitator: cfg.FACILITATOR_URL },
    paid: Object.fromEntries(Object.entries(ROUTES).map(([p, r]) => [p, { price_usdc: r.price, summary: r.summary, params: r.params, example: `${origin}${p}?${new URLSearchParams(r.example)}` }])),
    free: { "/v1/receipt": FREE["/v1/receipt"].summary, "/v1/hsp/chain-config": "HSP A2A flow: chain config; POST /v1/hsp/orders (Cart Mandate) -> /prepare -> /submit (Payment Mandate) -> GET /v1/hsp/orders/{id}", "/demo": "Free live HSK->USDT quote sample", "/mcp": "MCP (streamable HTTP)", "/.well-known/x402": "x402 discovery", "/openapi.json": "OpenAPI", "/llms.txt": "LLM summary" },
    contracts: ADDR, tokens: Object.fromEntries(Object.entries(TOKENS).filter(([k]) => !["HSK", "USDC"].includes(k)).map(([k, v]) => [k, v.address])) };
}
function llms(origin) {
  const l = [`# ${SERVICE}`, "", `> ${ABOUT}`, "", "## Paid (x402 v2, USDC on HashKey Chain eip155:177 or Base eip155:8453)", ""];
  for (const [p, r] of Object.entries(ROUTES)) l.push(`- [${p}](${origin}${p}?${new URLSearchParams(r.example)}): ${r.summary}. $${r.price}`);
  l.push("", "## Free", "", `- [${origin}/v1/receipt?tx=0x...](${origin}/v1/receipt): verify a HashKey Chain settlement`, `- [${origin}/demo](${origin}/demo)`, `- [${origin}/mcp](${origin}/mcp)`, "");
  return l.join("\n");
}
function openapi(origin, cfg) {
  const paths = {};
  for (const [p, r] of Object.entries(ROUTES)) paths[p] = { get: { summary: r.summary, parameters: Object.entries(r.params).map(([n, d]) => ({ name: n, in: "query", required: n !== "amount", schema: { type: "string" }, description: d })),
    "x-x402": { price: r.price, asset: "USDC", networks: Object.keys(NETS), payTo: cfg.PAY_TO, scheme: "exact" }, responses: { 200: { description: "Result" }, 400: { description: "Invalid input (not charged)" }, 402: { description: "Payment required" }, 502: { description: "Upstream failed (not charged)" } } } };
  paths["/v1/receipt"] = { get: { summary: FREE["/v1/receipt"].summary, parameters: [{ name: "tx", in: "query", required: true, schema: { type: "string" } }], responses: { 200: { description: "Receipt" } } } };
  return { openapi: "3.1.0", info: { title: SERVICE, version: "1.0.0", description: ABOUT }, servers: [{ url: origin }], paths };
}

const toolName = (p) => "hsk_" + p.replace("/v1/", "");
const MCP_TOOLS = (origin) => [
  { name: "pricing", description: "List paid endpoints, prices and example URLs. Free.", inputSchema: { type: "object", properties: {} } },
  { name: "hsk_receipt", description: FREE["/v1/receipt"].summary, inputSchema: { type: "object", properties: { tx: { type: "string" } }, required: ["tx"] } },
  { name: "get_chain_config", description: "HSP: networks/tokens this receiving agent settles on (HashKey Chain testnet 133 and mainnet 177, USDC EIP-3009).", inputSchema: { type: "object", properties: {} } },
  { name: "create_order", description: "HSP: create a Cart Mandate (payment terms) for one paid call.", inputSchema: { type: "object", properties: { route: { type: "string", enum: Object.keys(ROUTES) }, params: { type: "object" }, network: { type: "string", enum: ["hashkey-testnet", "hashkey"] } }, required: ["route"] } },
  { name: "prepare_payment", description: "HSP: get the EIP-712 TransferWithAuthorization the payer wallet must sign (Payment Mandate), bound to the cart.", inputSchema: { type: "object", properties: { order_id: { type: "string" }, payer: { type: "string" } }, required: ["order_id", "payer"] } },
  { name: "submit_payment", description: "HSP: submit the signed Payment Mandate; verifies, delivers the data, settles on-chain on HashKey Chain.", inputSchema: { type: "object", properties: { order_id: { type: "string" }, signature: { type: "string" } }, required: ["order_id", "signature"] } },
  { name: "query_payment", description: "HSP: order status (order-created, payment-prepared, payment-finalized, payment-failed) and settlement tx.", inputSchema: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] } },
  { name: "hsk_demo_quote", description: "Free live sample: 1 HSK -> USDT quote on HSKSwap V3.", inputSchema: { type: "object", properties: {} } },
  ...Object.entries(ROUTES).map(([p, r]) => ({ name: toolName(p), description: `${r.summary}. Paid via x402: $${r.price} USDC (HashKey Chain or Base). Returns the ready-to-call URL for an x402 client.`,
    inputSchema: { type: "object", properties: Object.fromEntries(Object.entries(r.params).map(([k, d]) => [k, { type: "string", description: d }])) } })),
];
async function mcp(req, origin, cfg, env) {
  if (req.method === "GET") return J({ name: SERVICE, transport: "streamable-http", usage: "POST JSON-RPC 2.0", tools: MCP_TOOLS(origin).map((t) => t.name) });
  let msg; try { msg = await req.json(); } catch { return J({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400); }
  const ok = (id, result) => ({ jsonrpc: "2.0", id, result }), err = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  const txt = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }], structuredContent: o });
  const one = async (m) => {
    if (!m || m.jsonrpc !== "2.0") return err(m?.id ?? null, -32600, "invalid request");
    if (m.id === undefined) return null;
    if (m.method === "initialize") return ok(m.id, { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "hsk-agent-desk", title: SERVICE, version: "1.0.0" }, instructions: ABOUT });
    if (m.method === "ping") return ok(m.id, {});
    if (m.method === "tools/list") return ok(m.id, { tools: MCP_TOOLS(origin) });
    if (m.method === "tools/call") {
      const n = m.params?.name, a = m.params?.arguments || {};
      try {
        if (n === "pricing") return ok(m.id, txt(index(origin, cfg).paid));
        if (n === "hsk_receipt") return ok(m.id, txt(await receipt(a)));
        if (n === "get_chain_config") return ok(m.id, txt(chainConfig(cfg)));
        if (n === "create_order") return ok(m.id, txt(await createOrder(env, cfg, origin, ROUTES, a)));
        if (n === "prepare_payment") return ok(m.id, txt(await preparePayment(env, cfg, a.order_id, a)));
        if (n === "submit_payment") return ok(m.id, txt(await submitPayment(env, cfg, a.order_id, a, fac, async (route, args) => { const r = ROUTES[route]; if (r.fn !== pools) await validate(r, args); return r.fn(args); })));
        if (n === "query_payment") return ok(m.id, txt(await queryPayment(env, a.order_id)));
        if (n === "hsk_demo_quote") return ok(m.id, txt(await quote({ tokenIn: "HSK", tokenOut: "USDT", amount: "1" })));
        const hit = Object.entries(ROUTES).find(([p]) => toolName(p) === n); if (!hit) return err(m.id, -32602, "unknown tool");
        const [p, r] = hit;
        return ok(m.id, txt({ payment_required: true, protocol: "x402 v2", price_usdc: r.price, networks: Object.keys(NETS), pay_to: cfg.PAY_TO, method: "GET", url: `${origin}${p}?${new URLSearchParams(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, String(v)])))}` }));
      } catch (e) { return ok(m.id, { isError: true, content: [{ type: "text", text: String(e.message || e) }] }); }
    }
    return err(m.id, -32601, "method not found");
  };
  if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(one))).filter(Boolean); return out.length ? J(out) : new Response(null, { status: 202 }); }
  const out = await one(msg); return out ? J(out) : new Response(null, { status: 202 });
}

const PAGE = (origin) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${SERVICE}</title>
<style>body{font:15px/1.55 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;color:#111}code,pre{background:#f3f3f3;padding:2px 5px;border-radius:4px}pre{padding:12px;overflow:auto}td,th{padding:4px 8px;border-bottom:1px solid #eee;text-align:left}</style>
<h1>${SERVICE}</h1><p>${ABOUT}</p><h2>Paid endpoints</h2><table><tr><th>Path</th><th>Price</th><th>What</th></tr>
${Object.entries(ROUTES).map(([p, r]) => `<tr><td><code>${p}</code></td><td>$${r.price}</td><td>${r.summary}</td></tr>`).join("")}</table>
<h2>Free</h2><ul><li><a href="/demo">/demo</a> live HSK→USDT quote</li><li><code>/v1/receipt?tx=0x…</code> verify a HashKey Chain settlement</li><li><a href="/mcp">/mcp</a> MCP server · <a href="/.well-known/x402">/.well-known/x402</a> · <a href="/openapi.json">/openapi.json</a> · <a href="/llms.txt">/llms.txt</a></li></ul>
<h2>Pay from an agent</h2><pre>import { wrapFetchWithPayment } from "@x402/fetch";
const res = await wrapFetchWithPayment(fetch, client)("${origin}/v1/quote?tokenIn=HSK&tokenOut=USDT&amount=100");</pre>
<p>Settles gasless via EIP-3009 in USDC on HashKey Chain (<code>eip155:177</code>) or Base. Facilitator: Ultravioleta DAO. Invalid input returns 400 before payment; upstream failures return 502 and are not settled.</p>`;

export default {
  async fetch(req, env = {}) {
    const cfg = { ...DEF, ...env };
    const url = new URL(req.url); const p = url.pathname; const origin = url.origin;
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE" } });
    try {
      if (p === "/") return (req.headers.get("accept") || "").includes("text/html") ? new Response(PAGE(origin), { headers: { "content-type": "text/html; charset=utf-8" } }) : J(index(origin, cfg));
      if (p === "/demo.mp4" && env.MEDIA) {
        const buf = await env.MEDIA.get("demo.mp4", "arrayBuffer");
        if (!buf) return J({ error: "not_found" }, 404);
        const size = buf.byteLength; const rg = req.headers.get("range");
        const base = { "content-type": "video/mp4", "accept-ranges": "bytes", "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" };
        const m = rg && /bytes=(\d*)-(\d*)/.exec(rg);
        if (m) { let a = m[1] ? +m[1] : size - +m[2]; let b = m[1] && m[2] ? +m[2] : size - 1; if (!m[1]) b = size - 1; if (a >= size || a > b) return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${size}` } }); b = Math.min(b, size - 1);
          return new Response(buf.slice(a, b + 1), { status: 206, headers: { ...base, "content-range": `bytes ${a}-${b}/${size}`, "content-length": String(b - a + 1) } }); }
        return new Response(buf, { headers: { ...base, "content-length": String(size) } });
      }
      if (p === "/video") return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HSK Agent Desk demo video</title><body style="margin:0;background:#0b1020;color:#e5e7eb;font-family:system-ui;text-align:center"><h1 style="font-size:20px;padding:12px">HSK Agent Desk: demo (1:41)</h1><video src="/demo.mp4" controls playsinline preload="metadata" style="width:100%;max-width:1100px"></video><p><a style="color:#10b981" href="/">Live service</a> · <a style="color:#10b981" href="/demo.mp4">Download MP4</a></p></body>`, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (p === "/health") return J({ ok: true, service: SERVICE });
      if (p === "/llms.txt") return new Response(llms(origin), { headers: { "content-type": "text/plain; charset=utf-8" } });
      if (p === "/openapi.json") return J(openapi(origin, cfg));
      if (p === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      if (p === "/mcp") return mcp(req, origin, cfg, env);
      if (p === "/.well-known/mcp.json") return J({ name: SERVICE, description: ABOUT, transport: "streamable-http", url: origin + "/mcp" });
      if (p === "/.well-known/x402") return J({ x402Version: 2, service: SERVICE, description: ABOUT, resources: Object.entries(ROUTES).map(([rp, r]) => ({ resource: origin + rp, type: "http", method: "GET", description: r.summary, price: r.price, accepts: accepts(r, cfg), example: `${origin}${rp}?${new URLSearchParams(r.example)}`, metadata: { category: "crypto", tags: ["hashkey", "hsk", "dex", "quote", "token-safety", "a2a"] } })) });
      if (p === "/demo") return J({ demo: true, ...(await quote({ tokenIn: "HSK", tokenOut: "USDT", amount: "1" })) });
      if (p === "/v1/receipt") return J(await receipt(Object.fromEntries(url.searchParams)));
      if (p.startsWith("/v1/hsp")) {
        try {
          if (p === "/v1/hsp/chain-config") return J(chainConfig(cfg));
          const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
          if (p === "/v1/hsp/orders" && req.method === "POST") return J(await createOrder(env, cfg, origin, ROUTES, body), 201);
          const m = /^\/v1\/hsp\/orders\/([A-Za-z0-9-]+)(\/(prepare|submit))?$/.exec(p);
          if (m && !m[3]) return J(await queryPayment(env, m[1]));
          if (m && m[3] === "prepare" && req.method === "POST") return J(await preparePayment(env, cfg, m[1], body));
          if (m && m[3] === "submit" && req.method === "POST") {
            const o = await submitPayment(env, cfg, m[1], body, fac, async (route, args) => { const r = ROUTES[route]; if (r.fn !== pools) await validate(r, args); return r.fn(args); });
            return J(o, o.status === "payment-finalized" ? 200 : 402);
          }
          return J({ error: "not_found", see: origin + "/v1/hsp/chain-config" }, 404);
        } catch (e) { if (e instanceof HspError) return J({ error: e.message }, e.status); throw e; }
      }
      const r = ROUTES[p];
      if (!r) return J({ error: "not_found", see: origin + "/" }, 404);
      const hdr = req.headers.get("payment-signature") || req.headers.get("x-payment");
      const full = origin + p;
      if (!hdr) return challenge(p, r, cfg, full);
      const args = await input(req, url);
      try { if (r.fn !== pools) await validate(r, args); } catch (e) { if (e instanceof InputError) return J({ error: e.message, charged: false }, 400); throw e; }
      let payload; try { payload = unb64(hdr); } catch { return challenge(p, r, cfg, full, "malformed payment header"); }
      const preq = pickReq(payload, r, cfg, full);
      if (!preq) return challenge(p, r, cfg, full, "unsupported network");
      const v = await fac(cfg, "verify", payload, preq);
      if (!v.ok || v.body?.isValid === false) return challenge(p, r, cfg, full, "verify_failed: " + (v.body?.invalidReason || v.body?.error || v.status));
      let out; try { out = await r.fn(args); } catch (e) { if (e instanceof InputError) return J({ error: e.message, charged: false }, 400); return J({ error: "upstream_failed", detail: String(e.message || e), charged: false }, 502); }
      const s = await fac(cfg, "settle", payload, preq);
      if (!s.ok || s.body?.success === false) return J({ error: "settlement_failed", reason: s.body?.errorReason || s.body?.error || s.status, charged: false }, 402);
      const pr = { success: true, transaction: s.body.transaction || s.body.txHash, network: preq.network, payer: s.body.payer };
      return J(out, 200, { "PAYMENT-RESPONSE": b64(pr), "X-PAYMENT-RESPONSE": b64(pr) });
    } catch (e) {
      if (e instanceof InputError) return J({ error: e.message, charged: false }, 400);
      return J({ error: "internal", detail: String(e.message || e), charged: false }, 502);
    }
  },
};
async function validate(r, a) {
  const { isAddress } = await import("viem");
  if (r.fn === quote) { if (!a.tokenIn || !a.tokenOut) throw new InputError("tokenIn and tokenOut required"); if (a.amount != null && !/^\d+(\.\d+)?$/.test(String(a.amount))) throw new InputError("amount must be a positive decimal"); }
  if ((r.fn === token || r.fn === wallet) && !isAddress(String(a.address || ""))) throw new InputError("address must be a 0x address");
}
