import { defineChain, http, createPublicClient, type PublicClient } from 'viem';

export const aevum = defineChain({
  id: 44005,
  name: 'QDay Aevum Testnet',
  nativeCurrency: { name: 'QDAY', symbol: 'QDAY', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc-test.qday.info'] } },
  blockExplorers: { default: { name: 'Aevum Explorer', url: 'https://explorer-test.qday.info', apiUrl: 'https://explorer-test.qday.info/api' } },
  testnet: true,
});

export const localChain = defineChain({
  id: 31337,
  name: 'Local Aevum (anvil)',
  nativeCurrency: { name: 'QDAY', symbol: 'QDAY', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } },
  testnet: true,
});

export const chainById = (id: number) => (id === aevum.id ? aevum : localChain);

export function explorerUrl(chainId: number): string | undefined {
  return chainById(chainId).blockExplorers?.default.url;
}

export const txLink = (chainId: number, hash: string) => (explorerUrl(chainId) ? `${explorerUrl(chainId)}/tx/${hash}` : undefined);
export const addrLink = (chainId: number, a: string) => (explorerUrl(chainId) ? `${explorerUrl(chainId)}/address/${a}` : undefined);

/** Public client with retries tuned for the Aevum RPC, which occasionally resets connections. */
export function makePublicClient(chainId: number, rpcUrl?: string): PublicClient {
  const chain = chainById(chainId);
  return createPublicClient({
    chain,
    transport: http(rpcUrl ?? chain.rpcUrls.default.http[0], { retryCount: 5, retryDelay: 700, timeout: 25_000 }),
    pollingInterval: 1_500,
  }) as PublicClient;
}
