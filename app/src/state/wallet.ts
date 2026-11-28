// Injected wallets (EIP-6963 discovery, EIP-1193), automatic add/switch to Aevum, and a local-only sandbox signer.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createWalletClient, custom, http, numberToHex, type Chain, type WalletClient } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { LOCAL_DEV_MNEMONIC, safeGet, safeSet } from '../config';

export interface Discovered {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: any;
}

export interface WalletState {
  account?: `0x${string}`;
  chainId?: number;
  kind?: 'injected' | 'sandbox';
  name?: string;
  client?: WalletClient;
  providers: Discovered[];
  connecting: boolean;
  error?: string;
  connect: (p?: Discovered) => Promise<void>;
  connectSandbox: () => void;
  disconnect: () => void;
  ensureChain: () => Promise<void>;
}

export function useWallet(chain: Chain, rpc: string): WalletState {
  const [providers, setProviders] = useState<Discovered[]>([]);
  const [active, setActive] = useState<Discovered | undefined>();
  const [account, setAccount] = useState<`0x${string}`>();
  const [chainId, setChainId] = useState<number>();
  const [kind, setKind] = useState<'injected' | 'sandbox'>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const found: Discovered[] = [];
    const onAnnounce = (e: any) => {
      if (!found.some((f) => f.info.uuid === e.detail.info.uuid)) {
        found.push(e.detail);
        setProviders([...found]);
      }
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    const t = setTimeout(() => {
      const eth = (window as any).ethereum;
      if (!found.length && eth) setProviders([{ info: { uuid: 'injected', name: 'Browser wallet', icon: '', rdns: 'injected' }, provider: eth }]);
    }, 400);
    return () => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
      clearTimeout(t);
    };
  }, []);

  const addOrSwitch = useCallback(
    async (provider: any) => {
      const hex = numberToHex(chain.id);
      try {
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
      } catch (e: any) {
        if (e?.code === 4902 || /unrecognized|not added|unknown chain/i.test(e?.message ?? '')) {
          await provider.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: hex,
                chainName: chain.name,
                nativeCurrency: chain.nativeCurrency,
                rpcUrls: [rpc],
                blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : undefined,
              },
            ],
          });
        } else throw e;
      }
      setChainId(chain.id);
    },
    [chain, rpc],
  );

  const connect = useCallback(
    async (p?: Discovered) => {
      const target = p ?? providers[0];
      if (!target) {
        setError('No browser wallet found. Install one (e.g. MetaMask or Rabby), or explore the desk without a wallet.');
        return;
      }
      setConnecting(true);
      setError(undefined);
      try {
        const accts: string[] = await target.provider.request({ method: 'eth_requestAccounts' });
        const cid = parseInt(await target.provider.request({ method: 'eth_chainId' }), 16);
        setActive(target);
        setAccount(accts[0] as `0x${string}`);
        setChainId(cid);
        setKind('injected');
        safeSet('quire.wallet', target.info.rdns);
        if (cid !== chain.id) await addOrSwitch(target.provider);
      } catch (e: any) {
        setError(e?.code === 4001 ? 'You declined the connection request.' : e?.message ?? String(e));
      } finally {
        setConnecting(false);
      }
    },
    [providers, chain.id, addOrSwitch],
  );

  // reconnect silently to the last wallet
  useEffect(() => {
    const last = safeGet('quire.wallet');
    const p = providers.find((x) => x.info.rdns === last);
    if (!p || account) return;
    p.provider
      .request({ method: 'eth_accounts' })
      .then(async (a: string[]) => {
        if (a[0]) {
          setActive(p);
          setAccount(a[0] as `0x${string}`);
          setChainId(parseInt(await p.provider.request({ method: 'eth_chainId' }), 16));
          setKind('injected');
        }
      })
      .catch(() => {});
  }, [providers, account]);

  useEffect(() => {
    const prov = active?.provider;
    if (!prov?.on) return;
    const onAccounts = (a: string[]) => setAccount(a[0] as `0x${string}` | undefined);
    const onChain = (c: string) => setChainId(parseInt(c, 16));
    prov.on('accountsChanged', onAccounts);
    prov.on('chainChanged', onChain);
    return () => {
      prov.removeListener?.('accountsChanged', onAccounts);
      prov.removeListener?.('chainChanged', onChain);
    };
  }, [active]);

  const sandboxAccount = useMemo(() => (chain.id === 31337 ? mnemonicToAccount(LOCAL_DEV_MNEMONIC, { addressIndex: 0 }) : undefined), [chain.id]);

  const connectSandbox = useCallback(() => {
    if (!sandboxAccount) return;
    setKind('sandbox');
    setActive(undefined);
    setAccount(sandboxAccount.address);
    setChainId(chain.id);
  }, [sandboxAccount, chain.id]);

  const client = useMemo<WalletClient | undefined>(() => {
    if (!account) return undefined;
    if (kind === 'sandbox' && sandboxAccount) return createWalletClient({ account: sandboxAccount, chain, transport: http(rpc) });
    if (active) return createWalletClient({ account, chain, transport: custom(active.provider) });
    return undefined;
  }, [account, kind, active, chain, rpc, sandboxAccount]);

  // sandbox signer is only valid on the local chain
  useEffect(() => {
    if (kind === 'sandbox' && chain.id !== 31337) {
      setKind(undefined);
      setAccount(undefined);
    }
  }, [chain.id, kind]);

  return {
    account,
    chainId,
    kind,
    name: kind === 'sandbox' ? 'Local sandbox signer' : active?.info.name,
    client,
    providers,
    connecting,
    error,
    connect,
    connectSandbox,
    disconnect: () => {
      setAccount(undefined);
      setKind(undefined);
      setActive(undefined);
      safeSet('quire.wallet', null);
    },
    ensureChain: async () => {
      if (kind === 'injected' && active && chainId !== chain.id) await addOrSwitch(active.provider);
    },
  };
}
