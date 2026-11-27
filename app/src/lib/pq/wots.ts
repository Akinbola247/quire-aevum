// Winternitz one-time signatures (w = 16, 67 chains, keccak256) + Merkle tree of one-time keys.
// Byte-compatible with contracts/src/libraries/LibWots.sol (cross-checked by contracts/test/WotsVector.t.sol).
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

export const L = 67;
export const W_MAX = 15;

export interface WotsTree {
  seed: Uint8Array; // secret
  pubSeed: Uint8Array; // public, registered on-chain with the root
  depth: number;
  leaves: Uint8Array[];
  levels: Uint8Array[][]; // levels[0] = leaves, last = [root]
  root: Uint8Array;
}

export interface WotsSignature {
  leafIndex: number;
  chains: `0x${string}`[]; // 67 x bytes32
  proof: `0x${string}`[];
}

const u32be = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

function concat(...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function sk(seed: Uint8Array, leaf: number, i: number): Uint8Array {
  return keccak_256(concat(seed, u32be(leaf), new Uint8Array([i])));
}

/** Tweakable chain hash F(x) = keccak256(pubSeed ‖ u32 leaf ‖ u8 chain ‖ u8 step ‖ x). */
export function chainStep(pubSeed: Uint8Array, leaf: number, chain: number, step: number, x: Uint8Array): Uint8Array {
  const buf = new Uint8Array(70);
  buf.set(pubSeed, 0);
  buf.set(u32be(leaf), 32);
  buf[36] = chain;
  buf[37] = step;
  buf.set(x, 38);
  return keccak_256(buf);
}

function runChain(pubSeed: Uint8Array, leaf: number, chain: number, from: number, to: number, x: Uint8Array) {
  let v = x;
  for (let s = from; s < to; s++) v = chainStep(pubSeed, leaf, chain, s, v);
  return v;
}

export function digits(digest: Uint8Array): number[] {
  const d: number[] = [];
  let csum = 0;
  for (let i = 0; i < 32; i++) {
    d.push(digest[i] >> 4, digest[i] & 15);
  }
  for (const v of d) csum += 15 - v;
  d.push((csum >> 8) & 15, (csum >> 4) & 15, csum & 15);
  return d;
}

export function leafHash(seed: Uint8Array, pubSeed: Uint8Array, leaf: number): Uint8Array {
  const buf = new Uint8Array(1 + 32 * L);
  buf[0] = 0x00;
  for (let i = 0; i < L; i++) buf.set(runChain(pubSeed, leaf, i, 0, W_MAX, sk(seed, leaf, i)), 1 + 32 * i);
  return keccak_256(buf);
}

const node = (l: Uint8Array, r: Uint8Array) => keccak_256(concat(new Uint8Array([0x01]), l, r));

export function buildTree(seed: Uint8Array, pubSeed: Uint8Array, depth: number, onProgress?: (done: number, total: number) => void): WotsTree {
  const n = 1 << depth;
  const leaves: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    leaves.push(leafHash(seed, pubSeed, i));
    onProgress?.(i + 1, n);
  }
  const levels: Uint8Array[][] = [leaves];
  while (levels[levels.length - 1].length > 1) {
    const prev = levels[levels.length - 1];
    const next: Uint8Array[] = [];
    for (let i = 0; i < prev.length; i += 2) next.push(node(prev[i], prev[i + 1]));
    levels.push(next);
  }
  return { seed, pubSeed, depth, leaves, levels, root: levels[levels.length - 1][0] };
}

export function proof(tree: WotsTree, leaf: number): Uint8Array[] {
  const p: Uint8Array[] = [];
  let idx = leaf;
  for (let d = 0; d < tree.depth; d++) {
    p.push(tree.levels[d][idx ^ 1]);
    idx >>= 1;
  }
  return p;
}

export function sign(tree: WotsTree, leaf: number, digestHex: `0x${string}`): WotsSignature {
  const d = digits(hexToBytes(digestHex.slice(2)));
  const chains: `0x${string}`[] = [];
  for (let i = 0; i < L; i++) {
    chains.push(`0x${bytesToHex(runChain(tree.pubSeed, leaf, i, 0, d[i], sk(tree.seed, leaf, i)))}`);
  }
  return { leafIndex: leaf, chains, proof: proof(tree, leaf).map((b) => `0x${bytesToHex(b)}` as `0x${string}`) };
}

/** Local verification (same maths as the contract) — used before spending gas. */
export function verify(rootHex: `0x${string}`, pubSeedHex: `0x${string}`, digestHex: `0x${string}`, sig: WotsSignature): boolean {
  const pubSeed = hexToBytes(pubSeedHex.slice(2));
  const d = digits(hexToBytes(digestHex.slice(2)));
  const buf = new Uint8Array(1 + 32 * L);
  for (let i = 0; i < L; i++) {
    buf.set(runChain(pubSeed, sig.leafIndex, i, d[i], W_MAX, hexToBytes(sig.chains[i].slice(2))), 1 + 32 * i);
  }
  let h = keccak_256(buf);
  let idx = sig.leafIndex;
  for (const sibHex of sig.proof) {
    const sib = hexToBytes(sibHex.slice(2));
    h = idx & 1 ? node(sib, h) : node(h, sib);
    idx >>= 1;
  }
  return `0x${bytesToHex(h)}` === rootHex.toLowerCase();
}

export const hex = (b: Uint8Array) => `0x${bytesToHex(b)}` as `0x${string}`;
export const fromHex = (h: string) => hexToBytes(h.replace(/^0x/, ''));

/** Signature size on the wire: 67 chains + proof, 32 bytes each. */
export const signatureBytes = (depth: number) => 32 * (L + depth) + 4;
