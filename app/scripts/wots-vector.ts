// Emits a WOTS test vector consumed by contracts/test/WotsVector.t.sol (TS <-> Solidity cross-check).
import { writeFileSync } from 'node:fs';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { buildTree, sign, verify, hex } from '../src/lib/pq/wots';

const seed = keccak_256(utf8ToBytes('test-seed'));
const pubSeed = keccak_256(utf8ToBytes('test-pub-seed'));
const tree = buildTree(seed, pubSeed, 3);
const digest = hex(keccak_256(utf8ToBytes('quire vector digest')));
const sig = sign(tree, 5, digest);
if (!verify(hex(tree.root), hex(pubSeed), digest, sig)) throw new Error('local verify failed');
const out = { root: hex(tree.root), pubSeed: hex(pubSeed), digest, leafIndex: sig.leafIndex, chains: sig.chains, proof: sig.proof };
writeFileSync(new URL('../../contracts/test/vectors/wots.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('root', out.root);
