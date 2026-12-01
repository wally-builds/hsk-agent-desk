# HSK Agent Desk

Pay-per-call HashKey Chain data for AI agents, paid with x402 in USDC on **HashKey Chain mainnet (eip155:177)** or Base.
Built for the HashKey Chain Horizon Hackathon, track 2 "Agent Payments & A2A Settlement".

Live: https://hsk-agent-desk.tariffdata.workers.dev  (MCP: `/mcp`, discovery: `/.well-known/x402`, `/openapi.json`, `/llms.txt`)

## What an agent can buy
| Endpoint | Price (USDC) | Returns |
|---|---|---|
| `GET /v1/quote?tokenIn=HSK&tokenOut=USDT&amount=100` | 0.002 | Best HSKSwap V3 single-hop quote across all fee tiers, from the on-chain QuoterV2 |
| `GET /v1/pools` | 0.003 | Live reserves of the main HSKSwap V3 pools |
| `GET /v1/token?address=0x...` | 0.01 | Token safety grade: ERC-20 checks, owner, EIP-1967 proxy, HSKSwap liquidity |
| `GET /v1/wallet?address=0x...` | 0.002 | HSK + major token balances, tx count, "can this agent pay x402" flag |
| `GET /v1/receipt?tx=0x...` | free | Verifies an A2A settlement on HashKey Chain: USDC transfers + EIP-3009 `AuthorizationUsed` |
| `GET /demo` | free | Live 1 HSK -> USDT quote |

## How payment works (A2A settlement on HashKey Chain)
1. Agent calls a paid path, gets `402` with a `PAYMENT-REQUIRED` header (x402 v2, scheme `exact`). Two offers: USDC.e on HashKey Chain (`0x054ed45810DbBAb8B27668922D110669c9D88D0a`, EIP-712 domain `Bridged USDC` / `2`) and USDC on Base.
2. Agent signs an EIP-3009 `transferWithAuthorization` (gasless, nothing sent on-chain by the agent) and retries with `PAYMENT-SIGNATURE`.
3. Server verifies with the Ultravioleta DAO facilitator (`/verify`), runs the handler, then settles (`/settle`). Errors (400/502) are never settled.
4. `PAYMENT-RESPONSE` carries the settlement tx; any agent can audit it for free with `/v1/receipt`.

Contract addresses (HashKey Chain 177, verified with `eth_getCode` 2026-12-01): HSKSwap V3 Factory `0x972cA9D1662F5e029cD18327D29026532E84c742`, QuoterV2 `0x603f70466fDdbE3F238220B9a74FFF419a2BbFDD`, SwapRouter02 `0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3`.

## HSP A2A settlement flow (HashKey Settlement Protocol data model)
HSK Agent Desk also acts as an HSP **receiving agent**. It follows HSP's AP2 model and exposes the same six steps as the HSP Agentic Payment MCP server, over REST and MCP (`/mcp` tools `get_chain_config`, `create_order`, `prepare_payment`, `submit_payment`, `query_payment`):

| Step | REST | What happens |
|---|---|---|
| get_chain_config | `GET /v1/hsp/chain-config` | Networks/tokens: HashKey Chain testnet 133 (USDC `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`) and mainnet 177 (USDC.e), both EIP-3009 |
| create_order | `POST /v1/hsp/orders {route, params, network}` | Issues a **Cart Mandate** (`contents.id`, `cart_expiry`, `payment_request.method_data[x402]`, `details`, `amount` in USD) |
| prepare_payment | `POST /v1/hsp/orders/{id}/prepare {payer}` | Returns the exact EIP-712 `TransferWithAuthorization` to sign. `nonce = keccak256(cart id)`, `validBefore = cart_expiry`, so the signature can settle only this cart |
| finalize + submit | `POST /v1/hsp/orders/{id}/submit {signature}` | The signed **Payment Mandate** is verified, the data is delivered, then settled on-chain on HashKey Chain (Ultravioleta facilitator, gasless for the payer). Failed delivery is never settled |
| query_payment | `GET /v1/hsp/orders/{id}` | `order-created` → `payment-prepared` → `payment-finalized` (with settlement tx + explorer link) or `payment-failed` |

Orders are stored in a Durable Object (one per order, strongly consistent).

`scripts/hsp-live.mjs` runs the same Cart Mandate through the **official HSP gateway** (`https://mcp-qa.hashkeymerchant.com/`, tools get_chain_config → create_order → prepare_payment → finalize_payment → submit_payment → query_payment). HSP QA only accepts allowlisted egress IPs, so it must run from an allowlisted host:
```
HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/ PAYER_KEY=0x<testnet key> node scripts/hsp-live.mjs --dry   # lists live tool schemas
HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/ PAYER_KEY=0x<testnet key> node scripts/hsp-live.mjs
```
`node hsptest.mjs [base_url]` runs the whole HSP-model flow end to end (local or live).

## Run / test
```
npm i viem wrangler
node test.mjs        # live reads against HashKey Chain mainnet
node signtest.mjs    # signs a real EIP-3009 authorization from an empty wallet; facilitator answers insufficient_funds on both networks (proves the full verify path)
npx wrangler deploy
```
RPC: https://hashkey.drpc.org with https://mainnet.hsk.xyz fallback.

Not financial advice. MIT licence.
