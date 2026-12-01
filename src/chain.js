// HashKey Chain (177) read-only intelligence via public RPC + HSKSwap V3 (addresses from @hskswap/smart-order-router, verified on-chain 2026-12-01).
import { createPublicClient, http, fallback, parseAbi, formatUnits, parseUnits, isAddress, getAddress } from "viem";

export const HSK = { id: 177, name: "HashKey Chain", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: ["https://mainnet.hsk.xyz"] } } };
export const ADDR = {
  factory: "0x972cA9D1662F5e029cD18327D29026532E84c742",
  quoter: "0x603f70466fDdbE3F238220B9a74FFF419a2BbFDD",
  router: "0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3",
};
export const TOKENS = {
  HSK: { address: "0xB210D2120d57b758EE163cFfb43e73728c471Cf1", decimals: 18, note: "WHSK (wrapped native)" },
  WHSK: { address: "0xB210D2120d57b758EE163cFfb43e73728c471Cf1", decimals: 18 },
  USDT: { address: "0xF1B50eD67A9e2CC94Ad3c477779E2d4cBfFf9029", decimals: 6 },
  "USDC.E": { address: "0x054ed45810DbBAb8B27668922D110669c9D88D0a", decimals: 6 },
  USDC: { address: "0x054ed45810DbBAb8B27668922D110669c9D88D0a", decimals: 6 },
  WETH: { address: "0xefd4bc9afd210517803f293ababd701caeecdfd0", decimals: 18 },
  WBTC: { address: "0x6119ca49a79f5825c8b345f8d7ac36b272565b14", decimals: 8 },
};
const FEES = [100, 500, 3000, 10000];
const ZERO = "0x0000000000000000000000000000000000000000";
const ERC = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)", "function name() view returns (string)",
  "function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function owner() view returns (address)"]);
const FAC = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const QUO = parseAbi(["function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)"]);

export class InputError extends Error {}
let client;
export const pc = () => (client ??= createPublicClient({ chain: HSK, transport: fallback([http("https://hashkey.drpc.org", { timeout: 12000, retryCount: 1 }), http("https://mainnet.hsk.xyz", { timeout: 12000, retryCount: 1, fetchOptions: { headers: { "user-agent": "hsk-agent-desk/1.0" } } })]) }));

export function resolveToken(t) {
  if (!t) throw new InputError("token required (symbol like HSK/USDT/WETH/WBTC/USDC or 0x address)");
  const s = String(t).trim();
  if (TOKENS[s.toUpperCase()]) return { symbol: s.toUpperCase() === "HSK" ? "WHSK" : s.toUpperCase(), ...TOKENS[s.toUpperCase()] };
  if (isAddress(s)) return { address: getAddress(s) };
  throw new InputError(`unknown token '${s}'`);
}
async function meta(tok) {
  if (tok.decimals != null && tok.symbol) return tok;
  const c = pc();
  const [decimals, symbol] = await Promise.all([c.readContract({ address: tok.address, abi: ERC, functionName: "decimals" }),
    c.readContract({ address: tok.address, abi: ERC, functionName: "symbol" }).catch(() => "?")]);
  return { ...tok, decimals: Number(decimals), symbol };
}

export async function quote({ tokenIn, tokenOut, amount }) {
  const a = await meta(resolveToken(tokenIn)), b = await meta(resolveToken(tokenOut));
  if (a.address.toLowerCase() === b.address.toLowerCase()) throw new InputError("tokenIn and tokenOut are the same");
  const amt = String(amount ?? "1"); if (!/^\d+(\.\d+)?$/.test(amt) || Number(amt) <= 0) throw new InputError("amount must be a positive decimal");
  const amountIn = parseUnits(amt, a.decimals);
  const c = pc();
  const routes = await Promise.all(FEES.map(async (fee) => {
    const pool = await c.readContract({ address: ADDR.factory, abi: FAC, functionName: "getPool", args: [a.address, b.address, fee] });
    if (pool === ZERO) return null;
    try {
      const r = await c.simulateContract({ address: ADDR.quoter, abi: QUO, functionName: "quoteExactInputSingle", args: [{ tokenIn: a.address, tokenOut: b.address, amountIn, fee, sqrtPriceLimitX96: 0n }] });
      return { fee, pool, amountOut: formatUnits(r.result[0], b.decimals), gasEstimate: r.result[3].toString() };
    } catch { return { fee, pool, amountOut: null, error: "no_liquidity_or_revert" }; }
  }));
  const ok = routes.filter((r) => r && r.amountOut != null).sort((x, y) => Number(y.amountOut) - Number(x.amountOut));
  return { chain: "hashkey", chainId: 177, dex: "HSKSwap V3", tokenIn: { symbol: a.symbol, address: a.address }, tokenOut: { symbol: b.symbol, address: b.address },
    amountIn: amt, best: ok[0] || null, routes: routes.filter(Boolean), router: ADDR.router, quoter: ADDR.quoter, at: new Date().toISOString(),
    note: ok[0] ? "Single-hop exact-input quote from on-chain QuoterV2. Execute via SwapRouter02; apply your own slippage limit." : "No single-hop HSKSwap V3 pool with liquidity for this pair." };
}

