/* Ksarovar Explorer: a static, client-only block explorer.
 * Every number on the page comes straight from a Ksarovar node's JSON-RPC,
 * read by this browser. No backend, no database, no indexer.
 * All chain data is inserted as text (never HTML), so a transaction cannot
 * inject markup into the page. */
'use strict';
(() => {
  const CFG = window.KSR_CONFIG;
  const K = window.ksrKeccak;
  const PQ = window.ksrPQ;
  const SYM = CFG.SYMBOL || 'KSR';
  const STORE = 'ksarovar-explorer-settings';
  const HOME_SCAN = 64; // blocks loaded for the dashboard

  // ================================================================ settings
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || '{}');
      return { rpc: s.rpc || CFG.RPC_URL, ws: s.ws ?? CFG.WS_URL };
    } catch {
      return { rpc: CFG.RPC_URL, ws: CFG.WS_URL };
    }
  }
  let settings = loadSettings();
  let rpc = new KsrRpc.Rpc(settings.rpc, settings.ws);

  // ================================================================ DOM helpers
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
        else if (k === 'dataset') Object.assign(e.dataset, v);
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    append(e, kids);
    return e;
  }
  function append(e, kids) {
    for (const k of kids.flat(Infinity)) {
      if (k === null || k === undefined || k === false) continue;
      e.append(k instanceof Node ? k : document.createTextNode(String(k)));
    }
  }
  const $ = (sel) => document.querySelector(sel);

  // ================================================================ formatting
  const big = (x) => (x === null || x === undefined ? 0n : BigInt(x));
  const num = (x) => Number(big(x));
  const hex = (n) => `0x${BigInt(n).toString(16)}`;
  const isAddr = (s) => /^0x[0-9a-fA-F]{40}$/.test(s);
  const isHash = (s) => /^0x[0-9a-fA-F]{64}$/.test(s);

  function units(v, dec = 18, maxFrac = 6) {
    v = big(v);
    const neg = v < 0n;
    if (neg) v = -v;
    const base = 10n ** BigInt(dec);
    const whole = v / base;
    const frac = (v % base).toString().padStart(dec, '0').slice(0, maxFrac).replace(/0+$/, '');
    if (whole === 0n && !frac && v > 0n) return `<0.${'0'.repeat(maxFrac - 1)}1`;
    return `${neg ? '-' : ''}${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
  }
  const ksr = (wei, frac = 6) => `${units(wei, 18, frac)} ${SYM}`;
  const gwei = (wei) => `${units(wei, 9, 4)} gwei`;
  const fmtInt = (n) => Number(n).toLocaleString('en-US');
  const bytesLen = (h0) => (h0 && h0.length > 2 ? (h0.length - 2) / 2 : 0);

  function ago(ts) {
    const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ago`;
    return `${Math.floor(s / 86400)}d ago`;
  }
  const ageEl = (ts) => h('span', { class: 'age', dataset: { ts: String(ts) }, title: new Date(ts * 1000).toLocaleString() }, ago(ts));
  setInterval(() => {
    for (const e of document.querySelectorAll('.age[data-ts]')) e.textContent = ago(Number(e.dataset.ts));
  }, 1000);

  const TX_TYPES = {
    0: 'Legacy',
    1: 'Access list (EIP-2930)',
    2: 'Dynamic fee (EIP-1559)',
    3: 'Blob (EIP-4844)',
    4: 'Set code (EIP-7702)',
    16: 'Post-quantum · ML-DSA-44',
    17: 'Post-quantum blob · ML-DSA-44',
  };

  // Rows for a post-quantum blob transaction (type 0x11, phase 4): its blobs
  // are committed with hash-based (pqblob) commitments, not KZG; versioned
  // hashes start with 0x11. The blobs themselves live on the consensus layer.
  const blobRows = (tx, rc) => {
    const hashes = tx.blobVersionedHashes || [];
    return [
      ['Blobs', `${fmtInt(hashes.length)} blob${hashes.length === 1 ? '' : 's'}`, h('span', { class: 'muted small' }, ' · hash-based commitments (pqblob), no KZG')],
      ...hashes.map((v, i) => [`Blob ${i} versioned hash`, h('span', { class: 'mono wrap small' }, v), copyBtn(v)]),
      ['Blob fee', rc && rc.blobGasUsed ? ksr(big(rc.blobGasUsed) * big(rc.blobGasPrice), 12) : h('span', { class: 'muted' }, 'when mined'),
        h('span', { class: 'muted small' }, rc && rc.blobGasUsed
          ? ` · ${fmtInt(num(rc.blobGasUsed))} blob gas at ${gwei(big(rc.blobGasPrice))}, max ${gwei(big(tx.maxFeePerBlobGas))}`
          : ` · max ${gwei(big(tx.maxFeePerBlobGas))} per blob gas`)],
    ];
  };

  // ---- labels for well-known addresses
  const LABELS = new Map(
    Object.entries({
      '0x00000000219ab540356cbb839cbe05303d7705fa': 'Deposit contract',
      '0x000f3df6d732807ef1319fb7b8bb8522d0beac02': 'Beacon roots (EIP-4788)',
      '0x0000f90827f1c53a10cb7a02335b175320002935': 'Block history (EIP-2935)',
      '0x00000961ef480eb55e80d19ad83579a64c007002': 'Withdrawal requests (EIP-7002)',
      '0x0000bbddc7ce488642fb579f8b00f3a590007251': 'Consolidations (EIP-7251)',
      '0x0000000000000000000000000000000000000012': 'ML-DSA-44 verify (precompile)',
      '0x0000000000000000000000000000000000000013': 'ML-DSA-65 verify (precompile)',
      '0x0000000000000000000000000000000000000014': 'ML-DSA-87 verify (precompile)',
      ...Object.fromEntries(Object.entries(CFG.LABELS || {}).map(([k, v]) => [k.toLowerCase(), v])),
    }),
  );
  const label = (a) => (a ? LABELS.get(a.toLowerCase()) : undefined);

  // ---- known method selectors and event topics (computed with keccak)
  const METHODS = [
    'transfer(address,uint256)', 'approve(address,uint256)', 'transferFrom(address,address,uint256)',
    'drip(address)', 'claim()', 'withdraw(address,uint256)', 'setDripAmount(uint256)', 'setCooldown(uint256)',
    'transferOwnership(address)', 'deposit(bytes,bytes,bytes,bytes32)', 'mint(address,uint256)', 'burn(uint256)',
  ];
  const EVENTS = [
    'Transfer(address,address,uint256)', 'Approval(address,address,uint256)', 'Dripped(address,uint256,address)',
    'Funded(address,uint256)', 'DripAmountChanged(uint256)', 'CooldownChanged(uint256)',
    'OwnershipTransferred(address,address)', 'Withdrawn(address,uint256)', 'DepositEvent(bytes,bytes,bytes,bytes,bytes)',
  ];
  const sigHash = (s) => K.toHex(K.keccak256(K.utf8(s)));
  const SELECTORS = new Map(METHODS.map((m) => [sigHash(m).slice(0, 10), m]));
  const TOPICS = new Map(EVENTS.map((e) => [sigHash(e), e]));

  // ================================================================ quantum helpers
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function shieldIcon(cls = 'shield-icon') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M12 2l8 3.5v6.2c0 4.8-3.4 9.1-8 10.3-4.6-1.2-8-5.5-8-10.3V5.5L12 2z');
    const c = document.createElementNS(SVG_NS, 'path');
    c.setAttribute('d', 'M8.5 12.2l2.4 2.4 4.8-5');
    c.setAttribute('class', 'tick');
    svg.append(p, c);
    return svg;
  }

  /** Verifies transactions a few at a time so the page stays responsive. */
  async function verifyMany(txs, onEach) {
    const out = [];
    for (let i = 0; i < txs.length; i++) {
      const r = PQ.verifyCached(txs[i]);
      out.push(r);
      onEach?.(r, i, txs[i]);
      if (i % 3 === 2) await new Promise((ok) => setTimeout(ok, 0));
    }
    return out;
  }

  function quantumBlockPanel(token, txs) {
    const pqTxs = txs.filter((t) => PQ.isPQType(num(t.type)));
    const bar = h('div', { class: 'progress' }, h('i'));
    const status = h('div', { class: 'verdict-title' }, `Verifying ${pqTxs.length} signature${pqTxs.length === 1 ? '' : 's'} in your browser…`);
    const note = h('div', { class: 'note' }, 'Each ML-DSA-44 signature is checked against its transaction with NIST FIPS 204, right here.');
    const icon = h('div', { class: 'verdict-icon pending' }, h('span', { class: 'hexspin' }));
    const section = h('section', { class: 'panel quantum-panel' },
      h('div', { class: 'panel-head' }, h('h2', null, shieldIcon(), ' Quantum verification'), badge(`${pqTxs.length}/${txs.length} post-quantum`, 'pq')),
      h('div', { class: 'verdict' }, icon, h('div', null, status, note)), bar);
    let t0 = 0;
    const start = () => (t0 = performance.now()) && verifyMany(pqTxs, (r, i) => {
      bar.firstChild.style.width = `${((i + 1) / pqTxs.length) * 100}%`;
      const row = document.querySelector(`[data-tx="${pqTxs[i].hash}"] .end`);
      if (row) row.append(r.ok ? badge('✓ verified', 'ok') : badge('✗ invalid', 'err'));
    }).then((res) => {
      if (!live(token)) return;
      const ok = res.filter((r) => r.ok).length;
      const all = ok === res.length;
      section.classList.add(all ? 'is-valid' : 'is-invalid');
      icon.className = 'verdict-icon';
      icon.textContent = all ? '✓' : '✗';
      status.textContent = all ? `All ${ok} signatures are valid ML-DSA-44 signatures` : `${ok} of ${res.length} signatures valid`;
      note.textContent = `Checked by your browser in ${(performance.now() - t0).toFixed(0)} ms. ${txs.length - pqTxs.length === 0 ? 'No ECDSA transactions: they are rejected by the protocol.' : ''}`;
      bar.hidden = true;
    });
    setTimeout(start, 30); // after the rows are on the page
    return section;
  }

  // ================================================================ reusable pieces
  function hashText(full, head = 10, tail = 8) {
    // full value on wide screens, shortened in the middle on narrow ones
    const short = full.length > head + tail + 3 ? `${full.slice(0, head)}…${full.slice(-tail)}` : full;
    return [h('span', { class: 'full' }, full), h('span', { class: 'short' }, short)];
  }
  const linkBlock = (n) => h('a', { class: 'mono', href: `#/block/${n}` }, `#${fmtInt(n)}`);
  const linkTx = (hash, head, tail) => h('a', { class: 'mono hashlink', href: `#/tx/${hash}`, title: hash }, hashText(hash, head, tail));
  function linkAddr(a, { head = 8, tail = 6 } = {}) {
    if (!a) return h('span', { class: 'muted' }, '—');
    const c = K.checksum(a);
    const name = label(a);
    return h('a', { class: 'mono hashlink', href: `#/address/${c}`, title: c },
      name ? [h('span', { class: 'tag' }, name), h('span', { class: 'short-only' }, `${c.slice(0, 6)}…${c.slice(-4)}`)] : hashText(c, head, tail));
  }
  function copyBtn(text) {
    const b = h('button', { class: 'copy', type: 'button', title: 'Copy', 'aria-label': 'Copy' }, 'Copy');
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Failed';
      }
      setTimeout(() => (b.textContent = 'Copy'), 1300);
    });
    return b;
  }
  const badge = (text, kind = '') => h('span', { class: `badge ${kind}` }, text);
  function statusBadge(n) {
    if (state.finalized !== null && n <= state.finalized) return badge('Finalized', 'ok');
    if (state.safe !== null && n <= state.safe) return badge('Safe', 'info');
    return badge('Unfinalized', 'warn');
  }
  function kv(rows) {
    return h('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, ...v]) => [h('dt', null, k), h('dd', null, v)]));
  }
  function hexBox(value, title) {
    const n = bytesLen(value);
    if (!n) return h('span', { class: 'muted' }, 'none');
    const d = h('details', { class: 'hexbox' },
      h('summary', null, `${title || 'Show'} · ${fmtInt(n)} bytes`),
      h('div', { class: 'hexwrap' }, h('code', { class: 'mono hex' }, value), copyBtn(value)));
    return d;
  }
  const panel = (title, extra, ...body) => h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, title), extra), body);
  const loading = (text = 'Loading from the node…') => h('div', { class: 'loading' }, h('span', { class: 'hexspin' }), text);
  const errorBox = (msg) => h('div', { class: 'error-box' }, h('strong', null, 'Something went wrong. '), msg);
  function gasBar(used, limit) {
    const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
    const bar = h('span', { class: 'gasbar' }, h('i'));
    bar.firstChild.style.width = `${pct.toFixed(2)}%`;
    return h('span', { class: 'gas' }, `${fmtInt(used)} / ${fmtInt(limit)} (${pct.toFixed(pct < 1 && pct > 0 ? 3 : 1)}%)`, bar);
  }

  // ================================================================ chain state
  const state = {
    head: null,
    finalized: null,
    safe: null,
    chainId: null,
    client: '',
    peers: null,
    pending: null,
    blocks: new Map(), // number -> full block (with transactions)
  };

  async function fetchBlocks(numbers) {
    const missing = numbers.filter((n) => n >= 0 && !state.blocks.has(n));
    for (let i = 0; i < missing.length; i += 100) {
      const part = missing.slice(i, i + 100);
      const res = await rpc.batch(part.map((n) => ['eth_getBlockByNumber', [hex(n), true]]));
      res.forEach((b, j) => b && state.blocks.set(part[j], b));
    }
    // keep memory bounded
    if (state.blocks.size > 400) {
      const keys = [...state.blocks.keys()].sort((a, b) => a - b);
      for (const k of keys.slice(0, state.blocks.size - 400)) state.blocks.delete(k);
    }
    return numbers.map((n) => state.blocks.get(n)).filter(Boolean);
  }

  async function refreshMeta() {
    const [fin, safe, peers, pool, chainId, client] = await rpc.batch([
      ['eth_getBlockByNumber', ['finalized', false]],
      ['eth_getBlockByNumber', ['safe', false]],
      ['net_peerCount'],
      ['txpool_status'],
      ['eth_chainId'],
      ['web3_clientVersion'],
    ]);
    state.finalized = fin ? num(fin.number) : null;
    state.safe = safe ? num(safe.number) : null;
    state.peers = peers === null ? null : num(peers);
    state.pending = pool ? num(pool.pending) + num(pool.queued) : null;
    state.chainId = chainId ? num(chainId) : null;
    state.client = client || '';
    $('#client').textContent = state.client ? state.client.split('/').slice(0, 2).join(' ') : '';
  }

  // ================================================================ router
  let routeToken = 0;
  let currentView = null;
  const view = () => $('#view');
  // Puts a page into #view. Optional parts are passed as null/false; the DOM's own
  // replaceChildren() would show those as the text "null", so they are dropped here.
  const show = (...kids) => view().replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));

  function route() {
    const token = ++routeToken;
    const parts = (location.hash.replace(/^#\/?/, '') || '').split('/');
    const [page, arg] = [parts[0] || '', decodeURIComponent(parts[1] || '')];
    window.scrollTo({ top: 0 });
    document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === (page || 'home')));
    currentView = page || 'home';
    const guard = (fn) => fn(token).catch((e) => token === routeToken && show(errorBox(e.message)));
    if (!page) return guard(renderHome);
    if (page === 'block') return guard((t) => renderBlock(t, arg));
    if (page === 'tx') return guard((t) => renderTx(t, arg));
    if (page === 'address') return guard((t) => renderAddress(t, arg));
    if (page === 'search') return guard((t) => runSearch(t, arg));
    if (page === 'quantum') return guard(renderQuantum);
    show(errorBox('Page not found.'));
  }
  const live = (token) => token === routeToken;

  // ================================================================ home
  const stat = (key, labelText, sub) =>
    h('div', { class: 'stat' }, h('span', { class: 'label' }, labelText), h('span', { class: 'value', id: `s-${key}` }, '…'), h('span', { class: 'sub', id: `s-${key}-sub` }, sub || ''));

  async function renderHome(token) {
    show(
      h('section', { class: 'hero reveal' },
        h('h1', { class: 'title' }, 'Explore the ', h('span', { class: 'grad' }, 'post-quantum'), ' chain'),
        h('p', { class: 'lede' }, 'Blocks, transactions and accounts of Ksarovar, read live from the node by your browser. No servers, no database, no indexer.')),
      h('section', { class: 'stats reveal' },
        stat('head', 'Latest block'),
        stat('final', 'Finalized'),
        stat('btime', 'Block time'),
        stat('fee', 'Base fee'),
        stat('txs', `Txs · last ${HOME_SCAN} blocks`),
        stat('gas', 'Gas used · latest'),
        stat('pool', 'Pending txs'),
        stat('chain', 'Chain ID')),
      shieldBanner(),
      h('div', { class: 'cols reveal' },
        panel('Latest blocks', h('span', { class: 'pill-live' }, h('span', { class: 'dot' }), 'live'), h('div', { class: 'list', id: 'home-blocks' }, loading())),
        panel('Latest transactions', null, h('div', { class: 'list', id: 'home-txs' }, loading()))),
    );
    if (state.head) await updateHome(token, null);
  }

  function shieldBanner() {
    const metric = (id, lbl, val) => h('div', { class: 'qmetric' }, h('span', { class: 'qmetric-value', id }, val), h('span', { class: 'label' }, lbl));
    return h('section', { class: 'shield-banner reveal' },
      h('div', { class: 'shield-visual', 'aria-hidden': 'true' }, h('span', { class: 'orbit o1' }), h('span', { class: 'orbit o2' }), shieldIcon('shield-big')),
      h('div', { class: 'shield-text' },
        h('div', { class: 'eyebrow' }, 'Quantum shield'),
        h('h2', null, h('span', { class: 'grad', id: 'q-pct' }, '100%'), ' of transactions are quantum-safe'),
        h('p', { class: 'note', id: 'q-sub' }, 'Every transaction on Ksarovar is signed with ML-DSA-44 (NIST FIPS 204). ECDSA, which quantum computers can break, is rejected by the protocol.')),
      h('div', { class: 'shield-metrics' },
        metric('q-verified', 'verified by your browser', '…'),
        metric('q-ecdsa', 'ECDSA transactions', '0'),
        metric('q-ms', 'avg check time', '…')),
      h('a', { class: 'btn shield-cta', href: '#/quantum' }, 'How it works →'));
  }

  function updateShield(txList, seenTotal, seenPq) {
    const pct = seenTotal ? (seenPq / seenTotal) * 100 : 100;
    const set = (id, v) => {
      const e = $(`#${id}`);
      if (e) e.textContent = v;
    };
    set('q-pct', `${pct === 100 ? '100' : pct.toFixed(1)}%`);
    set('q-ecdsa', fmtInt(seenTotal - seenPq));
    verifyMany(txList.filter((t) => PQ.isPQType(num(t.type))), (r, i, tx) => {
      const row = document.querySelector(`#home-txs [data-tx="${tx.hash}"] .pqb`);
      if (row) {
        row.textContent = r.ok ? 'PQ ✓' : 'PQ ✗';
        row.classList.add(r.ok ? 'verified' : 'bad');
      }
    }).then(() => {
      const s = PQ.stats;
      set('q-verified', `${fmtInt(s.valid)}/${fmtInt(s.verified)}`);
      set('q-ms', s.verified ? `${(s.totalMs / s.verified).toFixed(0)} ms` : '—');
      const sub = $('#q-sub');
      if (sub && seenTotal) {
        sub.textContent = `${fmtInt(seenPq)} of ${fmtInt(seenTotal)} recent transactions are ML-DSA-44 signed, and your browser re-verified ${fmtInt(s.valid)} lattice signatures itself. ECDSA transactions, which a quantum computer could forge, are rejected by the protocol.`;
      }
    });
  }

  let shownTop = null;
  let deepTxs = null; // most recent transactions older than the dashboard window
  let deepScanning = false;
  const DEEP_SCAN_MAX = 2000;

  /** Walks back from `from` (inclusive) until 10 transactions or DEEP_SCAN_MAX blocks. Not cached in state.blocks. */
  async function deepScan(from) {
    const out = [];
    for (let top = from; top >= 0 && out.length < 10 && from - top < DEEP_SCAN_MAX; top -= 100) {
      const nums = [];
      for (let n = top; n > top - 100 && n >= 0; n--) nums.push(n);
      const res = await rpc.batch(nums.map((n) => ['eth_getBlockByNumber', [hex(n), true]]));
      for (const b of res) {
        if (!b) continue;
        for (let i = b.transactions.length - 1; i >= 0 && out.length < 10; i--) {
          out.push({ tx: b.transactions[i], block: { number: b.number, timestamp: b.timestamp } });
        }
        if (out.length >= 10) break;
      }
    }
    return out;
  }

  async function updateHome(token, newHeadNum) {
    if (!live(token) || currentView !== 'home' || !state.head) return;
    const top = num(state.head.number);
    const nums = [];
    for (let n = top; n > top - HOME_SCAN && n >= 0; n--) nums.push(n);
    const blocks = await fetchBlocks(nums);
    if (!live(token) || currentView !== 'home') return;
    const latest = blocks[0];
    if (!latest) return;

    // stats
    const set = (k, v, sub) => {
      const e = $(`#s-${k}`);
      if (!e) return;
      if (e.textContent !== String(v)) {
        e.textContent = v;
        e.classList.remove('flash');
        void e.offsetWidth;
        e.classList.add('flash');
      }
      if (sub !== undefined) $(`#s-${k}-sub`).textContent = sub;
    };
    set('head', fmtInt(top));
    $('#s-head-sub').replaceChildren(ageEl(num(latest.timestamp)));
    set('final', state.finalized === null ? '—' : fmtInt(state.finalized), state.finalized === null ? 'not yet' : `${top - state.finalized} blocks behind head`);
    const span = blocks.slice(0, 21);
    const dt = span.length > 1 ? (num(span[0].timestamp) - num(span[span.length - 1].timestamp)) / (span.length - 1) : 0;
    set('btime', dt ? `${dt.toFixed(1)} s` : '—', `avg of last ${span.length - 1} blocks`);
    set('fee', gwei(big(latest.baseFeePerGas)), 'burned per gas');
    const txCount = blocks.reduce((s, b) => s + b.transactions.length, 0);
    const secs = blocks.length > 1 ? num(blocks[0].timestamp) - num(blocks[blocks.length - 1].timestamp) : 0;
    set('txs', fmtInt(txCount), secs ? `${(txCount / secs).toFixed(3)} tx/s` : '');
    set('gas', `${((num(latest.gasUsed) / num(latest.gasLimit)) * 100).toFixed(2)}%`, `${fmtInt(num(latest.gasUsed))} of ${(num(latest.gasLimit) / 1e6).toFixed(0)}M`);
    set('pool', state.pending === null ? '—' : fmtInt(state.pending), 'in the node\'s pool');
    set('chain', state.chainId ?? '—', state.peers === null ? '' : `${state.peers} peer${state.peers === 1 ? '' : 's'}`);

    // latest blocks
    const bl = $('#home-blocks');
    bl.replaceChildren(
      ...blocks.slice(0, 10).map((b) => {
        const n = num(b.number);
        const row = h('a', { class: `row block-row${shownTop !== null && n > shownTop ? ' new' : ''}`, href: `#/block/${n}` },
          h('span', { class: 'hexnum' }, h('span', null, 'Bk')),
          h('span', { class: 'main' }, h('span', { class: 'mono strong' }, `#${fmtInt(n)}`), ageEl(num(b.timestamp))),
          h('span', { class: 'mid' }, h('span', { class: 'muted' }, 'Fee recipient'), h('span', { class: 'mono' }, label(b.miner) || `${K.checksum(b.miner).slice(0, 8)}…${b.miner.slice(-4)}`)),
          h('span', { class: 'end' }, badge(`${b.transactions.length} tx${b.transactions.length === 1 ? '' : 's'}`, b.transactions.length ? 'info' : ''), statusBadge(n)));
        return row;
      }),
    );

    // latest transactions: the dashboard window first, then older ones found once by a deeper scan
    const txs = [];
    for (const b of blocks) {
      for (let i = b.transactions.length - 1; i >= 0 && txs.length < 10; i--) txs.push({ tx: b.transactions[i], block: b });
      if (txs.length >= 10) break;
    }
    if (txs.length < 10 && deepTxs === null && !deepScanning) {
      deepScanning = true;
      deepScan(top - blocks.length)
        .then((found) => {
          deepTxs = found;
          deepScanning = false;
          updateHome(routeToken, null).catch(() => {});
        })
        .catch(() => (deepScanning = false));
    }
    if (txs.length < 10 && deepTxs) {
      const seen = new Set(txs.map((t) => t.tx.hash));
      for (const t of deepTxs) if (txs.length < 10 && !seen.has(t.tx.hash)) txs.push(t);
    }
    const tl = $('#home-txs');
    if (!txs.length) {
      tl.replaceChildren(deepScanning ? loading('Looking for older transactions…') : h('div', { class: 'empty' }, 'No transactions found in recent blocks.', h('br'), 'Send some KSR with the faucet and they appear here live.'));
    } else {
      tl.replaceChildren(
        ...txs.map(({ tx, block }) =>
          h('div', { class: `row tx-row${newHeadNum !== null && num(block.number) === newHeadNum ? ' new' : ''}`, dataset: { tx: tx.hash } },
            h('span', { class: 'hexnum tx' }, h('span', null, 'Tx')),
            h('span', { class: 'main' }, linkTx(tx.hash, 10, 6), ageEl(num(block.timestamp))),
            h('span', { class: 'mid' },
              h('span', { class: 'fromto' }, h('span', { class: 'muted' }, 'From '), linkAddr(tx.from, { head: 6, tail: 4 })),
              h('span', { class: 'fromto' }, h('span', { class: 'muted' }, 'To '), tx.to ? linkAddr(tx.to, { head: 6, tail: 4 }) : h('span', { class: 'tag' }, 'Contract creation'))),
            h('span', { class: 'end' }, h('span', { class: 'value-chip' }, ksr(big(tx.value), 4)),
              PQ.isPQType(num(tx.type)) ? h('span', { class: 'badge pq pqb', title: 'ML-DSA-44 signed; checked by your browser' }, 'PQ') : badge('ECDSA', 'err')))),
      );
    }

    // quantum shield: share of post-quantum transactions among those seen, and browser verification
    const seen = new Map();
    for (const b of blocks) for (const t of b.transactions) seen.set(t.hash, t);
    for (const t of deepTxs || []) seen.set(t.tx.hash, t.tx);
    const seenPq = [...seen.values()].filter((t) => PQ.isPQType(num(t.type))).length;
    updateShield(txs.map((t) => t.tx), seen.size, seenPq);
    shownTop = top;
  }

  // ================================================================ block
  async function renderBlock(token, id) {
    show(loading());
    let b;
    if (/^\d+$/.test(id)) b = await rpc.call('eth_getBlockByNumber', [hex(id), true]);
    else if (isHash(id)) b = await rpc.call('eth_getBlockByHash', [id, true]);
    else throw new Error('That is not a block number or block hash.');
    if (!live(token)) return;
    if (!b) return show(errorBox(`Block ${id} was not found (it may not exist yet).`));
    const n = num(b.number);
    const gasUsed = num(b.gasUsed);
    const burned = big(b.baseFeePerGas) * big(b.gasUsed);
    const head = state.head ? num(state.head.number) : n;
    const nav = h('div', { class: 'pager' },
      n > 0 ? h('a', { class: 'btn', href: `#/block/${n - 1}` }, '← Prev') : null,
      n < head ? h('a', { class: 'btn', href: `#/block/${n + 1}` }, 'Next →') : null);

    const txRows = b.transactions.map((tx, i) =>
      h('div', { class: 'row tx-row', dataset: { tx: tx.hash } },
        h('span', { class: 'hexnum tx' }, h('span', null, String(i))),
        h('span', { class: 'main' }, linkTx(tx.hash, 10, 6), h('span', { class: 'muted small' }, TX_TYPES[num(tx.type)] || `Type ${num(tx.type)}`)),
        h('span', { class: 'mid' },
          h('span', { class: 'fromto' }, h('span', { class: 'muted' }, 'From '), linkAddr(tx.from, { head: 6, tail: 4 })),
          h('span', { class: 'fromto' }, h('span', { class: 'muted' }, 'To '), tx.to ? linkAddr(tx.to, { head: 6, tail: 4 }) : h('span', { class: 'tag' }, 'Contract creation'))),
        h('span', { class: 'end' }, h('span', { class: 'value-chip' }, ksr(big(tx.value), 4)))));

    const wd = b.withdrawals || [];
    show(
      h('div', { class: 'page-head reveal' }, h('div', null, h('div', { class: 'eyebrow' }, 'Block'), h('h1', { class: 'page-title mono' }, `#${fmtInt(n)}`)), nav),
      panel('Overview', statusBadge(n), kv([
        ['Block hash', h('span', { class: 'mono wrap' }, b.hash), copyBtn(b.hash)],
        ['Status', statusBadge(n), state.finalized !== null ? h('span', { class: 'muted small' }, ` finalized head #${fmtInt(state.finalized)}`) : null],
        ['Timestamp', ageEl(num(b.timestamp)), h('span', { class: 'muted small' }, ` · ${new Date(num(b.timestamp) * 1000).toLocaleString()}`)],
        ['Transactions', `${b.transactions.length} transaction${b.transactions.length === 1 ? '' : 's'}`],
        ['Withdrawals', `${wd.length} (validator rewards paid to the execution layer)`],
        ['Fee recipient', linkAddr(b.miner)],
        ['Gas used', gasBar(gasUsed, num(b.gasLimit))],
        ['Base fee', gwei(big(b.baseFeePerGas))],
        ['Burned fees', ksr(burned, 9)],
        ['Size', `${fmtInt(num(b.size))} bytes`],
        ['Parent', n > 0 ? h('a', { class: 'mono wrap', href: `#/block/${b.parentHash}` }, b.parentHash) : h('span', { class: 'muted' }, 'genesis')],
        ['State root', h('span', { class: 'mono wrap' }, b.stateRoot)],
        b.parentBeaconBlockRoot ? ['Beacon block root', h('span', { class: 'mono wrap' }, b.parentBeaconBlockRoot)] : null,
        ['Extra data', h('span', { class: 'mono wrap' }, b.extraData)],
      ])),
      b.transactions.length ? quantumBlockPanel(token, b.transactions) : null,
      panel(`Transactions (${b.transactions.length})`, null, txRows.length ? h('div', { class: 'list' }, txRows) : h('div', { class: 'empty' }, 'This block has no transactions.')),
      wd.length
        ? panel(`Withdrawals (${wd.length})`, null, h('div', { class: 'list' }, wd.map((w) =>
          h('div', { class: 'row' },
            h('span', { class: 'hexnum' }, h('span', null, 'W')),
            h('span', { class: 'main' }, h('span', null, `Validator ${fmtInt(num(w.validatorIndex))}`), h('span', { class: 'muted small' }, `index ${fmtInt(num(w.index))}`)),
            h('span', { class: 'mid' }, linkAddr(w.address)),
            h('span', { class: 'end' }, h('span', { class: 'value-chip' }, ksr(big(w.amount) * 1000000000n, 6)))))))
        : null,
    );
  }

  // ================================================================ transaction
  async function renderTx(token, hash) {
    if (!isHash(hash)) throw new Error('That is not a transaction hash (0x + 64 hex characters).');
    show(loading());
    const [tx, rc] = await rpc.batch([['eth_getTransactionByHash', [hash]], ['eth_getTransactionReceipt', [hash]]]);
    if (!live(token)) return;
    if (!tx) return show(errorBox('Transaction not found on this node.'));
    const blockNum = tx.blockNumber ? num(tx.blockNumber) : null;
    const block = blockNum !== null ? (await fetchBlocks([blockNum]))[0] : null;
    if (!live(token)) return;

    const type = num(tx.type);
    const pending = !rc;
    const ok = rc && rc.status === '0x1';
    const gasUsed = rc ? big(rc.gasUsed) : 0n;
    const price = rc ? big(rc.effectiveGasPrice) : big(tx.gasPrice);
    const fee = gasUsed * price;
    const burned = block ? gasUsed * big(block.baseFeePerGas) : 0n;
    const selector = tx.to && tx.input && tx.input.length >= 10 ? tx.input.slice(0, 10) : null; // deployments carry bytecode, not a call
    const head = state.head ? num(state.head.number) : blockNum;

    // post-quantum signature panel
    let pq = null;
    if (tx.pqPublicKey) {
      const derived = K.checksum(K.toHex(K.keccak256(K.fromHex(tx.pqPublicKey))).slice(-40));
      const r = PQ.verifyCached(tx);
      pq = h('section', { class: `panel quantum-panel ${r.ok ? 'is-valid' : 'is-invalid'}` },
        h('div', { class: 'panel-head' }, h('h2', null, shieldIcon(), ' Quantum-safe signature'), badge('ML-DSA-44 · NIST FIPS 204', 'pq')),
        h('div', { class: 'verdict' },
          h('div', { class: 'verdict-icon' }, r.ok ? '✓' : '✗'),
          h('div', null,
            h('div', { class: 'verdict-title' }, r.ok ? 'Signature verified in your browser' : 'Signature check failed'),
            h('div', { class: 'note' }, r.ok
              ? `Your browser rebuilt the signed message and checked the ${fmtInt(bytesLen(tx.pqSignature))}-byte lattice signature with ML-DSA-44 in ${r.ms.toFixed(1)} ms. No node had to be trusted for this.`
              : `Reason: ${r.reason}.`))),
        kv([
          ['Signature (FIPS 204)', r.signatureOk ? badge('✓ valid for this public key', 'ok') : badge('✗ invalid', 'err'), h('span', { class: 'muted small' }, ' context "ksarovar/tx/v1"')],
          ['Sender address', r.addressOk ? badge('✓ keccak256(publicKey)[12:] = sender', 'ok') : badge('✗ address does not match the key', 'err')],
          ['Derived address', linkAddr(derived)],
          ['Signed message', h('span', { class: 'mono wrap small' }, r.sighash || '—')],
          ['Public key', hexBox(tx.pqPublicKey, 'Show public key')],
          ['Signature', hexBox(tx.pqSignature, 'Show signature')],
          ['Why it is quantum-safe', h('span', { class: 'note' }, 'ML-DSA is built on lattice problems (Module-LWE). Shor\'s algorithm, which breaks the ECDSA signatures of Ethereum and Bitcoin, does not apply to it.')],
          ['Size', `${fmtInt(bytesLen(tx.pqPublicKey))} B key + ${fmtInt(bytesLen(tx.pqSignature))} B signature (ECDSA: 64 B key, 65 B signature)`],
        ]));
    }

    const logs = rc?.logs || [];
    show(
      h('div', { class: 'page-head reveal' }, h('div', null, h('div', { class: 'eyebrow' }, 'Transaction'), h('h1', { class: 'page-title mono wrap' }, hashText(hash, 14, 10))),
        pending ? badge('Pending', 'warn big') : ok ? badge('✓ Success', 'ok big') : badge('✗ Failed', 'err big')),
      panel('Overview', PQ.isPQType(type) ? badge(type === PQ.PQ_BLOB_TX ? 'Post-quantum blob' : 'Post-quantum', 'pq') : null, kv([
        ['Transaction hash', h('span', { class: 'mono wrap' }, hash), copyBtn(hash)],
        ['Status', pending ? badge('Pending (in the pool)', 'warn') : ok ? badge('Success', 'ok') : badge('Failed (reverted)', 'err')],
        ['Block', blockNum !== null ? [linkBlock(blockNum), ' ', statusBadge(blockNum), h('span', { class: 'muted small' }, ` ${fmtInt(head - blockNum + 1)} confirmation${head - blockNum ? 's' : ''}`)] : h('span', { class: 'muted' }, 'not yet included')],
        block ? ['Timestamp', ageEl(num(block.timestamp)), h('span', { class: 'muted small' }, ` · ${new Date(num(block.timestamp) * 1000).toLocaleString()}`)] : null,
        ['From', linkAddr(tx.from), copyBtn(K.checksum(tx.from))],
        tx.to ? ['To', linkAddr(tx.to), copyBtn(K.checksum(tx.to))] : ['Contract created', rc?.contractAddress ? linkAddr(rc.contractAddress) : h('span', { class: 'muted' }, 'pending')],
        ['Value', h('span', { class: 'value-chip big' }, ksr(big(tx.value), 18))],
        selector ? ['Method', h('span', { class: 'tag' }, SELECTORS.get(selector) || 'unknown method'), h('span', { class: 'mono muted small' }, ` ${selector}`)] : null,
        ['Transaction fee', rc ? ksr(fee, 12) : h('span', { class: 'muted' }, 'when mined'), rc ? h('span', { class: 'muted small' }, ` · burned ${ksr(burned, 12)}`) : null],
        ['Gas', rc ? gasBar(Number(gasUsed), num(tx.gas)) : `limit ${fmtInt(num(tx.gas))}`],
        ['Gas price', gwei(price), tx.maxFeePerGas ? h('span', { class: 'muted small' }, ` · max ${gwei(big(tx.maxFeePerGas))}, tip ${gwei(big(tx.maxPriorityFeePerGas))}`) : null],
        ['Type', `${TX_TYPES[type] || 'Unknown'} (0x${type.toString(16)})`],
        ...(type === PQ.PQ_BLOB_TX ? blobRows(tx, rc) : []),
        ['Nonce', fmtInt(num(tx.nonce)), tx.transactionIndex ? h('span', { class: 'muted small' }, ` · position ${num(tx.transactionIndex)} in block`) : null],
        ['Input data', hexBox(tx.input, 'Show input')],
      ])),
      pq,
      panel(`Logs (${logs.length})`, null, logs.length
        ? h('div', { class: 'logs' }, logs.map((l) =>
          h('div', { class: 'log' },
            h('div', { class: 'log-head' }, h('span', { class: 'hexnum small' }, h('span', null, String(num(l.logIndex)))), linkAddr(l.address), TOPICS.get(l.topics[0]) ? h('span', { class: 'tag' }, TOPICS.get(l.topics[0])) : null),
            kv([
              ...l.topics.map((t, i) => [`Topic ${i}`, h('span', { class: 'mono wrap small' }, t)]),
              ['Data', bytesLen(l.data) ? h('span', { class: 'mono wrap small' }, l.data) : h('span', { class: 'muted' }, 'none')],
            ]))))
        : h('div', { class: 'empty' }, pending ? 'Logs appear once the transaction is mined.' : 'No events were emitted.')),
    );
  }

  // ================================================================ address
  async function renderAddress(token, addr) {
    if (!isAddr(addr)) throw new Error('That is not an address (0x + 40 hex characters).');
    show(loading());
    const [bal, nonce, code] = await rpc.batch([
      ['eth_getBalance', [addr, 'latest']],
      ['eth_getTransactionCount', [addr, 'latest']],
      ['eth_getCode', [addr, 'latest']],
    ]);
    if (!live(token)) return;
    const c = K.checksum(addr);
    const isContract = code && code !== '0x';
    const lower = addr.toLowerCase();

    const results = h('div', { class: 'list', id: 'addr-txs' });
    const progress = h('div', { class: 'progress', hidden: true }, h('i'));
    const info = h('p', { class: 'note' }, 'There is no indexer: your browser reads recent blocks from the node and keeps every transaction that involves this address.');
    const more = h('button', { class: 'btn primary', type: 'button' }, `Scan ${fmtInt(CFG.ADDRESS_SCAN_BLOCKS)} blocks`);
    const pqBox = h('div');
    let nextTop = state.head ? num(state.head.number) : null;
    let scanned = 0;
    let found = 0;
    let pqShown = false;

    async function scan() {
      if (nextTop === null) nextTop = num(await rpc.call('eth_blockNumber'));
      if (nextTop < 0) return;
      more.disabled = true;
      progress.hidden = false;
      const bottom = Math.max(0, nextTop - CFG.ADDRESS_SCAN_BLOCKS + 1);
      for (let top = nextTop; top >= bottom; top -= 100) {
        if (!live(token)) return;
        const nums = [];
        for (let n = top; n > top - 100 && n >= bottom; n--) nums.push(n);
        const blocks = await fetchBlocks(nums);
        for (const b of blocks) {
          for (const tx of b.transactions) {
            const from = tx.from.toLowerCase() === lower;
            const to = tx.to && tx.to.toLowerCase() === lower;
            if (!from && !to) continue;
            found++;
            if (from && tx.pqPublicKey && !pqShown) {
              pqShown = true;
              const derived = K.toHex(K.keccak256(K.fromHex(tx.pqPublicKey))).slice(-40);
              pqBox.replaceChildren(panel('Post-quantum account', badge('ML-DSA-44', 'pq'), kv([
                ['Public key', 'revealed in ', linkTx(tx.hash, 10, 6)],
                ['Address check', derived === lower.slice(2) ? badge('✓ keccak256(publicKey)[12:] = this address', 'ok') : badge('✗ mismatch', 'err')],
                ['Key size', `${fmtInt(bytesLen(tx.pqPublicKey))} bytes (ECDSA keys are 64 bytes)`],
              ])));
            }
            const dir = from && to ? 'SELF' : from ? 'OUT' : 'IN';
            results.append(h('div', { class: 'row tx-row' },
              h('span', { class: `dir ${dir.toLowerCase()}` }, dir),
              h('span', { class: 'main' }, linkTx(tx.hash, 10, 6), h('span', { class: 'muted small' }, ['Block ', linkBlock(num(b.number)), ' · ', ageEl(num(b.timestamp))])),
              h('span', { class: 'mid' }, h('span', { class: 'fromto' }, h('span', { class: 'muted' }, dir === 'IN' ? 'From ' : 'To '),
                dir === 'IN' ? linkAddr(tx.from, { head: 6, tail: 4 }) : tx.to ? linkAddr(tx.to, { head: 6, tail: 4 }) : h('span', { class: 'tag' }, 'Contract creation'))),
              h('span', { class: 'end' }, h('span', { class: `value-chip ${dir === 'IN' ? 'in' : ''}` }, `${dir === 'OUT' ? '−' : dir === 'IN' ? '+' : ''}${ksr(big(tx.value), 4)}`))));
          }
        }
        scanned += nums.length;
        progress.firstChild.style.width = `${Math.min(100, ((nextTop - top + nums.length) / (nextTop - bottom + 1)) * 100)}%`;
        info.textContent = `Scanned ${fmtInt(scanned)} blocks (#${fmtInt(Math.max(bottom, top - 99))} – #${fmtInt(state.head ? num(state.head.number) : nextTop)}) in your browser · ${found} transaction${found === 1 ? '' : 's'} found.`;
      }
      nextTop = bottom - 1;
      progress.hidden = true;
      more.disabled = nextTop < 0;
      more.textContent = nextTop < 0 ? 'Reached genesis' : `Scan ${fmtInt(CFG.ADDRESS_SCAN_BLOCKS)} older blocks`;
      if (!found && !results.childElementCount) results.replaceChildren(h('div', { class: 'empty' }, 'No transactions found in the scanned blocks.'));
      else results.querySelector('.empty')?.remove();
    }
    more.addEventListener('click', () => scan().catch((e) => (info.textContent = e.message)));

    show(
      h('div', { class: 'page-head reveal' },
        h('div', null, h('div', { class: 'eyebrow' }, isContract ? 'Contract' : 'Account'),
          h('h1', { class: 'page-title mono wrap' }, hashText(c, 12, 10)), label(c) ? h('div', null, h('span', { class: 'tag big' }, label(c))) : null),
        copyBtn(c)),
      h('section', { class: 'stats three reveal' },
        h('div', { class: 'stat' }, h('span', { class: 'label' }, 'Balance'), h('span', { class: 'value' }, units(big(bal), 18, 6)), h('span', { class: 'sub' }, SYM)),
        h('div', { class: 'stat' }, h('span', { class: 'label' }, isContract ? 'Contract nonce' : 'Transactions sent'), h('span', { class: 'value' }, fmtInt(num(nonce))), h('span', { class: 'sub' }, 'nonce')),
        h('div', { class: 'stat' }, h('span', { class: 'label' }, 'Type'), h('span', { class: 'value' }, isContract ? 'Contract' : 'Account'), h('span', { class: 'sub' }, isContract ? `${fmtInt(bytesLen(code))} bytes of code` : 'externally owned'))),
      pqBox,
      isContract ? panel('Contract code', null, hexBox(code, 'Show bytecode')) : null,
      panel('Recent activity', more, info, progress, results),
    );
    scan().catch((e) => (info.textContent = e.message));
  }

  // ================================================================ quantum security page
  async function renderQuantum(token) {
    // live verification of recent transactions
    const icon = h('div', { class: 'verdict-icon pending' }, h('span', { class: 'hexspin' }));
    const title = h('div', { class: 'verdict-title' }, 'Collecting recent transactions…');
    const note = h('div', { class: 'note' }, 'Your browser downloads them from the node and checks every lattice signature itself.');
    const bar = h('div', { class: 'progress' }, h('i'));
    const list = h('div', { class: 'list' });
    const livePanel = h('section', { class: 'panel quantum-panel' },
      h('div', { class: 'panel-head' }, h('h2', null, shieldIcon(), ' Verify the chain yourself'), badge('runs in your browser', 'pq')),
      h('div', { class: 'verdict' }, icon, h('div', null, title, note)), bar, list);

    const row3 = (a, b, c) => h('div', { class: 'crow' }, h('div', { class: 'ccell what' }, a), h('div', { class: 'ccell old', 'data-l': 'ECDSA (Ethereum, Bitcoin)' }, b), h('div', { class: 'ccell new', 'data-l': 'ML-DSA-44 (Ksarovar)' }, c));
    const compare = panel('ECDSA vs ML-DSA-44', null, h('div', { class: 'compare' },
      h('div', { class: 'crow head' }, h('div', { class: 'ccell what' }, ''), h('div', { class: 'ccell old' }, 'ECDSA · secp256k1'), h('div', { class: 'ccell new' }, 'ML-DSA-44 · Ksarovar')),
      row3('Used by', 'Ethereum, Bitcoin and other EVM chains', 'Every Ksarovar account, from block 0'),
      row3('Hard problem', 'Elliptic-curve discrete logarithm', 'Module lattices (MLWE / MSIS)'),
      row3('Large quantum computer', [h('span', { class: 'x' }, '✗ '), 'Shor\'s algorithm recovers the private key from the public key'], [h('span', { class: 'v' }, '✓ '), 'No known efficient quantum attack']),
      row3('Standard', 'SEC 2 (2000)', 'NIST FIPS 204 (2024), security category 2'),
      row3('Public key / signature', '64 B / 65 B', '1,312 B / 2,420 B'),
      row3('After you send a transaction', 'Your public key is on chain, so a future quantum computer could drain the account', 'Your public key is on chain and stays safe'),
      row3('Upgrade path', 'Hard fork plus moving every account to new keys', 'Nothing to migrate: quantum-safe since genesis')));

    const step = (n, t, d) => h('li', { class: 'step' }, h('span', { class: 'hexnum' }, h('span', null, String(n))), h('div', null, h('div', { class: 'strong' }, t), h('div', { class: 'note mono-note' }, d)));
    const steps = panel('How your browser checks a transaction', null, h('ol', { class: 'steps' },
      step(1, 'Download the transaction from the node', 'eth_getTransactionByHash → fields, pqPublicKey (1,312 B), pqSignature (2,420 B)'),
      step(2, 'Rebuild the exact message that was signed', 'keccak256(0x10 ‖ rlp([chainId, nonce, fees, gas, to, value, data, accessList, publicKey])); a blob transaction (0x11) also signs maxFeePerBlobGas and the blob versioned hashes'),
      step(3, 'Verify the lattice signature (NIST FIPS 204)', 'ML-DSA-44.Verify(publicKey, message, signature, context = "ksarovar/tx/v1")'),
      step(4, 'Check the sender', 'sender == keccak256(publicKey)[12:]  →  the key really owns the account')));

    const st = (ok, t, d) => h('li', { class: `status ${ok ? 'ok' : 'todo'}` }, h('span', { class: 'status-icon' }, ok ? '✓' : '◐'), h('div', null, h('div', { class: 'strong' }, t), h('div', { class: 'note' }, d)));
    // Validator signatures depend on the network: a phase 3b network has the
    // ML-DSA-44 deposit contract (1,312-byte validator keys), older ones Ethereum's.
    const PQ_DEPOSIT_CODEHASH = '0xbd025f60e19bc790971e752f7d488846abb36bcbb695cb5a29f86daa7ea3aba4';
    const valItem = st(false, 'Validator signatures (phase 3)', 'Checking which deposit contract this network uses…');
    rpc.batch([['eth_getCode', ['0x00000000219ab540356cBB839Cbe05303d7705Fa', 'latest']]]).then(([code]) => {
      if (!live(token)) return;
      const pq = code && code !== '0x' && K.toHex(K.keccak256(K.fromHex(code))).toLowerCase() === PQ_DEPOSIT_CODEHASH;
      valItem.replaceWith(pq
        ? st(true, 'Validator signatures (phase 3b)', 'ML-DSA-44: this network\'s deposit contract takes 1,312-byte validator keys, so block, attestation, RANDAO and sync committee signatures are post-quantum. They do not aggregate; aggregation for large validator sets is phase 3c (prototype).')
        : st(false, 'Validator signatures (roadmap, phase 3)', 'BLS12-381, as on Ethereum: this network was created before phase 3b, which uses ML-DSA-44 validator keys in a new network.'));
    }).catch(() => valItem.replaceWith(st(false, 'Validator signatures (phase 3)', 'Could not read the deposit contract: ML-DSA-44 on networks created with phase 3b, BLS12-381 on older ones.')));
    const status = panel('What is quantum-safe today', null, h('ul', { class: 'status-list' },
      st(true, 'Account keys and transaction signatures', 'ML-DSA-44 on every transaction. ECDSA transactions are rejected by the pool, the RPC and block validation.'),
      st(true, 'Signature checks inside smart contracts', 'Precompiles 0x12, 0x13, 0x14 verify ML-DSA-44 / 65 / 87 (EIP-8355 interface).'),
      st(true, 'Wallet keystores', 'scrypt + AES-256-GCM, which keeps a 128-bit margin against Grover\'s algorithm.'),
      st(true, 'Hashes, addresses and state', 'Keccak-256: quantum computers only halve its strength, leaving a large margin.'),
      st(true, 'Execution ↔ consensus link (Engine API)', 'HMAC-SHA256 with a 256-bit secret, symmetric and quantum-safe.'),
      st(true, 'Node-to-node encryption (phase 2a)', 'Hybrid key exchange: secp256k1 + ML-KEM-768 between execution nodes, X25519 + ML-KEM-768 over QUIC between beacon nodes.'),
      st(true, 'Node identities (phase 2b)', 'Every node proves an ML-DSA-44 key when it connects, on both layers. Peer discovery still uses classical keys.'),
      valItem,
      st(true, 'Blob data commitments (phase 4)', 'Post-quantum blob transactions (type 0x11, ML-DSA-44 signed) commit to their data with SHA-256 Merkle trees instead of KZG, so nodes that only sample part of the data can still check it, and bad data is answered with fraud proofs. A network turns them on in its genesis; Ethereum\'s KZG blob transactions (type 3) are always rejected.')));

    show(
      h('section', { class: 'hero reveal' },
        h('div', { class: 'eyebrow' }, 'Quantum security'),
        h('h1', { class: 'title' }, 'Built to survive ', h('span', { class: 'grad' }, 'quantum computers')),
        h('p', { class: 'lede' }, 'A large quantum computer running Shor\'s algorithm could forge the ECDSA signatures that protect Ethereum and Bitcoin accounts. Ksarovar accounts never had ECDSA keys: every transaction is signed with ML-DSA-44, the NIST post-quantum standard, and this page lets your browser prove it.')),
      livePanel, compare, steps, status);

    // gather up to 50 recent transactions: cached dashboard blocks first, then a deeper scan
    const txs = [];
    const seen = new Set();
    const add = (t) => !seen.has(t.hash) && txs.length < 50 && (seen.add(t.hash), txs.push(t));
    [...state.blocks.keys()].sort((a, b) => b - a).forEach((n) => [...state.blocks.get(n).transactions].reverse().forEach(add));
    if (txs.length < 50) {
      const head = state.head ? num(state.head.number) : num(await rpc.call('eth_blockNumber'));
      const found = deepTxs ?? (await deepScan(head));
      found.forEach((t) => add(t.tx));
    }
    if (!live(token)) return;
    if (!txs.length) {
      icon.className = 'verdict-icon';
      icon.textContent = '·';
      title.textContent = 'No transactions found yet';
      note.textContent = 'Send some KSR with the faucet, then come back: every transaction will be checked here.';
      bar.hidden = true;
      return;
    }
    title.textContent = `Verifying ${txs.length} transaction${txs.length === 1 ? '' : 's'}…`;
    const t0 = performance.now();
    const res = await verifyMany(txs, (r, i, tx) => {
      bar.firstChild.style.width = `${((i + 1) / txs.length) * 100}%`;
      list.append(h('div', { class: 'row tx-row' },
        h('span', { class: `hexnum ${r.ok ? '' : 'tx'}` }, h('span', null, r.ok ? '✓' : '✗')),
        h('span', { class: 'main' }, linkTx(tx.hash, 10, 6), h('span', { class: 'muted small' }, r.ok ? `valid ML-DSA-44 · ${r.ms.toFixed(1)} ms` : r.reason || 'not post-quantum')),
        h('span', { class: 'mid' }, h('span', { class: 'fromto' }, h('span', { class: 'muted' }, 'Signer '), linkAddr(tx.from, { head: 6, tail: 4 }))),
        h('span', { class: 'end' }, r.ok ? badge('quantum-safe', 'ok') : badge('failed', 'err'))));
    });
    if (!live(token)) return;
    const ok = res.filter((r) => r.ok).length;
    const all = ok === res.length;
    livePanel.classList.add(all ? 'is-valid' : 'is-invalid');
    icon.className = 'verdict-icon';
    icon.textContent = all ? '✓' : '✗';
    title.textContent = all ? `${ok} of ${res.length} signatures verified: all quantum-safe` : `${ok} of ${res.length} signatures valid`;
    note.textContent = `Checked in ${(performance.now() - t0).toFixed(0)} ms by your browser with ML-DSA-44 (NIST FIPS 204). You did not have to trust the node for this result.`;
    bar.hidden = true;
  }

  // ================================================================ search
  async function runSearch(token, q) {
    q = q.trim();
    show(loading('Searching…'));
    if (/^#?\d+$/.test(q.replace(/,/g, ''))) return void (location.hash = `#/block/${q.replace(/[#,]/g, '')}`);
    if (isAddr(q)) return void (location.hash = `#/address/${q}`);
    if (isHash(q)) {
      const [tx, blk] = await rpc.batch([['eth_getTransactionByHash', [q]], ['eth_getBlockByHash', [q, false]]]);
      if (!live(token)) return;
      if (tx) return void location.replace(`#/tx/${q}`);
      if (blk) return void location.replace(`#/block/${num(blk.number)}`);
      return show(errorBox('No transaction or block with that hash on this node.'));
    }
    show(errorBox('Search for a block number, a transaction or block hash (0x + 64 hex), or an address (0x + 40 hex).'));
  }

  function wireSearch(form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = form.querySelector('input');
      const q = input.value.trim();
      if (!q) return;
      input.blur();
      location.hash = `#/search/${encodeURIComponent(q)}`;
    });
  }

  // ================================================================ connection + settings
  function setConn(status) {
    const pill = $('#conn');
    const text = { live: 'Live', polling: 'Polling', reconnecting: 'Reconnecting', offline: 'Offline' }[status] || status;
    pill.className = `conn ${status}`;
    $('#conn-text').textContent = text;
    pill.title = status === 'live' ? `WebSocket ${settings.ws}` : `HTTP ${settings.rpc}`;
  }

  async function onHead(head) {
    const prev = state.head ? num(state.head.number) : null;
    state.head = head;
    const n = num(head.number);
    try {
      await refreshMeta();
    } catch {
      /* shown by the connection pill */
    }
    if (currentView === 'home') updateHome(routeToken, prev === null ? null : n).catch(() => {});
    const b = $('#head-num');
    if (b) {
      b.textContent = fmtInt(n);
      const pill = $('#conn');
      pill.classList.remove('tick');
      void pill.offsetWidth;
      pill.classList.add('tick');
    }
  }

  function connect() {
    rpc.start(onHead, setConn);
  }

  function openSettings() {
    const dlg = $('#settings');
    $('#set-rpc').value = settings.rpc;
    $('#set-ws').value = settings.ws;
    $('#set-msg').textContent = '';
    dlg.showModal();
  }

  async function saveSettings(e) {
    e.preventDefault();
    const next = { rpc: $('#set-rpc').value.trim(), ws: $('#set-ws').value.trim() };
    const msg = $('#set-msg');
    if (!/^https?:\/\//.test(next.rpc)) return void (msg.textContent = 'The RPC address must start with http:// or https://');
    if (next.ws && !/^wss?:\/\//.test(next.ws)) return void (msg.textContent = 'The WebSocket address must start with ws:// or wss://');
    msg.textContent = 'Testing the node…';
    try {
      const test = new KsrRpc.Rpc(next.rpc, next.ws);
      const id = num(await test.call('eth_chainId'));
      msg.textContent = `Connected: chain ID ${id}.`;
    } catch (err) {
      return void (msg.textContent = err.message);
    }
    localStorage.setItem(STORE, JSON.stringify(next));
    applySettings(next);
    $('#settings').close();
  }

  function applySettings(next) {
    rpc.stop();
    settings = next;
    rpc = new KsrRpc.Rpc(settings.rpc, settings.ws);
    state.blocks.clear();
    state.head = null;
    shownTop = null;
    deepTxs = null;
    connect();
    route();
  }

  // ================================================================ boot
  document.querySelectorAll('form.search').forEach(wireSearch);
  $('#open-settings').addEventListener('click', openSettings);
  $('#settings-form').addEventListener('submit', saveSettings);
  $('#set-cancel').addEventListener('click', () => $('#settings').close());
  $('#set-reset').addEventListener('click', () => {
    localStorage.removeItem(STORE);
    $('#set-rpc').value = CFG.RPC_URL;
    $('#set-ws').value = CFG.WS_URL;
    $('#set-msg').textContent = 'Defaults restored. Press Save to use them.';
  });
  addEventListener('hashchange', route);
  route();
  connect();
})();
