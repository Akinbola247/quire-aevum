# Funding: resolved

Funded on 2026-11-28 (1 QDAY + 5 tUSD8 to the deployer). Deployment, seeding, verification and the scripted live run used about 0.15 QDAY and 3.2 tUSD8; the fresh demo treasury holds 1.794475 tUSD8 for the wallet walkthrough. No further funding is needed unless the walkthrough is repeated more than once (each run of the sample batch needs ~1.42 tUSD8: claim 1 tUSD8/day to `0x6f5aB0EC5755b025978087D45F6c842B61eAD24A` and deposit it from the Desk).

---

# Funding needed (testnet only, no real money)

Status checked 2026-11-27 on Aevum testnet (chain 44005): every Quire wallet has **0 QDAY and 0 tUSD8**.
The QDay faucet is protected by Cloudflare Turnstile / reCAPTCHA, so it cannot (and must not) be claimed by a script.
Everything is being built and tested on a local anvil chain in the meantime; the testnet deployment runs as soon as gas arrives.

## What to claim, in order

Faucet: https://faucet.qday.info/en (limits: **5 QDAY per address per 24h**, **1 tUSD8 per address per 24h**).
Discord `/faucet` works too, if you prefer.

| # | Address | Role | Claim | Why |
|---|---------|------|-------|-----|
| 1 | `0x6f5aB0EC5755b025978087D45F6c842B61eAD24A` | Deployer / treasury owner | **QDAY (gas) – today** | Deploys ERC-8004 registries, diamond facets, factory, registers vendors (approx. 0.05–0.2 QDAY at 1 gwei) and forwards gas to the agent key and the 4337 deposit |
| 2 | `0x6f5aB0EC5755b025978087D45F6c842B61eAD24A` | Deployer / treasury owner | **tUSD8 – today, and again on the next 2 days** | Funds the demo treasury. Demo needs at least **2 tUSD8** in the treasury (see scale note) |
| 3 | `0x82D7DF3F1B26da1ffaA37B746C14EC25d01c3Bb9` | AI agent session key | **tUSD8 – today (optional)** | Second 1 tUSD8 so the demo can run on day 1; deployer gives this key gas to forward it |

Minimum to run the full recorded demo: **5 QDAY + 2 tUSD8** reaching the deployer.

## Scale note

Invoices in `samples/` are realistic USD invoices (hundreds to thousands of dollars). Because the tUSD8 faucet drips only 1 tUSD8/day,
the testnet deployment settles at **centi-scale: 1 invoice cent = 1 base unit of tUSD8 (10^-6)**, so a $1,240.50 invoice settles 0.124050 tUSD8.
The scale factor is one config value (`VITE_SETTLEMENT_SCALE`), shown in the UI, and is 1:1 on mainnet.

## After claiming

Nothing else is needed from you. Then (or tell the coordinator "funded"):

```bash
scripts/deploy-aevum.sh                              # deploy, seed vendors/treasury/mandate/PQ root, verify on the explorer
(cd app && npx tsx scripts/demo-run.ts --network=aevum)   # needs >= 1.65 tUSD8 in the treasury: records all demo tx hashes
(cd app && npx tsx scripts/update-readme.ts) && scripts/publish-pages.sh
```

Everything (contracts, app, demo, video) is already built and verified end to end on the local sandbox (`scripts/local-up.sh`).
