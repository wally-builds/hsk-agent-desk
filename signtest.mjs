import w from './src/index.js';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { toHex } from 'viem';
const acct = privateKeyToAccount(generatePrivateKey());
const r0 = await fetch(new Request('https://hsk-agent-desk.tariffdata.workers.dev/v1/pools'), {});
const req = JSON.parse(atob(r0.headers.get('PAYMENT-REQUIRED')));
for (const acc of req.accepts) {
  const now = Math.floor(Date.now()/1000);
  const auth = { from: acct.address, to: acc.payTo, value: acc.amount, validAfter: '0', validBefore: String(now+300), nonce: toHex(crypto.getRandomValues(new Uint8Array(32))) };
  const sig = await acct.signTypedData({ domain:{ name: acc.extra.name, version: acc.extra.version, chainId: Number(acc.network.split(':')[1]), verifyingContract: acc.asset },
    types:{ TransferWithAuthorization:[{name:'from',type:'address'},{name:'to',type:'address'},{name:'value',type:'uint256'},{name:'validAfter',type:'uint256'},{name:'validBefore',type:'uint256'},{name:'nonce',type:'bytes32'}]},
    primaryType:'TransferWithAuthorization', message: { ...auth, value: BigInt(auth.value), validAfter: 0n, validBefore: BigInt(auth.validBefore) } });
  const payload = { x402Version: 2, resource: req.resource, accepted: acc, payload: { signature: sig, authorization: auth } };
  const r = await fetch(new Request('https://hsk-agent-desk.tariffdata.workers.dev/v1/pools', { headers: { 'payment-signature': btoa(JSON.stringify(payload)) } }), {});
  console.log(acc.network, r.status, JSON.parse(await r.text()).error);
}
