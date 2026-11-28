import { useEffect, useState } from 'react';
import { isAddress } from 'viem';
import { useApp } from '../state/app';
import { Addr } from '../components/ui';
import { deployments, safeSet } from '../config';
import { factoryAbi } from '../lib/chain/abi';

export function Settings() {
  const app = useApp();
  const [addr, setAddr] = useState(app.treasuryAddress ?? '');
  const [mine, setMine] = useState<string[]>([]);
  const [ep, setEp] = useState(app.endpoint);
  const [pqMsg, setPqMsg] = useState<string>();

  useEffect(() => {
    if (!app.wallet.account || !app.deployment) return;
    app.pub
      .readContract({ address: app.deployment.contracts.treasuryFactory, abi: factoryAbi, functionName: 'treasuriesOf', args: [app.wallet.account] })
      .then((r) => setMine([...(r as string[])]))
      .catch(() => setMine([]));
  }, [app.wallet.account, app.deployment, app.pub]);

  const importPq = async (f?: File) => {
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j.seed || !j.pubSeed || !j.treasury) throw new Error('not a Quire key file');
      safeSet(`quire.pq.${j.chainId}.${String(j.treasury).toLowerCase()}`, JSON.stringify(j));
      setPqMsg(`Key file for ${j.treasury} imported. Reload to use it.`);
    } catch (e: any) {
      setPqMsg(`Could not import: ${e.message}`);
    }
  };

  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Configuration</span>
        <h1>Settings</h1>
      </header>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <section className="card card-pad stack">
          <h3>Network</h3>
          <div className="segmented" role="group" aria-label="Network">
            <button aria-pressed={app.network === 'aevum'} onClick={() => app.setNetwork('aevum')} disabled={!deployments[44005]}>
              QDay Aevum testnet
            </button>
            <button aria-pressed={app.network === 'local'} onClick={() => app.setNetwork('local')} disabled={!deployments[31337]}>
              Local sandbox
            </button>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            The local sandbox is an anvil chain with the same contracts and the real EntryPoint v0.7 bytecode, started by <code>scripts/local-up.sh</code> or <code>docker compose up</code>. Its owner and agent keys are anvil's
            public development keys.
          </p>
          {!deployments[44005] && <p className="small">The Aevum deployment is not published yet.</p>}
        </section>
        <section className="card card-pad stack">
          <h3>Treasury</h3>
          <label className="field">
            TreasuryDiamond address
            <input type="text" className="num" value={addr} onChange={(e) => setAddr(e.target.value)} />
          </label>
          <div className="row">
            <button className="btn small" disabled={!isAddress(addr)} onClick={() => app.setTreasuryAddress(addr as `0x${string}`)}>
              Open this treasury
            </button>
            {app.deployment?.treasury && (
              <button className="btn ghost small" onClick={() => app.setTreasuryAddress(app.deployment.treasury.address)}>
                Demo treasury
              </button>
            )}
          </div>
          {mine.length > 0 && (
            <div className="stack small">
              <span className="eyebrow">Treasuries you own</span>
              {mine.map((m) => (
                <button key={m} className="btn link" onClick={() => app.setTreasuryAddress(m as `0x${string}`)}>
                  {m}
                </button>
              ))}
            </div>
          )}
        </section>
        <section className="card card-pad stack">
          <h3>Your own model endpoint</h3>
          <p className="small muted" style={{ margin: 0 }}>
            Optional. Any OpenAI-compatible chat completions server, for example Ollama or llama.cpp on your machine (<code>http://localhost:11434/v1</code>). Requests go from your browser straight to it.
          </p>
          <label className="field">
            Base URL
            <input type="url" value={ep.baseUrl} onChange={(e) => setEp({ ...ep, baseUrl: e.target.value })} />
          </label>
          <label className="field">
            Model
            <input type="text" value={ep.model} onChange={(e) => setEp({ ...ep, model: e.target.value })} />
          </label>
          <label className="field">
            API key <span className="hint">(stored only in this browser; leave empty for local servers)</span>
            <input type="password" value={ep.apiKey ?? ''} onChange={(e) => setEp({ ...ep, apiKey: e.target.value || undefined })} />
          </label>
          <button className="btn small" onClick={() => { app.setEndpoint(ep); app.setEngine('endpoint'); }}>
            Save and use it
          </button>
        </section>
        <section className="card card-pad stack">
          <h3>Keys in this browser</h3>
          <div className="small">
            Agent session key: {app.agent ? <Addr a={app.agent.account.address} /> : <span className="muted">none for this treasury</span>}
            {app.agent?.source === 'sandbox' && <span className="muted"> (anvil dev key, local only)</span>}
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            The agent key is scoped by its mandate: even if this browser were compromised, it can only stage payments to allowlisted vendors within the caps, and you can revoke it instantly.
          </p>
          <div className="small">Post-quantum key file: {app.pqAvailable ? <span className="pill ok">present</span> : <span className="pill neutral">not present</span>}</div>
          <label className="btn ghost small" style={{ alignSelf: 'flex-start' }}>
            Import a PQ key file
            <input type="file" accept="application/json" hidden onChange={(e) => importPq(e.target.files?.[0])} />
          </label>
          {pqMsg && <p className="small">{pqMsg}</p>}
        </section>
      </div>
    </div>
  );
}
