import w from './src/index.js';
const f = (p, h={}, m='GET', body) => w.fetch(new Request('https://x.test'+p,{method:m,headers:h,body}), {});
const show = async (p, ...a) => { const r = await f(p, ...a); const t = await r.text(); console.log(p, r.status, t.slice(0,400).replace(/\s+/g,' ')); return r; };
await show('/demo');
await show('/v1/receipt?tx=0x792401718e33b8d6969536b925c4af8f0e65ca90d7f5f017e3ccc6bb7dbeb5d6');
const r = await show('/v1/quote?tokenIn=HSK&tokenOut=USDT&amount=100');
console.log('hdr', !!r.headers.get('PAYMENT-REQUIRED'));
await show('/v1/quote?tokenIn=HSK', {'payment-signature': btoa('{}')});
await show('/v1/token?address=0xF1B50eD67A9e2CC94Ad3c477779E2d4cBfFf9029', {'payment-signature': btoa(JSON.stringify({x402Version:2,accepted:{network:'eip155:177'},payload:{signature:'0x00',authorization:{}}}))});
await show('/mcp', {'content-type':'application/json'}, 'POST', JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'}));
// direct function tests
const c = await import('./src/chain.js');
console.log(JSON.stringify(await c.token({address:'0xF1B50eD67A9e2CC94Ad3c477779E2d4cBfFf9029'})).slice(0,500));
console.log(JSON.stringify(await c.pools()).slice(0,500));
console.log(JSON.stringify(await c.wallet({address:'0x103040545AC5031A11E8C03dd11324C7333a13C7'})).slice(0,400));
