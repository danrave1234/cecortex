/* Cece's looks. One shared set of drawings, used by the landing page and by the look study,
   so a refinement made here shows up in both. Each look is a function that draws Cece into a
   square of a given size, in whichever of her five states the engine is in. */
window.CeceLooks = (() => {
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const blend = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const hash = i => { const v = Math.sin(i * 12.9898) * 43758.5453; return v - Math.floor(v); };
  const WHITE = [255, 255, 255];
  const arcd = (a, b) => Math.abs((((a - b + Math.PI) % TAU) + TAU) % TAU - Math.PI);   // shortest angle between two directions

  const NAMES = ['idle', 'listening', 'thinking', 'talking', 'ringing'];
  // The drawings read S (eased 0..1 weight of each state) and G (integrated motion).
  // An engine points these at its own copies just before it draws, so several can run side by side.
  let S, G;

  // ---- drawing helpers ----
  function crescent(ctx, x, y, R, ox, oy, k, rot) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const dx = ox * c - oy * s, dy = ox * s + oy * c;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, TAU);
    ctx.moveTo(x + dx + R * k, y + dy);
    ctx.arc(x + dx, y + dy, R * k, 0, TAU);
  }
  const turned = (x, y, px, py, rot) => [x + px * Math.cos(rot) - py * Math.sin(rot), y + px * Math.sin(rot) + py * Math.cos(rot)];
  function glassBody(ctx, x, y, r) {
    const g = ctx.createRadialGradient(x, y - r * .06, r * .1, x, y, r);
    g.addColorStop(0, '#000'); g.addColorStop(.62, '#010101'); g.addColorStop(.86, '#0d0d0d'); g.addColorStop(.96, '#262626'); g.addColorStop(1, '#6a6a6a');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  function rim(ctx, x, y, r, w) {
    const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.45, 'rgba(255,255,255,.1)'); g.addColorStop(1, 'rgba(255,255,255,.75)');
    ctx.strokeStyle = g; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
  }
  function pulses(ctx, x, y, r, t, c, w) {
    if (S.ringing < .03) return;
    for (let j = 0; j < 3; j++) {
      const p = (t * .62 + j / 3) % 1;
      ctx.beginPath(); ctx.arc(x, y, r * (1.08 + p * .7), 0, TAU);
      ctx.strokeStyle = rgba(c, (1 - p) * .5 * S.ringing); ctx.lineWidth = w; ctx.stroke();
    }
  }
  const glow = (ctx, P, c, px) => { if (P.q) { ctx.shadowColor = rgba(c, 1); ctx.shadowBlur = px; } };

  // The Halo sphere on its own: glass body, moving highlights, the coloured streak and a rim.
  function chrome(ctx, x, y, r, t, P, lw) {
    glassBody(ctx, x, y, r);
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
    const rotCap = Math.sin(t * .5) * .24 + .03;
    let [gx, gy] = turned(x, y, -r * .22, -r, rotCap);
    let g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 1.52);
    g.addColorStop(0, '#fff'); g.addColorStop(.42, '#e2e2e2'); g.addColorStop(.8, 'rgba(138,138,138,.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    crescent(ctx, x, y, r, r * .08, r * .29, 1.06, rotCap);
    ctx.fillStyle = g; ctx.fill('evenodd');
    const rotLow = -Math.sin(t * .4 + 2) * .2;
    [gx, gy] = turned(x, y, r * .52, r * 1.04, rotLow);
    g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 1.09);
    g.addColorStop(0, 'rgba(255,255,255,.7)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    crescent(ctx, x, y, r, -r * .06, -r * .087, 1.009, rotLow);
    ctx.fillStyle = g; ctx.fill('evenodd');
    const ri = r * .922, rotIris = -Math.sin(t * .45 + 1) * .55 - .1;
    ctx.beginPath(); ctx.arc(x, y, ri, 0, TAU); ctx.clip();
    [gx, gy] = turned(x, y, -r * .57, -r * .39, rotIris);
    g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 1.09);
    g.addColorStop(0, rgba(P.col.B, 1)); g.addColorStop(.4, rgba(P.col.A, 1)); g.addColorStop(.8, rgba(P.col.C, .6)); g.addColorStop(1, rgba(P.col.C, 0));
    crescent(ctx, x, y, ri, r * .07, r * .078, 1.01, rotIris);
    glow(ctx, P, P.col.A, r * .08);
    ctx.fillStyle = g; ctx.fill('evenodd');
    ctx.restore();
    ctx.shadowBlur = 0;
    rim(ctx, x, y, r, lw * 1.5);
  }
  // A quieter glass disc with one soft highlight, for the directions that draw something on it.
  function glass(ctx, x, y, r, lw, cap) {
    glassBody(ctx, x, y, r);
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
    const g = ctx.createRadialGradient(x - r * .2, y - r, 0, x - r * .2, y - r, r * 1.4);
    g.addColorStop(0, `rgba(255,255,255,${cap})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    crescent(ctx, x, y, r, r * .06, r * .2, 1.03, 0);
    ctx.fillStyle = g; ctx.fill('evenodd');
    ctx.restore();
    rim(ctx, x, y, r, lw * 1.5);
  }

  // ---- Halo: a glass sphere with living threads ----
  function halo(ctx, s, t, P) {
    const x = s / 2, y = s / 2, r = s * .29, lw = Math.max(1, s / 300);
    chrome(ctx, x, y, r, t, P, lw);

    ctx.globalCompositeOperation = 'lighter';
    const amp = .014 + S.listening * .034 + S.thinking * .02 + S.talking * (.012 + .06 * P.env) + S.ringing * .03;
    const act = 1 - S.idle;
    const cols = [blend(WHITE, P.col.B, act), P.col.A, blend(WHITE, P.col.C, act)];
    const K = s < 70 ? 2 : 5, N = s < 70 ? 48 : 140;
    for (let k = 0; k < K; k++) {
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = i / N * TAU;
        const n = Math.sin(a * 3 + G.ph * 1.3 + k * .9) * .5 + Math.sin(a * 5 - G.ph * .9 + k * 1.7) * .3 + Math.sin(a * 9 + G.ph * 2.1 + k) * .2;
        const rr = r * (1.04 + amp * n * (1 + k * .5));
        i ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      const c = cols[k % 3];
      ctx.strokeStyle = rgba(c, .82 - k * .13); ctx.lineWidth = k ? lw : lw * 1.7;
      glow(ctx, P, c, k ? 12 : 24);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    pulses(ctx, x, y, r, t, P.col.B, lw);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Twin C: her initials, nested, as a sound wave ----
  function twin(ctx, s, t, P) {
    const x = s / 2, y = s / 2, R = s * .27;
    const gap = clamp(.62 + S.listening * .34 - S.ringing * .57 + S.talking * P.env * .14, .04, 1.2);
    const beat = 1 + S.talking * P.env * .06 + S.ringing * .04 * Math.sin(t * 9);
    const lw = R * .23;
    ctx.lineCap = 'butt';
    let g = ctx.createLinearGradient(x - R, y - R, x + R, y + R);
    g.addColorStop(0, '#fff'); g.addColorStop(.55, '#bdbdbd'); g.addColorStop(1, '#6f6f6f');
    ctx.strokeStyle = g; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.arc(x, y, R * beat, G.spinA + gap, G.spinA + TAU - gap); ctx.stroke();
    g = ctx.createLinearGradient(x - R, y + R, x + R, y - R);
    g.addColorStop(0, rgba(P.col.C, 1)); g.addColorStop(.5, rgba(P.col.A, 1)); g.addColorStop(1, rgba(P.col.B, 1));
    ctx.strokeStyle = g; ctx.lineWidth = lw * .92;
    glow(ctx, P, P.col.A, R * .22);
    ctx.beginPath(); ctx.arc(x, y, R * .52 * beat, G.spinB + gap * 1.12, G.spinB + TAU - gap * 1.12); ctx.stroke();
    ctx.shadowBlur = 0;
    // while she talks, small waves leave the opening
    if (S.talking > .03 && s >= 60) {
      ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1, lw * .16);
      for (let j = 0; j < 3; j++) {
        const p = (t * .9 + j / 3) % 1, rr = R * (1.28 + p * .5);
        ctx.strokeStyle = rgba(P.col.B, (1 - p) * .7 * S.talking * (.4 + .6 * P.env));
        ctx.beginPath(); ctx.arc(x, y, rr, G.spinA - .34, G.spinA + .34); ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R * 1.05, t, P.col.B, Math.max(1, s / 300));
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Iris: an eye without a face ----
  function iris(ctx, s, t, P) {
    const x = s / 2, y = s / 2, R = s * .3, lw = Math.max(1, s / 300);
    const lx = P.look[0] * R * .11 + S.thinking * R * .1, ly = P.look[1] * R * .11 - S.thinking * R * .12;
    const rp = R * (.3 + S.listening * .14 + S.talking * (P.env * .1 - .03) + S.ringing * .05 * Math.sin(t * 9));
    const px = x + lx, py = y + ly;
    const N = s < 70 ? 22 : 84;
    ctx.lineCap = 'round';
    for (let i = 0; i < N; i++) {
      const a = i / N * TAU + G.ph * .22, h = hash(i);
      const r1 = rp * 1.14, r2 = R * (.8 + .12 * h);
      ctx.strokeStyle = rgba(i % 3 ? P.col.A : P.col.B, .35 + .55 * h);
      ctx.lineWidth = lw * (s < 70 ? 1.2 : .9 + h);
      ctx.beginPath(); ctx.moveTo(px + Math.cos(a) * r1, py + Math.sin(a) * r1); ctx.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2); ctx.stroke();
    }
    glow(ctx, P, P.col.B, R * .12);
    ctx.strokeStyle = rgba(P.col.B, .95); ctx.lineWidth = lw * 1.6;
    ctx.beginPath(); ctx.arc(px, py, rp, 0, TAU); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(px, py, rp - lw, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.beginPath(); ctx.arc(px - rp * .36, py - rp * .36, rp * .15, 0, TAU); ctx.fill();
    rim(ctx, x, y, R, lw * 1.5);
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R, t, P.col.B, lw);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Voiceprint: a ring of level bars ----
  function voiceprint(ctx, s, t, P) {
    const x = s / 2, y = s / 2, R = s * .33, r0 = R * .6;
    const N = s < 70 ? 16 : 60;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.2, TAU * r0 / N * .42);
    const act = 1 - S.idle * .7;
    for (let i = 0; i < N; i++) {
      const a = i / N * TAU - Math.PI / 2, h = hash(i);
      const idle = .05 + .02 * Math.sin(t * 1.2 + i * .4);
      const listen = .07 + .22 * Math.abs(Math.sin(t * 5.1 + h * 9) * Math.sin(t * 2.3 + i * .7));
      const think = .05 + .3 * Math.pow(Math.max(0, Math.cos(a - t * 3.6)), 8);
      const talk = .07 + .45 * P.env * (.35 + .65 * Math.abs(Math.sin(i * .9 + t * 6.3)));
      const ring = .08 + .22 * Math.abs(Math.sin(t * 6.2));
      const len = R * (S.idle * idle + S.listening * listen + S.thinking * think + S.talking * talk + S.ringing * ring);
      const c = blend(WHITE, blend(P.col.A, P.col.B, (Math.sin(a) + 1) / 2), act);
      ctx.strokeStyle = rgba(c, .95);
      ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); ctx.lineTo(x + Math.cos(a) * (r0 + len), y + Math.sin(a) * (r0 + len)); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R * .95, t, P.col.B, Math.max(1, s / 300));
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Pearl: the orb the app draws today, refined ----
  function pearl(ctx, s, t, P) {
    const x = s / 2, y = s / 2, k = s / 250;
    const amp = S.idle * .04 + S.listening * (.42 + .14 * Math.sin(t * 4.2)) + S.thinking * .16 + S.talking * (.12 + .8 * P.env) + S.ringing * (.34 + .22 * Math.abs(Math.sin(t * 3.1)));
    const breath = Math.sin(t * 1.15) * 4 * k;
    const haloR = (92 + amp * 26) * k + breath;
    let g = ctx.createRadialGradient(x, y, 24 * k, x, y, haloR);
    g.addColorStop(0, rgba(P.col.B, .2 + amp * .16)); g.addColorStop(.55, rgba(P.col.A, .14 + amp * .1)); g.addColorStop(1, rgba(P.col.A, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, haloR, 0, TAU); ctx.fill();
    const layers = [
      { r: 62, ph: 0, sp: 1.5, fill: true },
      { r: 67, ph: 1.9, sp: -1.1, c: P.col.B, a: .55 },
      { r: 72, ph: 3.4, sp: .85, c: P.col.A, a: .3 },
    ];
    for (const L of layers) {
      if (!L.fill && s < 70) continue;
      ctx.beginPath();
      for (let i = 0; i <= 96; i++) {
        const th = i / 96 * TAU;
        const d = (Math.sin(th * 3 + t * L.sp * 1.4 + L.ph) * .55 + Math.cos(th * 5 - t * L.sp * 2.1 + L.ph) * .3 + Math.sin(th * 2 + t * .9) * .15) * (2.2 + amp * 13.5) * k;
        const r = L.r * k + breath * .45 + amp * 6 * k + d;
        i ? ctx.lineTo(x + r * Math.cos(th), y + r * Math.sin(th)) : ctx.moveTo(x + r * Math.cos(th), y + r * Math.sin(th));
      }
      ctx.closePath();
      if (L.fill) {
        g = ctx.createRadialGradient(x - 18 * k, y - 20 * k, 8 * k, x, y, 80 * k);
        g.addColorStop(0, rgba(blend(P.col.B, WHITE, .35), 1)); g.addColorStop(.5, rgba(P.col.A, 1)); g.addColorStop(1, rgba(P.col.C, 1));
        ctx.fillStyle = g; ctx.fill();
      } else {
        ctx.strokeStyle = rgba(L.c, L.a); ctx.lineWidth = Math.max(1, 1.6 * k); ctx.stroke();
      }
    }
    ctx.strokeStyle = `rgba(255,255,255,${.16 + amp * .22})`; ctx.lineWidth = Math.max(1, k);
    ctx.beginPath(); ctx.arc(x, y, (42 + amp * 5) * k, 0, TAU); ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, 70 * k, t, P.col.B, Math.max(1, k));
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Face: two eyes, nothing else ----
  function capsule(ctx, x, y, w, h) {
    const r = Math.min(w, h) / 2;
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function face(ctx, s, t, P) {
    const x = s / 2, y = s / 2, R = s * .3, lw = Math.max(1, s / 300);
    glass(ctx, x, y, R, lw, .55);

    const X = P.expr;
    const ex = R * .3, ew = R * .17;
    const open = (1 + S.listening * .32 - S.talking * .12 - S.thinking * .22) * (1 - G.blink * (1 - S.ringing) * .92);
    const ox = P.look[0] * R * .08 + S.thinking * R * .11 + X.unsure * Math.sin(t * 2.4) * R * .09 + X.alert * Math.sin(t * 40) * R * .015;
    const oy = P.look[1] * R * .07 - S.thinking * R * .14 - R * .06 - S.talking * R * .05 + X.sleepy * R * .06 - X.alert * R * .04 + X.hello * Math.sin(t * 9) * R * .03;
    const smile = Math.max(S.ringing, X.happy, X.hello, X.done);   // how far her eyes have lifted into arcs
    ctx.save();
    ctx.translate(x, y); ctx.rotate(X.unsure * .08 - X.curious * .14); ctx.translate(-x, -y);   // a tilt of the head
    glow(ctx, P, P.col.A, R * .2);
    ctx.fillStyle = ctx.strokeStyle = rgba(blend(WHITE, P.col.B, .25), 1);
    ctx.lineWidth = ew * .72; ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      const arc = side === 1 ? Math.max(smile, X.wink) : smile;                               // a wink lifts only her right eye
      const size = side === 1 ? 1 + X.curious * .3 : 1 - X.curious * .12 - X.unsure * .35;   // one eye wider when curious, one narrowed when unsure
      const eh = Math.max(ew * .28, R * .38 * open * size * (1 + X.surprised * .45 + X.alert * .35) * (1 - X.sleepy * .78));
      const ey = y + oy - (side === 1 ? X.curious * R * .07 : 0);
      ctx.globalAlpha = (1 - arc) * (1 - X.sleepy * .35);
      capsule(ctx, x + side * ex - ew / 2 + ox, ey - eh / 2, ew, eh); ctx.fill();
      ctx.globalAlpha = arc;
      ctx.beginPath(); ctx.arc(x + side * ex, y + R * .04, ew * 1.15, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
    }
    ctx.restore();
    if (s >= 50) {
      ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1.2, R * .05);
      if (X.surprised > .03) { ctx.strokeStyle = rgba(P.col.B, X.surprised); ctx.beginPath(); ctx.arc(x, y + R * .42, R * .07, 0, TAU); ctx.stroke(); }
      if (X.done > .03) {
        ctx.strokeStyle = rgba(P.col.B, X.done);
        ctx.beginPath(); ctx.moveTo(x - R * .14, y + R * .42); ctx.lineTo(x - R * .03, y + R * .52); ctx.lineTo(x + R * .16, y + R * .32); ctx.stroke();
      }
      // a small mark beside her for the moods a pair of eyes cannot say alone
      const strength = Math.max(X.unsure, X.alert, X.sleepy);
      if (strength > .03) {
        const mark = strength === X.unsure ? '?' : strength === X.alert ? '!' : 'z';
        ctx.fillStyle = rgba(P.col.B, strength);
        ctx.font = `600 ${R * .3}px Urbanist, system-ui, sans-serif`; ctx.textAlign = 'center';
        ctx.fillText(mark, x + R * .52, y - R * .38 - (mark === 'z' ? Math.sin(t * 2) * R * .04 : 0));
      }
    }
    // talking: a small level line under the eyes
    if (S.talking > .03 && s >= 50) {
      ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.2, R * .05); ctx.strokeStyle = rgba(P.col.B, S.talking);
      for (let i = -2; i <= 2; i++) {
        const h = R * (.03 + .16 * P.env * (1 - Math.abs(i) * .28) * (.6 + .4 * Math.abs(Math.sin(t * 7 + i))));
        ctx.beginPath(); ctx.moveTo(x + i * R * .1, y + R * .4 - h); ctx.lineTo(x + i * R * .1, y + R * .4 + h); ctx.stroke();
      }
    }
    // thinking: three dots tick over
    if (S.thinking > .03 && s >= 50) {
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = rgba(P.col.B, S.thinking * (.35 + .65 * Math.max(0, Math.sin(t * 5 - i * .9))));
        ctx.beginPath(); ctx.arc(x + (i - 1) * R * .13, y + R * .42, R * .035, 0, TAU); ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R, t, P.col.B, lw);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Visor: one band of light that behaves like a face without being one ----
  function visor(ctx, s, t, P) {
    const x = s / 2, R = s * .3, lw = Math.max(1, s / 300);
    const y = s / 2 - S.ringing * Math.abs(Math.sin(t * 6)) * R * .07;
    glass(ctx, x, y, R, lw, .5);
    const N = s < 70 ? 7 : 17, W = R * 1.15;
    const X = P.expr;
    const smile = (S.idle * .22 + S.listening * .1 + S.talking * .3 + S.ringing + X.happy + X.hello * .6 - X.sleepy * .5) * (1 - X.done);
    const scan = Math.sin(t * 2.6) * .85, shut = 1 - G.blink * S.idle * .85;
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, R * .96, 0, TAU); ctx.clip();
    ctx.translate(x + P.look[0] * R * .13, y - R * .03 + P.look[1] * R * .11 + X.sleepy * R * .09);
    ctx.rotate(S.thinking * .16 + P.look[0] * .05 + X.curious * .22 + X.unsure * Math.sin(t * 2.4) * .1);
    ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.4, W / N * .5);
    glow(ctx, P, P.col.A, R * .16);
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1) * 2 - 1;
      const mic = Math.abs(Math.sin(t * 5.1 + hash(i) * 9) * Math.sin(t * 2.3 + i * .7));
      const voice = P.env * (1 - u * u * .7) * Math.abs(Math.sin(i * 1.3 + t * 7));
      const round = Math.sqrt(Math.max(0, 1 - Math.pow(u / .55, 2)));   // surprise gathers the band into an "o"
      const h = R * (.02 + S.listening * (.09 + .12 * mic) + S.talking * (.03 + .36 * voice) + S.ringing * (.04 + .05 * Math.abs(Math.sin(t * 6)))
        + X.alert * .2 * (.6 + .4 * Math.abs(Math.sin(t * 14))) + X.surprised * .24 * round) * (1 + P.kick * .8);
      // while she thinks the band dims and one bright point sweeps along it; a wink dims its right half
      const lit = (1 - S.thinking * (.78 - .78 * Math.exp(-Math.pow((u - scan) / .28, 2)))) * (1 - X.sleepy * .55)
        * (u > .15 ? 1 - X.wink * .8 : 1) * (Math.abs(u) > .55 ? 1 - X.surprised * .7 : 1);
      // done draws a tick: down to a low point left of centre, then up to the right
      const tick = u < -.35 ? (u + 1) / .65 : 1 - (u + .35) / 1.35 * 2.2;
      const bx = u * W / 2 * shut;
      const by = smile * R * .11 * (1 - 2 * u * u) + X.hello * Math.sin(u * 4 - t * 9) * R * .06 + X.unsure * (i % 2 ? 1 : -1) * R * .045 + X.done * tick * R * .13;
      ctx.strokeStyle = rgba(blend(WHITE, P.col.B, .35), lit);
      ctx.beginPath(); ctx.moveTo(bx, by - h); ctx.lineTo(bx, by + h); ctx.stroke();
    }
    ctx.restore();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R, t, P.col.B, lw);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Bracket: the Halo sphere held between two arcs that gesture ----
  function bracket(ctx, s, t, P) {
    const R = s * .2, lw = Math.max(1, s / 300);
    const x = s / 2 + P.look[0] * R * .12, y = s / 2 + P.look[1] * R * .1;
    chrome(ctx, x, y, R, t, P, lw);
    // Her arcs are her gestures: they spread in surprise, droop when sleepy, shrug when unsure, close in when a job is done.
    const X = P.expr;
    const out = R * (1.42 + S.listening * .2 + S.talking * P.env * .14 + P.kick * .14 + X.surprised * .3 + X.alert * .2 + X.unsure * .08 - X.done * .2 - X.sleepy * .06);
    const span = .62 + S.listening * .2 - S.thinking * .14 + X.surprised * .1 + X.done * .55;
    const lift = S.idle * Math.sin(t * .7) * .05 + S.listening * .16 - S.talking * .05 + P.look[1] * -.12     // both arcs rise or drop together
      + X.happy * (.2 + .08 * Math.sin(t * 10)) + X.unsure * (.3 + .05 * Math.sin(t * 3)) + X.hello * .1 - X.sleepy * .32;
    const shake = S.ringing * Math.sin(t * 24) * .2 + X.alert * Math.sin(t * 30) * .12;                        // the ringing-phone wiggle
    const tilt = X.curious * .28;                                                                              // the pair leans to one side
    ctx.lineCap = 'round'; ctx.lineWidth = R * .2;
    let g = ctx.createLinearGradient(x - out, y - out, x, y + out);
    g.addColorStop(0, '#fff'); g.addColorStop(1, '#7a7a7a');
    ctx.strokeStyle = g;
    let mid = Math.PI + lift + tilt + G.spinA + shake;
    ctx.beginPath(); ctx.arc(x, y, out, mid - span, mid + span); ctx.stroke();
    g = ctx.createLinearGradient(x, y + out, x + out, y - out);
    g.addColorStop(0, rgba(P.col.C, 1)); g.addColorStop(.5, rgba(P.col.A, 1)); g.addColorStop(1, rgba(P.col.B, 1));
    ctx.strokeStyle = g;
    glow(ctx, P, P.col.A, R * .3);
    // her right arc waves hello, and pulls in for a wink
    mid = -lift + tilt + X.hello * Math.sin(t * 9) * .32 + G.spinA + shake;
    ctx.beginPath(); ctx.arc(x, y, out - X.wink * R * .3, mid - span * (1 - X.wink * .3), mid + span * (1 - X.wink * .3)); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, out, t, P.col.B, lw);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Gaze: the C stays her mark, and a single point inside it looks where the opening points ----
  function gaze(ctx, s, t, P) {
    const x = s / 2, y = s / 2, R = s * .27;
    const lookMag = Math.min(1, Math.hypot(P.look[0], P.look[1]) * 1.3);
    // with nothing to look at the opening faces right, like the letter
    const ang = Math.atan2(P.look[1] * 2.2, P.look[0] * 2.2 + .35) + G.spinA;
    const gap = clamp(.7 + S.listening * .3 - S.ringing * .64 + S.talking * P.env * .12, .04, 1.2);
    const beat = 1 + S.talking * P.env * .05 + P.kick * .06;
    ctx.lineCap = 'round'; ctx.lineWidth = R * .2;
    let g = ctx.createLinearGradient(x - R, y - R, x + R, y + R);
    g.addColorStop(0, '#fff'); g.addColorStop(.55, '#bdbdbd'); g.addColorStop(1, '#6f6f6f');
    ctx.strokeStyle = g;
    ctx.beginPath(); ctx.arc(x, y, R * beat, ang + gap, ang + TAU - gap); ctx.stroke();
    const d = R * .3 * lookMag;
    const px = x + Math.cos(ang) * d + S.thinking * Math.cos(t * 3) * R * .14;
    const py = y + Math.sin(ang) * d + S.thinking * Math.sin(t * 3) * R * .14;
    const rp = R * (.2 + S.listening * .08 + S.talking * P.env * .07 + P.kick * .05);
    const lid = 1 - G.blink * (1 - S.ringing) * .9;
    g = ctx.createRadialGradient(px - rp * .3, py - rp * .3, 0, px, py, rp);
    g.addColorStop(0, rgba(blend(P.col.B, WHITE, .5), 1)); g.addColorStop(.6, rgba(P.col.A, 1)); g.addColorStop(1, rgba(P.col.C, 1));
    glow(ctx, P, P.col.A, R * .3);
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(px, py, rp, Math.max(rp * .08, rp * lid), 0, 0, TAU); ctx.fill();
    ctx.shadowBlur = 0;
    if (S.talking > .03 && s >= 60) {
      ctx.lineWidth = Math.max(1, R * .035);
      for (let j = 0; j < 3; j++) {
        const p = (t * .9 + j / 3) % 1;
        ctx.strokeStyle = rgba(P.col.B, (1 - p) * .7 * S.talking * (.4 + .6 * P.env));
        ctx.beginPath(); ctx.arc(x, y, R * (1.28 + p * .5), ang - .34, ang + .34); ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R * 1.05, t, P.col.B, Math.max(1, s / 300));
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Wisp: no face, only body language and one bright point of attention ----
  function wisp(ctx, s, t, P) {
    const R = s * .22;
    const hop = S.ringing * Math.abs(Math.sin(t * 6));
    const x = s / 2 + P.look[0] * R * .14;
    const y = s / 2 + R * .1 + Math.sin(t * 1.6) * R * .05 * (1 - S.ringing) - hop * R * .24;
    // squash and stretch: taller when she perks up, flatter as she lands
    const sy = 1 + S.listening * .1 - S.thinking * .05 + S.talking * P.env * .07 + S.ringing * (hop - .5) * .16 + P.kick * .1, sx = 2 - sy;
    const lean = P.look[0] * .2;
    const tip = .2 + S.listening * .14 - S.thinking * .06, tipAt = -Math.PI / 2 + S.thinking * Math.sin(t * 2.2) * .5;
    const amp = S.idle * .02 + S.listening * .035 + S.thinking * .05 + S.talking * (.02 + .07 * P.env) + S.ringing * .03;
    let g = ctx.createRadialGradient(x, y, R * .3, x, y, R * 1.9);
    g.addColorStop(0, rgba(P.col.A, .22)); g.addColorStop(1, rgba(P.col.A, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R * 1.9, 0, TAU); ctx.fill();
    ctx.save();
    ctx.translate(x, y); ctx.transform(sx, 0, lean, sy, 0, 0);
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const th = i / 96 * TAU;
      const bump = tip * Math.exp(-Math.pow(arcd(th, tipAt) / .42, 2));
      const wob = amp * (Math.sin(th * 3 + G.ph * 1.3) * .55 + Math.cos(th * 5 - G.ph * .9) * .3 + Math.sin(th * 2 + t * .9) * .15);
      const r = R * (1 + bump + wob);
      i ? ctx.lineTo(r * Math.cos(th), r * Math.sin(th)) : ctx.moveTo(r * Math.cos(th), r * Math.sin(th));
    }
    ctx.closePath();
    g = ctx.createRadialGradient(-R * .3, -R * .35, R * .08, 0, 0, R * 1.3);
    g.addColorStop(0, rgba(blend(P.col.B, WHITE, .4), 1)); g.addColorStop(.5, rgba(P.col.A, 1)); g.addColorStop(1, rgba(P.col.C, 1));
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = Math.max(1, s / 300); ctx.stroke();
    const cx = P.look[0] * R * .32 + S.thinking * Math.cos(t * 3) * R * .2;
    const cy = P.look[1] * R * .26 - R * .05 + S.thinking * Math.sin(t * 3) * R * .2;
    const rc = R * (.12 + S.listening * .05 + S.talking * P.env * .06);
    glow(ctx, P, WHITE, R * .4);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.ellipse(cx, cy, rc, Math.max(rc * .1, rc * (1 - G.blink * (1 - S.ringing) * .9)), 0, 0, TAU); ctx.fill();
    ctx.restore();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R * 1.15, t, P.col.B, Math.max(1, s / 300));
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Glyph: a small dot display behind glass that draws what she is doing ----
  // Her expressions are 7 x 7 pictures: '#' is lit, '+' pulses, '.' is off.
  const FACES = {
    hello:     ['.......', '.#...+.', '.#.....', '.###.#.', '.#.#.#.', '.#.#.#.', '.......'],
    happy:     ['.......', '.......', '.#...#.', '#.#.#.#', '.......', '.#...#.', '..###..'],
    wink:      ['.......', '.......', '.......', '..#.##.', '.......', '..###..', '.......'],
    curious:   ['.......', '.......', '....#..', '..#.#..', '.......', '.......', '.......'],
    surprised: ['.......', '.......', '..#.#..', '..#.#..', '.......', '...#...', '.......'],
    sleepy:    ['....+..', '.....+.', '.......', '.##.##.', '.......', '.......', '.......'],
    unsure:    ['..###..', '.#...#.', '....#..', '...#...', '...#...', '.......', '...+...'],
    alert:     ['...#...', '...#...', '...#...', '...#...', '.......', '...+...', '.......'],
    done:      ['.......', '.......', '.....#.', '....#..', '.#.#...', '..#....', '.......'],
  };
  function glyph(ctx, s, t, P) {
    const x = s / 2, y = s / 2, R = s * .3, lw = Math.max(1, s / 300);
    glass(ctx, x, y, R, lw, .35);
    // Seven dots across when there is room, five when she is icon-sized (expressions need the seven).
    const n = s < 70 ? 5 : 7, mid = (n - 1) / 2, cell = 2 / (n - 1), ringR = n === 7 ? cell * 2 : cell;
    const sc = Math.round(P.look[0] * 1.2), sr = Math.round(P.look[1] * 1.2);   // her eyes step one dot toward you
    const on = blend(WHITE, P.col.B, .4), pulse = .35 + .65 * Math.abs(Math.sin(t * 3.2));
    const faces = n === 7 ? Object.keys(FACES).filter(k => P.expr[k] > .01) : [];
    const shown = Math.min(1, faces.reduce((sum, k) => sum + P.expr[k], 0));     // how much of the display an expression has taken over
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const u = -1 + c * cell, v = -1 + r * cell, rad = Math.hypot(u, v);
      if (rad > 1.12) continue;
      const dc = c - mid, dr = r - mid, side = Math.abs(dc);
      const mic = Math.abs(Math.sin(t * 5.1 + c * 2.1) * Math.sin(t * 2.3 + c * .7));
      const voice = P.env * Math.abs(Math.sin(c * 1.3 + t * 7));
      const idle = Math.abs(dc - sc) === 1 && dr === sr ? 1 - G.blink : 0;
      // listening: with room, her eyes open wide while sound arrives at both edges; icon-sized, a small meter
      const listen = n === 7
        ? ((side === 1 && (dr === 0 || dr === -1)) || (side === 3 && Math.abs(dr) <= Math.round(1.4 * mic)) ? 1 : 0)
        : (side <= 1 && Math.abs(dr) <= Math.round(2.2 * mic) ? 1 : 0);
      // talking: no face, the whole display becomes the level of her voice
      const talk = Math.abs(dr) <= Math.round(3 * voice * (1 - Math.abs(u) * .6)) ? 1 : 0;
      const turn = ((((Math.atan2(v, u) - t * 5) % TAU) + TAU) % TAU) / TAU;
      const think = Math.abs(rad - ringR) < cell * .45 ? Math.pow(1 - turn, 3) : 0;
      const ring = clamp(1 - Math.abs(rad - ((t * 1.5) % 1) * 1.3) / (cell * .7), 0, 1);
      const state = S.idle * idle + S.listening * listen + S.thinking * think + S.talking * talk + S.ringing * ring;
      let face = 0;
      for (const k of faces) {
        const mark = FACES[k][r][c];
        if (mark !== '.') face += P.expr[k] * (mark === '#' ? 1 : pulse);
      }
      const b = clamp(state * (1 - shown) + face + P.kick * .25, 0, 1);
      if (b > .5) glow(ctx, P, P.col.A, R * .1); else ctx.shadowBlur = 0;
      ctx.fillStyle = rgba(blend([64, 64, 64], on, b), .4 + .6 * b);
      ctx.beginPath(); ctx.arc(x + u * R * .62, y + v * R * .62, R * .62 * cell * .3 * (.45 + .55 * b), 0, TAU); ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R, t, P.col.B, lw);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Echo: the two Cs again, drawn as level bars ----
  function echo(ctx, s, t, P) {
    const x = s / 2, y = s / 2, R = s * .3;
    const gap = clamp(.62 + S.listening * .3 - S.ringing * .6, .03, 1.2);
    const rings = [
      { r0: R * .7, n: s < 70 ? 18 : 52, rot: G.spinA, reach: 1, gap },
      { r0: R * .32, n: s < 70 ? 10 : 28, rot: G.spinB, reach: .8, gap: gap * 1.12 },
    ];
    ctx.lineCap = 'round';
    rings.forEach((ring, k) => {
      ctx.lineWidth = Math.max(1.2, TAU * ring.r0 / ring.n * .44);
      for (let i = 0; i < ring.n; i++) {
        const a = i / ring.n * TAU;
        if (arcd(a, ring.rot) < ring.gap) continue;
        const level = S.idle * (.12 + .02 * Math.sin(t * 1.2 + i * .4))
          + S.listening * (.1 + .18 * Math.abs(Math.sin(t * 5.1 + hash(i + k * 50) * 9) * Math.sin(t * 2.3 + i * .7)))
          + S.thinking * (.09 + .2 * Math.pow(Math.max(0, Math.cos(a - t * 3.6 * (k ? -1 : 1))), 8))
          + S.talking * (.1 + .3 * P.env * (.35 + .65 * Math.abs(Math.sin(i * .9 + t * 6.3))))
          + S.ringing * (.12 + .14 * Math.abs(Math.sin(t * 6.2)));
        const len = R * ring.reach * level * (1 + P.kick * .5);
        ctx.strokeStyle = k ? rgba(blend(P.col.A, P.col.B, (Math.sin(a) + 1) / 2), 1) : rgba(blend([255, 255, 255], [130, 130, 130], (Math.sin(a + 1) + 1) / 2), 1);
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * ring.r0, y + Math.sin(a) * ring.r0); ctx.lineTo(x + Math.cos(a) * (ring.r0 + len), y + Math.sin(a) * (ring.r0 + len)); ctx.stroke();
      }
    });
    ctx.globalCompositeOperation = 'lighter';
    pulses(ctx, x, y, R, t, P.col.B, Math.max(1, s / 300));
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- every direction explored so far; OPTIONS below says which ones people can choose ----
  const LOOKS = [
    { id: 'visor', name: 'Visor', from: 'Face × Voiceprint', draw: visor, moods: true,
      one: 'One band of light on glass.',
      why: 'Instead of eyes, a single line that behaves like a face without being one. It curves a little when she is ready, tilts when she thinks, and turns into her voice when she talks.',
      does: ['A short line with a slight upward curve. It blinks and follows you.', 'The line thickens into bars that react like a microphone.', 'It tilts and dims, and a bright point sweeps along it.', 'It becomes the waveform of her voice.', 'It curves into a full smile and bounces.'],
      good: 'Reads as a machine with a mood. Expressive, but nobody will mistake it for a cartoon.',
      bad: 'A glowing line on a dark ball is a familiar robot image, so the details have to carry it.' },
    { id: 'bracket', name: 'Bracket', from: 'Halo × Twin C', draw: bracket, moods: true,
      one: 'The glass sphere, held between two arcs.',
      why: 'The two Cs move out to either side of the Halo sphere and act like hands. Most of her character comes from how they move.',
      does: ['The arcs rest beside the sphere and it leans toward you.', 'They lift and spread, like hands cupped to hear.', 'They circle the sphere.', 'They beat outward with each word, like quotation marks.', 'They shake fast, the way a ringing phone does.'],
      good: 'Keeps the premium sphere and adds gesture. The ringing shake is understood at once.',
      bad: 'Three moving parts is busy at small sizes. Under 40 px the arcs need to be thicker or dropped.' },
    { id: 'gaze', name: 'Gaze', from: 'Twin C × Iris', draw: gaze,
      one: 'A C that turns to face you.',
      why: 'The outer C stays as her mark, and the inner one becomes a single point that looks where the opening points. She follows you, blinks, and looks away to think.',
      does: ['Faces right like the letter, glances around and blinks.', 'Opens wider and the point grows.', 'Turns slowly while the point circles inside.', 'Beats with her voice and sends small waves from the opening.', 'Closes into a ring and spins.'],
      good: 'A logo with eye contact. It works at 24 px and still has behavior.',
      bad: 'Still an eye of sorts, though far less literal than Iris.' },
    { id: 'wisp', name: 'Wisp', from: 'Pearl × Iris', draw: wisp,
      one: 'A soft body with one bright point of attention.',
      why: 'No face. Her character is body language: she floats, leans toward you, stretches up when she hears her name and hops when she calls.',
      does: ['Floats and leans toward your pointer while the bright point drifts.', 'Stretches up, tip raised.', 'Settles lower. The point circles and the tip sways.', 'Swells and ripples with her voice.', 'Hops, with rings travelling outward.'],
      good: 'The most alive of the set, and it takes a brokerage color strongly.',
      bad: 'Closest to a creature. It may feel too playful for a brokerage.' },
    { id: 'glyph', name: 'Glyph', from: 'Face × Voiceprint × Halo', draw: glyph, moods: true,
      one: 'A small dot display behind glass.',
      why: 'A grid of lights that draws what she is doing: two dots for eyes, a level meter when she talks, a spinner, a ripple, and a handful of small faces for her moods. Unmistakably a machine, with a sense of humor.',
      does: ['Two dots that blink and step toward you. Now and then she winks or smiles.', 'Her eyes open wide while sound arrives at both edges.', 'A dot chases its tail around a ring.', 'The whole display becomes a meter that follows her speech.', 'An exclamation mark, then a ripple from the center.'],
      good: 'Clearly an AI and never a person. Each state and mood is a different picture, so it is easy to read.',
      bad: 'Retro. It could feel like a gadget more than a premium assistant.' },
    { id: 'echo', name: 'Echo', from: 'Twin C × Voiceprint', draw: echo,
      one: 'Her initials, built from sound.',
      why: 'The two Cs again, drawn as level bars, so the mark itself is the meter.',
      does: ['Two rings of short bars with the openings facing right.', 'The openings widen and the bars jump.', 'A wave runs around each ring in opposite directions.', 'The bars follow her speech.', 'The rings close, spin and beat together.'],
      good: 'A mark and a meter in one, and it holds up at icon size.',
      bad: 'The least characterful of the new six. It shows her state more than her mood.' },
    { id: 'halo', name: 'Halo', from: 'Original', draw: halo,
      one: 'A glass sphere with living threads.',
      why: 'The orb from the Halo landing page. Cece is a presence, not a character: a polished sphere that catches light, with fine threads of sound around it.',
      does: ['Threads sit close to the glass, white and calm.', 'Threads loosen and take the workspace color.', 'They speed up and tighten.', 'They move with her voice.', 'Rings travel outward from the glass.'],
      good: 'Looks expensive at large sizes and matches the landing page already built.',
      bad: 'The detail disappears under about 40 px, so it needs a simpler partner for icons.' },
    { id: 'twin', name: 'Twin C', from: 'Original', draw: twin,
      one: 'Her initials, nested, as a sound wave.',
      why: 'Two Cs, one inside the other, taken from the C in the CeCortex mark. It reads three ways at once: a logo, “Ce-ce”, and sound leaving a mouth.',
      does: ['Both Cs face right and hold still.', 'They open wider, like a hand cupped to an ear.', 'They turn in opposite directions.', 'They beat with her voice and small waves leave the opening.', 'They close into a full ring and spin.'],
      good: 'Still clear at 24 px, so one shape covers the app icon, favicon and call screen. Easy to tint.',
      bad: 'More graphic than alive. Next to an orb it can feel like a logo that animates.' },
    { id: 'iris', name: 'Iris', from: 'Original', draw: iris,
      one: 'An eye without a face.',
      why: 'The pupil gives her attention a direction. It widens when she listens, looks away when she thinks, and follows your pointer on this stage.',
      does: ['The pupil rests and follows you slightly.', 'The pupil widens.', 'It drifts up and away while the fibers turn.', 'It pulses with her voice.', 'It throbs and rings travel outward.'],
      good: 'The strongest sense that someone is paying attention to you.',
      bad: 'An eye that watches can read as surveillance, which is a risk for a product that reads customer messages.' },
    { id: 'voiceprint', name: 'Voiceprint', from: 'Original', draw: voiceprint,
      one: 'A ring of level bars. Pure voice.',
      why: 'Closest to the “acoustic orb” in the design system notes and to the live waveform the app already shows during a conversation.',
      does: ['Short, even ticks that breathe slowly.', 'Bars jump the way a microphone level does.', 'A single wave runs around the ring.', 'Bars follow her speech.', 'Every bar beats together.'],
      good: 'Each state is readable at a glance, and it is cheap to draw on any device.',
      bad: 'Familiar. Many voice products use a circular meter, so it says “audio” more than it says “Cece”.' },
    { id: 'pearl', name: 'Pearl', from: 'Original', draw: pearl,
      one: 'The orb the app draws today, refined.',
      why: 'The soft, shifting shape from the current voice orb component, with the same motion rules, carried onto black in workspace colors.',
      does: ['Barely moves. A slow breath.', 'Swells and ripples, with soft rings.', 'Ripples steadily while she works.', 'Deforms with the energy of her voice.', 'Throbs, with rings travelling outward.'],
      good: 'No rework for the existing components, friendly, and it takes a brokerage color strongly.',
      bad: 'The least distinctive of the six. Soft colored blobs are a common look for assistants.' },
    { id: 'face', name: 'Face', from: 'Original', draw: face, moods: true,
      one: 'Two eyes, nothing else.',
      why: 'The most human option. Eyes that blink, widen when she listens, look away to think and lift when she is calling you.',
      does: ['Blinks now and then and follows your pointer.', 'Eyes widen.', 'Eyes narrow and look up while dots tick over.', 'Eyes relax and a small level line appears.', 'Eyes lift into two arcs.'],
      good: 'Warmest and easiest to remember. People will talk to it like a person.',
      bad: 'Cute can undercut a professional tool, and a brokerage running it under its own name may not want a character.' },
  ];

  // The expressions a look can show on top of her state, and when she uses each one.
  const MOODS = [
    { id: 'hello',     label: 'Hello',     when: 'When she first appears.' },
    { id: 'happy',     label: 'Happy',     when: 'Now and then while she waits, and when you tap her.' },
    { id: 'wink',      label: 'Wink',      when: 'Now and then while she waits.' },
    { id: 'curious',   label: 'Curious',   when: 'Now and then while she waits.' },
    { id: 'surprised', label: 'Surprised', when: 'The instant she hears you, before she settles into listening.' },
    { id: 'alert',     label: 'Alert',     when: 'The instant something urgent arrives, before she rings.' },
    { id: 'done',      label: 'Done',      when: 'When an action you approved has gone through.' },
    { id: 'unsure',    label: 'Unsure',    when: 'When she can\u2019t tell what a message means and has to ask.' },
    { id: 'sleepy',    label: 'Sleepy',    when: 'During your quiet hours.' },
  ];
  const IDLE_MOODS = ['wink', 'happy', 'curious'];

  const DEFAULT = 'glyph';
  const OPTIONS = ['glyph', 'halo', 'face', 'pearl', 'voiceprint', 'bracket', 'visor'];
  const byId = id => LOOKS.find(l => l.id === id);

  // Turns a workspace's accent and primary into the three tints a look draws with.
  // The stored primaries are near-black, so on a dark page the accent carries the colour.
  function tint(accent, primary) {
    const A = hex(accent);
    return { A, B: blend(A, WHITE, .55), C: blend(A, hex(primary), .45) };
  }

  // One Cece: a state, the eased weights and motion that follow it, and a glance of her own.
  function createEngine() {
    const e = {
      S: { idle: 1, listening: 0, thinking: 0, talking: 0, ringing: 0 },
      G: { ph: 0, spinA: 0, spinB: 0, env: 0, blink: 0, kick: 0 },   // kick = a short pop when the state changes
      X: Object.fromEntries(MOODS.map(m => [m.id, 0])),              // eased 0..1 weight of each expression
      state: 'idle',
      mood: null,
      glance: [0, 0],
    };
    let last = 0, glanceTo = [0, 0], glanceAt = 0, glanceN = 0, moodUntil = 0, idleAt = -1, idleN = 0;
    // Shows an expression over whatever state she is in, then lets it go.
    e.express = (id, ms = 1600) => { e.mood = id; moodUntil = performance.now() + ms; };
    e.set = name => {
      if (name === e.state) return;
      e.state = name;
      e.G.kick = 1;
      if (name === 'listening') e.express('surprised', 420);
      else if (name === 'ringing') e.express('alert', 650);
    };
    // For reduced motion: jump straight to the resting pose of the current state.
    e.settle = () => {
      for (const k of NAMES) e.S[k] = k === e.state ? 1 : 0;
      for (const k in e.X) e.X[k] = k === e.mood ? 1 : 0;
      e.G.kick = 0;
    };
    e.step = now => {
      const dt = Math.min(.05, (now - last) / 1000 || 0), t = now / 1000, s = e.S, g = e.G;
      last = now;
      for (const k of NAMES) s[k] += ((k === e.state ? 1 : 0) - s[k]) * .09;
      g.env = Math.abs(Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1)) * (.6 + .4 * Math.abs(Math.sin(t * .7)));
      g.ph += dt * (.5 + s.thinking * 1.9 + s.listening * .5 + s.ringing * .7 + s.talking * .4);
      const calm = 1 - Math.max(s.thinking, s.ringing);
      g.spinA += dt * (s.thinking * 1.7 + s.ringing * 3.4) + (Math.round(g.spinA / TAU) * TAU - g.spinA) * calm * .07;
      g.spinB += dt * (-s.thinking * 2.5 + s.ringing * 3.4) + (Math.round(g.spinB / TAU) * TAU - g.spinB) * calm * .07;
      g.blink += (((t % 3.9) < .13 ? 1 : 0) - g.blink) * .45;
      g.kick *= .9;
      if (e.mood && now > moodUntil) e.mood = null;
      // Waiting with nothing to do, she pulls a small face now and then.
      if (idleAt < 0 || e.state !== 'idle' || e.mood) idleAt = now + 4200 + hash(idleN + .3) * 4000;
      else if (now > idleAt) { idleN++; e.express(IDLE_MOODS[idleN % IDLE_MOODS.length], 1500); }
      for (const k in e.X) e.X[k] += ((k === e.mood ? 1 : 0) - e.X[k]) * .2;
      // Left alone, she glances somewhere new every few seconds, and back to centre about half the time.
      if (now > glanceAt) {
        glanceN++;
        glanceAt = now + 1400 + hash(glanceN) * 2400;
        const a = hash(glanceN + .5) * TAU, m = hash(glanceN + .25) < .45 ? 0 : .4 + hash(glanceN + .75) * .6;
        glanceTo = [Math.cos(a) * m, Math.sin(a) * m];
      }
      e.glance = [e.glance[0] + (glanceTo[0] - e.glance[0]) * .06, e.glance[1] + (glanceTo[1] - e.glance[1]) * .06];
    };
    // Draws `look` into the square [0, size] of ctx. opts: col (tints), q (soft glows on), look (where she is looking).
    e.draw = (look, ctx, size, now, opts) => {
      S = e.S; G = e.G;
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.shadowBlur = 0;
      look.draw(ctx, size, now / 1000, { col: opts.col, q: Boolean(opts.q), look: opts.look || e.glance, env: e.G.env, kick: e.G.kick, expr: e.X });
    };
    return e;
  }

  return { NAMES, LOOKS, OPTIONS, DEFAULT, MOODS, byId, tint, createEngine, hex, clamp };
})();
