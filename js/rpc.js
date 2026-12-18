/* JSON-RPC client for the browser: single calls, batches, and live new-block
 * notifications over WebSocket (eth_subscribe newHeads) with automatic
 * fallback to polling. Talks straight to the node: no backend in between. */
'use strict';
(() => {
  class RpcError extends Error {
    constructor(message, code) {
      super(message);
      this.code = code;
    }
  }

  class Rpc {
    constructor(httpUrl, wsUrl) {
      this.httpUrl = httpUrl;
      this.wsUrl = wsUrl;
      this.id = 0;
      this.ws = null;
      this.pollTimer = null;
      this.onHead = null;
      this.onStatus = null;
      this.lastHead = null;
      this.closed = false;
    }

    async post(body) {
      let res;
      try {
        res = await fetch(this.httpUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20000),
        });
      } catch (e) {
        throw new RpcError(`Cannot reach the node at ${this.httpUrl} (${e.message}). Check the RPC address in Settings.`, -1);
      }
      if (!res.ok) throw new RpcError(`The node answered HTTP ${res.status}.`, -1);
      return res.json();
    }

    async call(method, params = []) {
      const body = await this.post({ jsonrpc: '2.0', id: ++this.id, method, params });
      if (body.error) throw new RpcError(body.error.message, body.error.code);
      return body.result;
    }

    /** calls: [[method, params], ...] -> results in the same order (errors become null). */
    async batch(calls) {
      if (!calls.length) return [];
      const base = this.id;
      this.id += calls.length;
      const body = await this.post(calls.map(([method, params], i) => ({ jsonrpc: '2.0', id: base + i + 1, method, params: params || [] })));
      if (!Array.isArray(body)) throw new RpcError(body?.error?.message || 'Unexpected batch response', -1);
      const byId = new Map(body.map((r) => [r.id, r]));
      return calls.map((_, i) => {
        const r = byId.get(base + i + 1);
        return r && !r.error ? r.result : null;
      });
    }

    // ------------------------------------------------ live heads
    start(onHead, onStatus) {
      this.onHead = onHead;
      this.onStatus = onStatus;
      // Show the current head right away; the subscription only reports the next one.
      this.call('eth_getBlockByNumber', ['latest', false])
        .then((head) => head && this.emit(head))
        .catch(() => this.onStatus?.('offline'));
      if (this.wsUrl && 'WebSocket' in window) this.connectWs();
      else this.startPolling();
    }

    stop() {
      this.closed = true;
      if (this.ws) this.ws.close();
      clearInterval(this.pollTimer);
    }

    connectWs() {
      let opened = false;
      let ws;
      try {
        ws = new WebSocket(this.wsUrl);
      } catch {
        this.startPolling();
        return;
      }
      this.ws = ws;
      ws.onopen = () => {
        opened = true;
        clearInterval(this.pollTimer);
        this.pollTimer = null;
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_subscribe', params: ['newHeads'] }));
        this.onStatus?.('live');
      };
      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.method === 'eth_subscription' && msg.params?.result?.number) this.emit(msg.params.result);
      };
      ws.onclose = () => {
        if (this.closed) return;
        this.onStatus?.(opened ? 'reconnecting' : 'polling');
        this.startPolling();
        setTimeout(() => !this.closed && this.connectWs(), opened ? 3000 : 15000);
      };
      ws.onerror = () => ws.close();
    }

    startPolling() {
      if (this.pollTimer) return;
      const tick = async () => {
        try {
          const head = await this.call('eth_getBlockByNumber', ['latest', false]);
          if (head) this.emit(head);
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) this.onStatus?.('polling');
        } catch {
          this.onStatus?.('offline');
        }
      };
      tick();
      this.pollTimer = setInterval(tick, 4000);
    }

    emit(head) {
      if (this.lastHead && head.hash === this.lastHead.hash) return;
      this.lastHead = head;
      this.onHead?.(head);
    }
  }

  window.KsrRpc = { Rpc, RpcError };
})();
