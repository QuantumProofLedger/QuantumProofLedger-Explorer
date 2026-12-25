/* Post-quantum signature verification in the browser.
 *
 * Re-checks a Ksarovar post-quantum transaction exactly as the node does:
 *   type 0x10: sighash = keccak256(0x10 || rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas,
 *                                               gas, to, value, data, accessList, publicKey]))
 *   type 0x11 (blob): sighash = keccak256(0x11 || rlp([chainId, nonce, maxPriorityFeePerGas,
 *                                               maxFeePerGas, gas, to, value, data, accessList,
 *                                               maxFeePerBlobGas, blobVersionedHashes, publicKey]))
 *   valid   = ML-DSA-44.Verify(publicKey, sighash, signature, context = "ksarovar/tx/v1")
 *   sender  = keccak256(publicKey)[12:]
 * ML-DSA-44 (NIST FIPS 204) comes from the open-source @noble/post-quantum library
 * (js/vendor/noble-ml-dsa.min.js; self-audited, not yet independently audited);
 * Keccak from js/keccak.js. */
'use strict';
(() => {
  const K = (typeof window !== 'undefined' ? window : globalThis).ksrKeccak;
  const ML = () => (typeof window !== 'undefined' ? window : globalThis).nobleMLDSA?.ml_dsa44;
  const TX_CONTEXT = new TextEncoder().encode('ksarovar/tx/v1');
  const PK_LEN = 1312;
  const SIG_LEN = 2420;
  const PQ_TX = 0x10; // ML-DSA-44 signed transaction
  const PQ_BLOB_TX = 0x11; // ML-DSA-44 signed blob transaction (phase 4)
  /** Whether a transaction type is one of Ksarovar's post-quantum types. */
  const isPQType = (type) => type === PQ_TX || type === PQ_BLOB_TX;

  // ------------------------------------------------ minimal RLP encoder
  function concat(parts) {
    const len = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  function lengthBytes(n) {
    const b = [];
    while (n > 0) {
      b.unshift(n & 0xff);
      n = Math.floor(n / 256);
    }
    return Uint8Array.from(b);
  }
  function encodeLength(len, offset) {
    if (len < 56) return Uint8Array.of(offset + len);
    const lb = lengthBytes(len);
    return concat([Uint8Array.of(offset + 55 + lb.length), lb]);
  }
  function rlp(item) {
    if (Array.isArray(item)) {
      const body = concat(item.map(rlp));
      return concat([encodeLength(body.length, 0xc0), body]);
    }
    const b = item;
    if (b.length === 1 && b[0] < 0x80) return b;
    return concat([encodeLength(b.length, 0x80), b]);
  }
  /** hex quantity -> minimal big-endian bytes (0 -> empty) */
  function qty(hex) {
    let v = BigInt(hex || '0x0');
    const out = [];
    while (v > 0n) {
      out.unshift(Number(v & 0xffn));
      v >>= 8n;
    }
    return Uint8Array.from(out);
  }
  const bytes = (hex) => (hex && hex !== '0x' ? K.fromHex(hex) : new Uint8Array());

  /** The signing hash of a type 0x10 or 0x11 transaction object from JSON-RPC. */
  function sigHash(tx) {
    const type = Number(BigInt(tx.type));
    const accessList = (tx.accessList || []).map((e) => [bytes(e.address), (e.storageKeys || []).map(bytes)]);
    const fields = [
      qty(tx.chainId),
      qty(tx.nonce),
      qty(tx.maxPriorityFeePerGas),
      qty(tx.maxFeePerGas),
      qty(tx.gas),
      tx.to ? bytes(tx.to) : new Uint8Array(),
      qty(tx.value),
      bytes(tx.input),
      accessList,
    ];
    if (type === PQ_BLOB_TX) fields.push(qty(tx.maxFeePerBlobGas), (tx.blobVersionedHashes || []).map(bytes));
    fields.push(bytes(tx.pqPublicKey));
    return K.keccak256(concat([Uint8Array.of(type), rlp(fields)]));
  }

  /**
   * Fully verifies a post-quantum transaction in this browser.
   * Returns { ok, addressOk, signatureOk, sighash, ms, reason }.
   */
  function verifyTx(tx) {
    if (!isPQType(Number(BigInt(tx.type))) || !tx.pqPublicKey || !tx.pqSignature) {
      return { ok: false, reason: 'not a post-quantum transaction' };
    }
    const ml = ML();
    if (!ml) return { ok: false, reason: 'ML-DSA library not loaded' };
    const t0 = performance.now();
    const pk = bytes(tx.pqPublicKey);
    const sig = bytes(tx.pqSignature);
    if (pk.length !== PK_LEN || sig.length !== SIG_LEN) {
      return { ok: false, reason: `wrong sizes (key ${pk.length} B, signature ${sig.length} B)` };
    }
    const derived = K.toHex(K.keccak256(pk)).slice(-40);
    const addressOk = derived === tx.from.toLowerCase().slice(2);
    const h = sigHash(tx);
    let signatureOk = false;
    try {
      signatureOk = ml.verify(sig, h, pk, { context: TX_CONTEXT });
    } catch {
      signatureOk = false;
    }
    const ms = performance.now() - t0;
    return {
      ok: addressOk && signatureOk,
      addressOk,
      signatureOk,
      sighash: K.toHex(h),
      ms,
      reason: !signatureOk ? 'signature does not verify' : !addressOk ? 'sender is not keccak256(publicKey)[12:]' : '',
    };
  }

  // Results are deterministic: cache them per transaction hash and count each
  // transaction once in the session statistics.
  const cache = new Map();
  const stats = { verified: 0, valid: 0, totalMs: 0 };
  function verifyCached(tx) {
    if (!cache.has(tx.hash)) {
      const r = verifyTx(tx);
      cache.set(tx.hash, r);
      stats.verified++;
      if (r.ok) stats.valid++;
      stats.totalMs += r.ms || 0;
    }
    return cache.get(tx.hash);
  }

  const api = { verifyTx, verifyCached, sigHash, rlp, stats, isPQType, TX_CONTEXT, PK_LEN, SIG_LEN, PQ_TX, PQ_BLOB_TX };
  (typeof window !== 'undefined' ? window : globalThis).ksrPQ = api;
})();
