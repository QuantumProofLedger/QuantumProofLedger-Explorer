/* Ksarovar faucet visual effects:
 *  - #net: drifting node network in the logo's style (blue at the top, green at the bottom),
 *          with signal pulses travelling along links and links to the mouse pointer
 *  - #fx:  particle burst (window.ksrFx.burst) when KSR is sent
 *  - mouse parallax for the background logo (CSS variables --mx / --my)
 * Everything pauses in background tabs and stays still with "reduce motion". */
'use strict';
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const BLUE = [10, 156, 255];
  const GREEN = [0, 255, 176];
  const mix = (t) => BLUE.map((b, i) => Math.round(b + (GREEN[i] - b) * Math.min(1, Math.max(0, t))));
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(innerWidth * dpr);
    canvas.height = Math.floor(innerHeight * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  // ------------------------------------------------ node network
  const net = document.getElementById('net');
  let nctx = fit(net);
  let nodes = [];
  let pulses = [];
  const mouse = { x: -9999, y: -9999 };
  const LINK = 150;

  function seed() {
    const count = Math.min(110, Math.round((innerWidth * innerHeight) / 15000));
    nodes = Array.from({ length: count }, () => ({
      x: Math.random() * innerWidth,
      y: Math.random() * innerHeight,
      vx: (Math.random() - 0.5) * 0.28,
      vy: (Math.random() - 0.5) * 0.28,
      r: Math.random() < 0.12 ? 2.6 + Math.random() * 2 : 1 + Math.random() * 1.4,
      phase: Math.random() * Math.PI * 2,
    }));
    pulses = [];
  }

  function drawNet(t) {
    const w = innerWidth;
    const h = innerHeight;
    nctx.clearRect(0, 0, w, h);
    if (!reduced) {
      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < -20) n.x = w + 20;
        if (n.x > w + 20) n.x = -20;
        if (n.y < -20) n.y = h + 20;
        if (n.y > h + 20) n.y = -20;
      }
    }
    // links
    nctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < LINK * LINK) {
          const alpha = (1 - Math.sqrt(d2) / LINK) * 0.35;
          nctx.strokeStyle = rgba(mix((a.y + b.y) / 2 / h), alpha);
          nctx.beginPath();
          nctx.moveTo(a.x, a.y);
          nctx.lineTo(b.x, b.y);
          nctx.stroke();
          if (!reduced && Math.random() < 0.0009 && pulses.length < 40) pulses.push({ a, b, p: 0 });
        }
      }
      // links to the pointer
      const mx = a.x - mouse.x;
      const my = a.y - mouse.y;
      const md = Math.sqrt(mx * mx + my * my);
      if (md < 190) {
        nctx.strokeStyle = rgba(mix(a.y / h), (1 - md / 190) * 0.55);
        nctx.beginPath();
        nctx.moveTo(a.x, a.y);
        nctx.lineTo(mouse.x, mouse.y);
        nctx.stroke();
      }
    }
    // nodes
    for (const n of nodes) {
      const c = mix(n.y / h);
      const glow = 0.55 + 0.45 * Math.sin(t / 900 + n.phase);
      nctx.fillStyle = rgba(c, 0.5 + 0.4 * glow);
      nctx.beginPath();
      nctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      nctx.fill();
      if (n.r > 2.5) {
        nctx.fillStyle = rgba(c, 0.08 * glow);
        nctx.beginPath();
        nctx.arc(n.x, n.y, n.r * 5, 0, Math.PI * 2);
        nctx.fill();
      }
    }
    // signal pulses travelling along links
    for (let k = pulses.length - 1; k >= 0; k--) {
      const s = pulses[k];
      s.p += 0.018;
      if (s.p >= 1) {
        pulses.splice(k, 1);
        continue;
      }
      const x = s.a.x + (s.b.x - s.a.x) * s.p;
      const y = s.a.y + (s.b.y - s.a.y) * s.p;
      const c = mix(y / h);
      nctx.fillStyle = rgba(c, 0.95);
      nctx.shadowColor = rgba(c, 1);
      nctx.shadowBlur = 10;
      nctx.beginPath();
      nctx.arc(x, y, 1.8, 0, Math.PI * 2);
      nctx.fill();
      nctx.shadowBlur = 0;
    }
  }

  // ------------------------------------------------ particle burst
  const fx = document.getElementById('fx');
  let fctx = fit(fx);
  let sparks = [];
  let fxRunning = false;

  function burst(x, y, count = 90) {
    if (reduced) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 2 + Math.random() * 6;
      sparks.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 2,
        life: 1,
        decay: 0.012 + Math.random() * 0.02,
        size: 1.5 + Math.random() * 2.5,
        hex: Math.random() < 0.35,
        c: mix(Math.random()),
      });
    }
    if (!fxRunning) {
      fxRunning = true;
      requestAnimationFrame(drawFx);
    }
  }

  function hexPath(ctx, x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      ctx[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a));
    }
    ctx.closePath();
  }

  function drawFx() {
    fctx.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.vx *= 0.97;
      s.vy = s.vy * 0.97 + 0.12;
      s.life -= s.decay;
      if (s.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      fctx.globalAlpha = s.life;
      fctx.shadowColor = rgba(s.c, 1);
      fctx.shadowBlur = 12;
      if (s.hex) {
        fctx.strokeStyle = rgba(s.c, 1);
        fctx.lineWidth = 1.2;
        hexPath(fctx, s.x, s.y, s.size * 2.2);
        fctx.stroke();
      } else {
        fctx.fillStyle = rgba(s.c, 1);
        fctx.beginPath();
        fctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        fctx.fill();
      }
    }
    fctx.globalAlpha = 1;
    fctx.shadowBlur = 0;
    if (sparks.length) requestAnimationFrame(drawFx);
    else fxRunning = false;
  }

  // ------------------------------------------------ wiring
  function loop(t) {
    drawNet(t);
    if (!reduced) requestAnimationFrame(loop);
  }

  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      nctx = fit(net);
      fctx = fit(fx);
      seed();
      if (reduced) drawNet(0);
    }, 150);
  });

  const root = document.documentElement;
  addEventListener('pointermove', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    if (!reduced) {
      root.style.setProperty('--mx', ((e.clientX / innerWidth) * 2 - 1).toFixed(3));
      root.style.setProperty('--my', ((e.clientY / innerHeight) * 2 - 1).toFixed(3));
    }
  });
  document.addEventListener('pointerleave', () => {
    mouse.x = mouse.y = -9999;
  });

  seed();
  requestAnimationFrame(loop);
  window.ksrFx = { burst };
})();