const MAJORS = ["WHSK", "USDT", "USDC.E", "WETH", "WBTC"];
export async function pools() {
  const c = pc(); const out = [];
  const pairs = [["WHSK", "USDT"], ["WHSK", "USDC.E"], ["WETH", "USDT"], ["WBTC", "USDT"], ["USDC.E", "USDT"], ["WETH", "WHSK"], ["WBTC", "WHSK"]];
  await Promise.all(pairs.flatMap(([x, y]) => FEES.map(async (fee) => {
    const A = TOKENS[x], B = TOKENS[y];
    const pool = await c.readContract({ address: ADDR.factory, abi: FAC, functionName: "getPool", args: [A.address, B.address, fee] });
    if (pool === ZERO) return;
    const [ra, rb] = await Promise.all([c.readContract({ address: A.address, abi: ERC, functionName: "balanceOf", args: [pool] }), c.readContract({ address: B.address, abi: ERC, functionName: "balanceOf", args: [pool] })]);
    out.push({ pair: `${x}/${y}`, fee, pool, reserves: { [x]: formatUnits(ra, A.decimals), [y]: formatUnits(rb, B.decimals) } });
  })));
  out.sort((p, q) => p.pair.localeCompare(q.pair) || p.fee - q.fee);
  return { chain: "hashkey", chainId: 177, dex: "HSKSwap V3", pools: out, at: new Date().toISOString(), note: "Reserves = token balances held by each pool contract (on-chain, live)." };
}

