# Ksarovar Explorer

A block explorer for the Ksarovar chain that runs **entirely in the browser**.
There is no backend, no database and no indexer: the page reads blocks,
transactions and accounts straight from a Ksarovar node's JSON-RPC.
Anyone can host the files anywhere (or open them from IPFS) and point them
at any node they trust.

```
 Browser (this explorer) ──JSON-RPC (HTTP, batched)──► any Ksarovar node
                         ◄─WebSocket newHeads────────  (live blocks)
```

## Features

* **Dashboard:** latest block, finalized block, block time, base fee,
  transactions and throughput, gas use, pending pool, chain ID. Latest blocks
  and transactions update live (WebSocket, with polling as a fallback). A
  quantum-shield banner shows the share of post-quantum transactions seen and
  how many signatures your browser verified.
* **Blocks:** status (Finalized / Safe / Unfinalized), gas bar, burned
  fees, fee recipient, withdrawals (validator rewards), transactions, and a
  **Quantum verification** panel that re-checks every signature in the block.
* **Transactions:** status, value, fee and burn, gas, method name, logs with
  known event names, and a **post-quantum signature panel**: the 1,312-byte
  ML-DSA-44 public key and 2,420-byte signature, re-verified in your browser
  exactly as the node does (below), plus the check that
  `keccak256(publicKey)[12:]` equals the sender address. Post-quantum blob
  transactions (type `0x11`) also show their blob count, versioned hashes
  (which start with `0x11`) and blob fee.
* **Quantum security page (`#/quantum`):** how Ksarovar compares with ECDSA
  chains, what is and is not post-quantum today, and a live check of recent
  signatures.
* **Addresses:** balance, nonce, contract code, the account's revealed
  post-quantum key, and recent activity found by scanning blocks in the
  browser (1,000 per click, configurable).
* **Search:** block number, transaction or block hash, address.
* **Settings:** switch to another node from the page (saved in this browser).
* **Responsive:** phone, tablet and desktop. Tables become stacked cards on
  phones, long hashes are shortened in the middle, tap targets are
  touch-sized, and notched screens are handled. Animations stop with the
  system "reduce motion" setting.
* **Safe rendering:** all chain data is inserted as text, never as HTML,
  and a strict Content-Security-Policy allows only the page's own scripts.

## Signature verification in the browser

For each post-quantum transaction (type `0x10`, and the blob type `0x11`)
the explorer repeats the node's checks:

```
0x10:   sighash = keccak256(0x10 || rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas,
                                         gas, to, value, data, accessList, publicKey]))
0x11:   sighash = keccak256(0x11 || rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas,
                                         gas, to, value, data, accessList,
                                         maxFeePerBlobGas, blobVersionedHashes, publicKey]))
valid   = ML-DSA-44.Verify(publicKey, sighash, signature, context = "ksarovar/tx/v1")
sender  = keccak256(publicKey)[12:]   must equal the transaction's "from"
```

Blob transactions exist only on networks that turn them on in their genesis
(Ksarovar phase 4). The explorer shows their versioned hashes; the blob data
itself is kept by the beacon nodes, not by the execution RPC.

ML-DSA-44 comes from the open-source `@noble/post-quantum` library
(`js/vendor/noble-ml-dsa.min.js`), which is self-audited and not yet
independently audited.

## Run it

```bash
node serve.js            # http://127.0.0.1:4321  (no npm install needed)
```

`serve.js` is only a convenience. The explorer is plain static files
(`index.html`, `css/`, `js/`, `assets/`), so any static web server works.

## Settings (`js/config.js`)

| Setting | Meaning |
|---|---|
| `RPC_URL` | Default node JSON-RPC (`http://127.0.0.1:8545`) |
| `WS_URL` | Default node WebSocket for live blocks (`''` = poll instead) |
| `ADDRESS_SCAN_BLOCKS` | Blocks scanned per click on an address page |
| `LABELS` | Your names for addresses (e.g. the faucet) |

Visitors can also change the node with the ⚙ button.

### Node requirements

The node must allow the explorer's origin through CORS (`--http.corsdomain`)
and, for live updates, WebSocket origins (`--ws.origins`). The Ksarovar
devnet's node1 allows both (`*`). On a public node, set them to the
explorer's own address instead of `*`, and expose only the read methods
(`eth`, `net`, `web3`, optionally `txpool`) behind a proxy with rate limits.

## What a client-only explorer cannot do

Without an indexer, the full history of an address is not available at
once: the page scans blocks backwards on request. Token balances,
contract source verification and charts over long periods would need an
indexing service, which is exactly what this explorer avoids.

## Files

| Path | What |
|---|---|
| `index.html` | Page shell, header, settings dialog |
| `css/style.css` | Theme and responsive layout |
| `js/config.js` | Defaults (node URLs, labels) |
| `js/rpc.js` | JSON-RPC client: batches, WebSocket live heads, polling fallback |
| `js/keccak.js` | Keccak-256 and EIP-55 checksums (no dependencies) |
| `js/pq.js` | Type `0x10` and `0x11` signing hashes and ML-DSA-44 signature verification |
| `js/vendor/noble-ml-dsa.min.js` | ML-DSA-44 from `@noble/post-quantum` (bundled) |
| `js/app.js` | Router and pages: dashboard, block, transaction, address, quantum security, search |
| `js/fx.js` | Background animation (shared with the faucet) |
| `assets/logo.jpg` | Ksarovar logo |
| `serve.js` | Optional local static server |
