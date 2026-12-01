// HSP flow test: create_order -> prepare_payment -> sign (local throwaway wallet) -> submit_payment -> query_payment.
// Usage: node hsptest.mjs [base_url]   (default: in-process worker with in-memory KV)
import w from "./src/index.js";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
const BASE = process.argv[2];
const mem = new Map(); const env = { MEDIA: { get: async (k) => mem.get(k) ?? null, put: async (k, v) => { mem.set(k, v); } } };
const call = async (path, body) => { const init = body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {};
  const r = BASE ? await fetch(BASE + path, init) : await w.fetch(new Request("https://hsk-agent-desk.tariffdata.workers.dev" + path, init), env); return [r.status, await r.json()]; };
const key = process.env.PAYER_KEY || generatePrivateKey(); const acct = privateKeyToAccount(key);
let [s, cc] = await call("/v1/hsp/chain-config"); console.log("chain-config", s, cc.networks.map((n) => n.network + ":" + n.chain_id).join(","));
let [s1, o] = await call("/v1/hsp/orders", { route: "/v1/quote", params: { tokenIn: "HSK", tokenOut: "USDT", amount: "1" }, network: process.env.NET || "hashkey-testnet" });
console.log("create_order", s1, o.status, o.cart_mandate?.contents.id, o.cart_mandate?.amount);
const id = o.cart_mandate.contents.id;
let [s2, pr] = await call(`/v1/hsp/orders/${id}/prepare`, { payer: acct.address }); console.log("prepare_payment", s2, pr.status, pr.sign?.domain);
const m = pr.sign.message; const sig = await acct.signTypedData({ ...pr.sign, message: { ...m, value: BigInt(m.value), validAfter: BigInt(m.validAfter), validBefore: BigInt(m.validBefore) } });
let [s3, f] = await call(`/v1/hsp/orders/${id}/submit`, { signature: sig }); console.log("submit_payment", s3, f.status, f.error || "", f.settlement || "");
let [s4, q] = await call(`/v1/hsp/orders/${id}`); console.log("query_payment", s4, q.status);
let [s5] = await call(`/v1/hsp/orders/nope`); let [s6, bad] = await call("/v1/hsp/orders", { route: "/x" }); console.log("neg", s5, s6, bad.error?.slice(0, 40));
if (f.status === "payment-finalized") console.log("RESULT", JSON.stringify(f.result).slice(0, 200));