export async function token({ address }) {
  if (!isAddress(String(address || ""))) throw new InputError("address must be a 0x token contract address on HashKey Chain");
  const a = getAddress(address); const c = pc();
  const code = await c.getCode({ address: a });
  if (!code || code === "0x") return { chain: "hashkey", address: a, is_contract: false, grade: "F", red_flags: ["not_a_contract"], at: new Date().toISOString() };
  const r = (fn, args) => c.readContract({ address: a, abi: ERC, functionName: fn, args }).catch(() => null);
  const [name, symbol, decimals, supply, owner, impl] = await Promise.all([r("name"), r("symbol"), r("decimals"), r("totalSupply"), r("owner"),
    c.getStorageAt({ address: a, slot: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" }).catch(() => null)]);
  const flags = []; const info = [];
  if (decimals == null || supply == null) flags.push("not_erc20_compliant");
  const isProxy = impl && BigInt(impl) !== 0n; if (isProxy) flags.push("upgradeable_proxy");
  if (owner && owner !== ZERO) flags.push("has_owner"); else if (owner === ZERO) info.push("ownership_renounced");
  if (code.length < 2000) info.push("very_small_bytecode");
  // liquidity vs majors on HSKSwap
  const liq = [];
  if (decimals != null) await Promise.all(MAJORS.filter((m) => TOKENS[m].address.toLowerCase() !== a.toLowerCase()).flatMap((m) => FEES.map(async (fee) => {
    const pool = await c.readContract({ address: ADDR.factory, abi: FAC, functionName: "getPool", args: [a, TOKENS[m].address, fee] }).catch(() => ZERO);
    if (pool === ZERO) return;
    const [bt, bm] = await Promise.all([r("balanceOf", [pool]), c.readContract({ address: TOKENS[m].address, abi: ERC, functionName: "balanceOf", args: [pool] }).catch(() => 0n)]);
    liq.push({ quote: m, fee, pool, token_reserve: bt != null ? formatUnits(bt, Number(decimals)) : null, quote_reserve: formatUnits(bm, TOKENS[m].decimals) });
  })));
  const stableLiq = liq.filter((l) => ["USDT", "USDC.E"].includes(l.quote)).reduce((s, l) => s + Number(l.quote_reserve), 0);
  if (!liq.length) flags.push("no_hskswap_pool"); else if (stableLiq < 1000 && !liq.some((l) => l.quote !== "USDT" && l.quote !== "USDC.E" && Number(l.quote_reserve) > 0)) flags.push("thin_liquidity");
  const score = Math.max(0, 100 - 25 * flags.filter((f) => ["not_erc20_compliant", "no_hskswap_pool"].includes(f)).length - 15 * flags.filter((f) => ["upgradeable_proxy", "thin_liquidity"].includes(f)).length - 5 * flags.filter((f) => f === "has_owner").length);
  const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";
  return { chain: "hashkey", chainId: 177, address: a, name, symbol, decimals: decimals != null ? Number(decimals) : null, total_supply: supply != null && decimals != null ? formatUnits(supply, Number(decimals)) : null,
    owner, upgradeable_proxy: !!isProxy, implementation: isProxy ? "0x" + impl.slice(-40) : null, bytecode_bytes: (code.length - 2) / 2,
    hskswap_liquidity: liq, stable_liquidity_usd_approx: Math.round(stableLiq), score, grade, red_flags: flags, info, at: new Date().toISOString(),
    disclaimer: "Automated on-chain heuristic, no sell simulation. Not financial advice." };
}

export async function wallet({ address }) {
  if (!isAddress(String(address || ""))) throw new InputError("address must be a 0x address");
  const a = getAddress(address); const c = pc();
  const native = await c.getBalance({ address: a });
  const toks = await Promise.all(["WHSK", "USDT", "USDC.E", "WETH", "WBTC"].map(async (s) => ({ symbol: s, address: TOKENS[s].address,
    balance: formatUnits(await c.readContract({ address: TOKENS[s].address, abi: ERC, functionName: "balanceOf", args: [a] }), TOKENS[s].decimals) })));
  const nonce = await c.getTransactionCount({ address: a });
  return { chain: "hashkey", chainId: 177, address: a, HSK: formatUnits(native, 18), tokens: toks, tx_count: nonce, can_pay_x402_usdc: Number(toks.find((t) => t.symbol === "USDC.E").balance) > 0, at: new Date().toISOString() };
}

// Verify an x402 / A2A settlement on HashKey Chain: USDC.e Transfer(from,to,value) in a tx receipt.
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const AUTH_USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
export async function receipt({ tx }) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(tx || ""))) throw new InputError("tx must be a 0x 32-byte transaction hash on HashKey Chain");
  const c = pc();
  const r = await c.getTransactionReceipt({ hash: tx }).catch(() => null);
  if (!r) return { chain: "hashkey", tx, found: false };
  const transfers = r.logs.filter((l) => l.topics[0] === TRANSFER && l.topics.length === 3).map((l) => {
    const tok = Object.entries(TOKENS).find(([, t]) => t.address.toLowerCase() === l.address.toLowerCase());
    return { token: tok ? tok[0] : l.address, token_address: l.address, from: getAddress("0x" + l.topics[1].slice(26)), to: getAddress("0x" + l.topics[2].slice(26)),
      amount: tok ? formatUnits(BigInt(l.data), tok[1].decimals) : BigInt(l.data).toString() };
  });
  const eip3009 = r.logs.some((l) => l.topics[0] === AUTH_USED);
  const blk = await c.getBlock({ blockNumber: r.blockNumber }).catch(() => null);
  return { chain: "hashkey", chainId: 177, tx, found: true, status: r.status, block: Number(r.blockNumber), time: blk ? new Date(Number(blk.timestamp) * 1000).toISOString() : null,
    submitted_by: r.from, eip3009_authorization_used: eip3009, transfers, explorer: `https://explorer.hsk.xyz/tx/${tx}` };
}
