// A MetaMask-like EIP-1193 wallet for Playwright. Keys live only in this Node process (test time); the page gets a
// provider object that forwards requests here. Announced through EIP-6963 like a real extension.
import type { Page } from '@playwright/test';
import { createWalletClient, http, numberToHex, type Chain, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export async function installTestWallet(page: Page, opts: { keys: Hex[]; chain: Chain; rpc: string; name?: string }) {
  const accounts = opts.keys.map((k) => privateKeyToAccount(k));
  let current = 0;
  let chainId = 1; // starts on another chain, like a fresh MetaMask, so the app must add/switch
  const log: string[] = [];
  await page.exposeFunction('__testWalletRequest', async (method: string, params: any[]) => {
    log.push(method);
    const acct = accounts[current];
    const client = createWalletClient({ account: acct, chain: opts.chain, transport: http(opts.rpc) });
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [acct.address];
      case 'eth_chainId':
        return numberToHex(chainId);
      case 'wallet_switchEthereumChain': {
        const want = parseInt(params[0].chainId, 16);
        if (want !== opts.chain.id) throw Object.assign(new Error('Unrecognized chain'), { code: 4902 });
        if (!log.includes('wallet_addEthereumChain')) throw Object.assign(new Error('Unrecognized chain ID'), { code: 4902 });
        chainId = want;
        return null;
      }
      case 'wallet_addEthereumChain':
        chainId = parseInt(params[0].chainId, 16);
        return null;
      case 'eth_signTypedData_v4': {
        const data = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1];
        const { EIP712Domain, ...types } = data.types;
        return acct.signTypedData({ domain: data.domain, types, primaryType: data.primaryType, message: data.message });
      }
      case 'personal_sign':
        return acct.signMessage({ message: { raw: params[0] } });
      case 'eth_sendTransaction': {
        const tx = params[0];
        return client.sendTransaction({
          account: acct,
          chain: opts.chain,
          to: tx.to,
          data: tx.data,
          value: tx.value ? BigInt(tx.value) : undefined,
          gas: tx.gas ? BigInt(tx.gas) : undefined,
        });
      }
      default: {
        const r = await fetch(opts.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
        const j = await r.json();
        if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
        return j.result;
      }
    }
  });
  // plain string: tsx/esbuild would inject helper calls into a function body that do not exist in the page
  await page.addInitScript(`(() => {
    const listeners = {};
    const provider = {
      isMetaMask: true,
      request: async ({ method, params }) => {
        try {
          const r = await window.__testWalletRequest(method, params || []);
          if (method === 'wallet_addEthereumChain' || method === 'wallet_switchEthereumChain') {
            const c = await window.__testWalletRequest('eth_chainId', []);
            (listeners.chainChanged || []).forEach((f) => f(c));
          }
          return r;
        } catch (e) {
          const m = String((e && e.message) || e);
          const err = new Error(m);
          if (/4902|Unrecognized chain/.test(m)) err.code = 4902;
          throw err;
        }
      },
      on: (ev, f) => { (listeners[ev] = listeners[ev] || []).push(f); return provider; },
      removeListener: (ev, f) => { listeners[ev] = (listeners[ev] || []).filter((x) => x !== f); },
    };
    window.ethereum = provider;
    window.__emitWallet = (ev, payload) => (listeners[ev] || []).forEach((f) => f(payload));
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: { uuid: 'test-wallet', name: ${JSON.stringify(opts.name ?? 'MetaMask')}, icon: '', rdns: 'io.metamask' }, provider }) }));
    window.addEventListener('eip6963:requestProvider', announce);
    announce();
  })();`);
  return {
    log,
    accounts: accounts.map((a) => a.address),
    switchTo: async (i: number) => {
      current = i;
      await page.evaluate((a) => (window as any).__emitWallet('accountsChanged', [a]), accounts[i].address);
    },
  };
}
