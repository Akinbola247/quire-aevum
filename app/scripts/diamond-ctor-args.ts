// Prints the ABI-encoded constructor arguments of a factory-created TreasuryDiamond (for explorer verification).
//   npx tsx scripts/diamond-ctor-args.ts <treasury> <guardian> <pqThresholdUnits>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeAbiParameters, encodeFunctionData } from 'viem';
import { factoryAbi } from '../src/lib/chain/abi';
import { network, REPO } from './lib/env';
const net = network();
const C = JSON.parse(readFileSync(join(REPO, 'deployments', `${net.chain.id}.contracts.json`), 'utf8'));
const [, guardian, threshold, owner] = process.argv.slice(2).concat([]) as any;
const cuts = (await net.pub.readContract({ address: C.treasuryFactory, abi: factoryAbi, functionName: 'cuts' })) as any[];
const initAbi = [{ type: 'function', name: 'init', inputs: [{ name: 'a', type: 'tuple', components: [
  { name: 'token', type: 'address' }, { name: 'identityRegistry', type: 'address' }, { name: 'reputationRegistry', type: 'address' }, { name: 'validationRegistry', type: 'address' },
  { name: 'entryPoint', type: 'address' }, { name: 'guardian', type: 'address' }, { name: 'pqThreshold', type: 'uint128' }, { name: 'batchTtl', type: 'uint64' },
  { name: 'reputationHooks', type: 'bool' }, { name: 'validationHooks', type: 'bool' }] }], outputs: [], stateMutability: 'nonpayable' }] as const;
const data = encodeFunctionData({ abi: initAbi, functionName: 'init', args: [{ token: C.token, identityRegistry: C.identityRegistry, reputationRegistry: C.reputationRegistry, validationRegistry: C.validationRegistry, entryPoint: C.entryPoint, guardian, pqThreshold: BigInt(threshold), batchTtl: 604800n, reputationHooks: true, validationHooks: true }] });
const enc = encodeAbiParameters(
  [{ type: 'address' }, { type: 'tuple[]', components: [{ name: 'facetAddress', type: 'address' }, { name: 'action', type: 'uint8' }, { name: 'functionSelectors', type: 'bytes4[]' }] }, { type: 'address' }, { type: 'bytes' }],
  [owner, cuts.map((c: any) => ({ facetAddress: c.facetAddress, action: c.action, functionSelectors: c.functionSelectors })), C.diamondInit, data],
);
console.log(enc);
