/* ======================================================================
   divergence.js  -  NIFTY Option Chain Dashboard add-on
   1) CE vs PE total OI trend divergence (dual line + peak times + signal)
   2) ATM volume pinning detector (badge + ATM CE/PE volume chart)
   3) "Dono ghate" streak = square-off warning (greys Bullish/Bearish signals)

   Sab kuch pehle se aa rahi history (getH()) se nikalta hai -> Apps Script
   mein koi change nahi, koi naya API/service nahi.
   "Bar" = history ka ek row (naya data aane pe hi save hota hai, ~5 min).
   ====================================================================== */

// ----------------- YAHAN SE THRESHOLDS BADLO -----------------
const DV = {
  // 2) Pinning
  PIN_RANGE_PTS: 10,     // spot kisi ek strike ke +-itne points mein
  PIN_MIN_BARS: 6,       // lagaatar itne bars (6 bars = ~30 min)
  PIN_VOL_ACCEL: 1.25,   // volume "tezi se badha" = recent bars ka avg add-on volume >= 1.25x pehle wale bars ka (CE aur PE dono)
  // 3) Square-off
  SQUAREOFF_BARS: 8,     // itne bars lagaatar CE OI aur PE OI dono ghate
  // 1) Divergence
  DIV_TREND_BARS: 6,     // itne bars pehle se compare (6 bars = ~30 min)
  DIV_FLAT_PCT: 0.1,     // isse kam % change = flat maano
  // Square-off ke dauran jin elements ko grey + "Unreliable" karna hai (selectors)
  // pcr-engine panel ka koi selector chahiye to yahan add kar do, jaise '#peBias'
  GREY_SELECTORS: ['#cBias', '#cSent', '#buBias', '#buBiasLog']
};
// --------------------------------------------------------------

(function () {
  const css = document.createElement("style");
  css.textContent = `
  .dv-unrel{opacity:.4;filter:grayscale(1)}
  .dv-unrel small::after{content:" \\00B7  UNRELIABLE";color:#ff9800;font-weight:700}
  .dv-txt.dv-unrel::after{content:"  \\00B7  UNRELIABLE";color:#ff9800;font-weight:700}
  #dvSq{display:none;margin:10px 14px 0;padding:8px 14px;border-radius:8px;background:rgba(255,152,0,.16);border:1px solid #ff9800;color:#fff;font-weight:600;text-align:center;line-height:1.5}
  .dvsig{font-size:12px;font-weight:700;padding:3px 12px;border-radius:14px;background:#1b2438;border:1px solid var(--b);color:#fff;white-space:nowrap}
  .dvsig.grey{opacity:.45;filter:grayscale(1)}
  .dvpk{margin:2px 0 6px;font-size:12.5px;line-height:1.6}
  .dvpin{background:rgba(255,213,79,.18);border:1px solid var(--y);color:var(--y);border-radius:10px;padding:6px 12px;margin:2px 0 6px;font-weight:700;font-size:12.5px}
  .dvpin.off{background:#1b2438;border-color:var(--line);color:var(--mut);font-weight:600}
  .dvpin.hide{display:none}
  `;
  document.head.appendChild(css);

  // ---------- DOM ----------
  const sq = document.createElement("div"); sq.id = "dvSq";
  const warn = $("warn"); warn.parentNode.insertBefore(sq, warn.nextSibling);

  const chip = document.createElement("div");
  chip.className = "chip exp"; chip.id = "dvPinChip"; chip.style.display = "none";
  document.querySelector(".chips").appendChild(chip);

  const box = document.createElement("div");
  box.id = "dvBox";
  box.innerHTML = `
  <div class="panel"><h2><span>CE vs PE Total OI &mdash; Day Trend (Divergence)</span><span class="dvsig" id="dvSig">--</span></h2>
    <div class="dvpk" id="dvPk"></div>
    <div class="scroll"><div id="dvDual"></div></div>
    <div class="legend"><i style="background:var(--g)"></i>CE Total OI<i style="background:var(--r)"></i>PE Total OI</div>
    <div class="note" id="dvDivNote"></div></div>
  <div class="panel"><h2><span>ATM Volume Pinning (ATM CE vs PE volume per bar)</span><span class="tools" id="dvPinInfo"></span></h2>
    <div class="dvpin hide" id="dvPinBadge"></div>
    <div class="scroll"><div id="dvVol"></div></div>
    <div class="legend"><i style="background:var(--g)"></i>ATM CE volume (naya add)<i style="background:var(--r)"></i>ATM PE volume (naya add)<i style="background:rgba(255,213,79,.5)"></i>Pinning zone</div>
    <div class="note" id="dvPinNote"></div></div>`;
  const anchor = $("line").closest(".panel");
  anchor.parentNode.insertBefore(box, anchor);

  // ---------- helpers ----------
  const hm = r => String(r.t).slice(0, 5);
  const avg = x => x.length ? x.reduce((u, v) => u + v, 0) / x.length : 0;
  const okv = r => ok(r.ceOI) && ok(r.peOI);

  // 3) Square-off streak: lagaatar bars jahan CE OI aur PE OI dono ghate (ya same, dono na badhe)
  function sqStreak(a) {
    let s = 0;
    for (let i = a.length - 1; i > 0; i--) {
      if (!okv(a[i]) || !okv(a[i - 1])) break;
      const dc = a[i].ceOI - a[i - 1].ceOI, dp = a[i].peOI - a[i - 1].peOI;
      if (dc <= 0 && dp <= 0 && (dc < 0 || dp < 0)) s++; else break;
    }
    return s;
  }

  // 1) Divergence signal
  function divSig(a) {
    const N = DV.DIV_TREND_BARS;
    if (a.length <= N) return null;
    const l = a[a.length - 1], p = a[a.length - 1 - N];
    const pct = (c, q) => q ? (c - q) / q * 100 : 0;
    const ce = pct(l.ceOI, p.ceOI), pe = pct(l.peOI, p.peOI);
    const dir = v => Math.abs(v) < DV.DIV_FLAT_PCT ? 0 : v > 0 ? 1 : -1;
    const dc = dir(ce), dp = dir(pe);
    let label = "No clear divergence", cls = "y";
    if (dc > 0 && dp < 0) { label = "Bearish bias"; cls = "r"; }
    else if (dp > 0 && dc < 0) { label = "Bullish bias"; cls = "g"; }
    return { label, cls, ce, pe };
  }

  // 2) Pinning: bar e par condition check
  function pinEval(a, e) {
    const r = a[e];
    if (!r || !(r.spot > 0) || !r.atm) return { on: false, s: 0 };
    const K = r.atm; let s = 0;
    for (let j = e; j >= 0; j--) {
      const q = a[j];
      if (q.spot > 0 && q.atm === K && Math.abs(q.spot - K) <= DV.PIN_RANGE_PTS) s++; else break;
    }
    if (s < DV.PIN_MIN_BARS) return { on: false, s, K };
    const st = e - s + 1, dc = [], dp = [];
    for (let j = st + 1; j <= e; j++) {
      dc.push(Math.max(0, (a[j].aCeV || 0) - (a[j - 1].aCeV || 0)));
      dp.push(Math.max(0, (a[j].aPeV || 0) - (a[j - 1].aPeV || 0)));
    }
    const m = dc.length, h = Math.ceil(m / 2);
    const rc = avg(dc.slice(m - h)), ec = avg(dc.slice(0, m - h));
    const rp = avg(dp.slice(m - h)), ep = avg(dp.slice(0, m - h));
    const up = (x, y) => y > 0 ? x / y >= DV.PIN_VOL_ACCEL : x > 0;
    const on = up(rc, ec) && up(rp, ep);
    return { on, s, K, kc: ec > 0 ? rc / ec : null, kp: ep > 0 ? rp / ep : null };
  }

  // ---------- charts ----------
  function dualChart(el, a) {
    const pts = a.filter(okv);
    if (pts.length < 2) { el.innerHTML = '<div class="note">Abhi kam data hai (kam se kam 2 bars chahiye).</div>'; return; }
    const W = 900, H = 260, L = 62, R = 22, T = 22, B = 30, n = pts.length;
    const vs = pts.flatMap(r => [r.ceOI, r.peOI]);
    let mn = Math.min(...vs), mx = Math.max(...vs); const pad = (mx - mn) * .12 || 1; mn -= pad; mx += pad;
    const x = i => L + i / (n - 1) * (W - L - R), y = v => T + (mx - v) / (mx - mn) * (H - T - B);
    let s = `<svg viewBox="0 0 ${W} ${H}" style="min-width:640px">`;
    for (let k = 0; k <= 4; k++) {
      const v = mn + (mx - mn) * k / 4;
      s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#1c2640"/><text x="${L - 5}" y="${y(v) + 3}" text-anchor="end" font-size="10" fill="#9fc4ff">${cmp(v)}</text>`;
    }
    [["ceOI", "#39ff14"], ["peOI", "#ff1744"]].forEach(([k, c]) => {
      s += `<polyline fill="none" stroke="${c}" stroke-width="2" points="${pts.map((r, i) => x(i) + "," + y(r[k])).join(" ")}"/>`;
      pts.forEach((r, i) => s += `<circle cx="${x(i)}" cy="${y(r[k])}" r="2.5" fill="${c}"><title>${hm(r)} | ${k === "ceOI" ? "CE" : "PE"} OI ${fmt(r[k])}</title></circle>`);
      let pi = 0; pts.forEach((r, i) => { if (r[k] > pts[pi][k]) pi = i; });
      s += `<circle cx="${x(pi)}" cy="${y(pts[pi][k])}" r="6" fill="none" stroke="#fff" stroke-width="1.5"/>`;
      s += `<text x="${Math.min(Math.max(x(pi), 40), W - 40)}" y="${y(pts[pi][k]) - 10}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${k === "ceOI" ? "CE" : "PE"} peak ${hm(pts[pi])}</text>`;
    });
    const st = Math.ceil(n / 9);
    pts.forEach((r, i) => { if (i % st === 0 || i === n - 1) s += `<text x="${x(i)}" y="${H - B + 16}" text-anchor="middle" font-size="10" fill="#fff">${hm(r)}</text>`; });
    el.innerHTML = s + "</svg>";
  }

  function volChart(el, a, flags) {
    if (a.length < 2) { el.innerHTML = '<div class="note">Abhi kam data hai.</div>'; return; }
    const bars = [];
    for (let i = 1; i < a.length; i++) {
      const same = a[i].atm === a[i - 1].atm;
      bars.push({ i, t: hm(a[i]), pin: flags[i], c: same ? Math.max(0, (a[i].aCeV || 0) - (a[i - 1].aCeV || 0)) : null, p: same ? Math.max(0, (a[i].aPeV || 0) - (a[i - 1].aPeV || 0)) : null });
    }
    const W = 900, H = 230, L = 56, R = 16, T = 14, B = 30, n = bars.length;
    const mx = Math.max(1, ...bars.map(b => Math.max(b.c || 0, b.p || 0)));
    const slot = (W - L - R) / n, bw = Math.max(2, Math.min(14, slot * .38));
    const y = v => T + (mx - v) / mx * (H - T - B);
    let s = `<svg viewBox="0 0 ${W} ${H}" style="min-width:640px">`;
    for (let k = 0; k <= 3; k++) {
      const v = mx * k / 3;
      s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#1c2640"/><text x="${L - 5}" y="${y(v) + 3}" text-anchor="end" font-size="10" fill="#9fc4ff">${cmp(v)}</text>`;
    }
    const st = Math.ceil(n / 9);
    bars.forEach((b, k) => {
      const cx = L + slot * k + slot / 2;
      if (b.pin) s += `<rect x="${cx - slot / 2}" y="${T}" width="${slot}" height="${H - T - B}" fill="rgba(255,213,79,.18)"/>`;
      if (b.c != null) {
        s += `<rect x="${cx - bw - 1}" y="${y(b.c)}" width="${bw}" height="${Math.max(1, y(0) - y(b.c))}" fill="#39ff14"><title>${b.t} | ATM CE vol add ${fmt(b.c)}</title></rect>`;
        s += `<rect x="${cx + 1}" y="${y(b.p)}" width="${bw}" height="${Math.max(1, y(0) - y(b.p))}" fill="#ff1744"><title>${b.t} | ATM PE vol add ${fmt(b.p)}</title></rect>`;
      }
      if (k % st === 0 || k === n - 1) s += `<text x="${cx}" y="${H - B + 16}" text-anchor="middle" font-size="10" fill="#fff">${b.t}</text>`;
    });
    el.innerHTML = s + "</svg>";
  }

  // ---------- greying ----------
  function grey(on) {
    document.body.classList.toggle("dv-sq", on);
    DV.GREY_SELECTORS.forEach(sel => {
      document.querySelectorAll(sel).forEach(e => {
        const c = e.closest(".card");
        if (c) c.classList.toggle("dv-unrel", on);
        else { e.classList.toggle("dv-unrel", on); e.classList.add("dv-txt"); }
      });
    });
  }

  // ---------- main ----------
  function dvUpdate() {
    try {
      const all = getH();
      if (!all.length) { grey(false); sq.style.display = "none"; chip.style.display = "none"; return; }
      const latestDay = all[all.length - 1].d;
      const day = (histCur && histCur !== "ALL") ? histCur : latestDay;
      const live = day === latestDay;
      const a = all.filter(r => r.d === day);

      // 3) square-off
      const streak = sqStreak(a), sqOn = streak >= DV.SQUAREOFF_BARS;
      if (sqOn) {
        const last = a[a.length - 1];
        sq.innerHTML = `\u26A0\uFE0F Square-off, naya trend signal nahi &mdash; CE OI aur PE OI dono ghate: <b>${streak} bars</b> (${hm(a[a.length - 1 - streak])} &rarr; ${hm(last)})<br><span style="font-weight:400;font-size:12px">Bullish/Bearish signals abhi Unreliable hain.</span>`;
        sq.style.display = "block";
      } else sq.style.display = "none";
      grey(sqOn && live);

      // 1) divergence
      dualChart($("dvDual"), a);
      const pts = a.filter(okv);
      if (pts.length) {
        const pk = k => pts.reduce((b, r) => r[k] > b[k] ? r : b, pts[0]);
        const c = pk("ceOI"), p = pk("peOI");
        $("dvPk").innerHTML = `<b class="g">CE OI peak ${hm(c)}</b> (${fmt(c.ceOI)}) &nbsp;|&nbsp; <b class="r">PE OI peak ${hm(p)}</b> (${fmt(p.peOI)})`;
      } else $("dvPk").textContent = "";
      const sg = divSig(a), se = $("dvSig");
      if (!sg) { se.textContent = "Signal: data kam hai"; se.className = "dvsig"; $("dvDivNote").textContent = ""; }
      else {
        se.innerHTML = sqOn ? `Unreliable <span style="font-weight:400">(raw: ${sg.label})</span>` : `<span class="${sg.cls}">${sg.label}</span>`;
        se.className = "dvsig" + (sqOn ? " grey" : "");
        $("dvDivNote").innerHTML = `Pichhle ${DV.DIV_TREND_BARS} bars: CE OI <b class="${sg.ce >= 0 ? "g" : "r"}">${sg.ce >= 0 ? "+" : ""}${sg.ce.toFixed(2)}%</b>, PE OI <b class="${sg.pe >= 0 ? "g" : "r"}">${sg.pe >= 0 ? "+" : ""}${sg.pe.toFixed(2)}%</b>. CE badh + PE gir = Bearish | PE badh + CE gir = Bullish | baaki = No clear divergence.`;
      }

      // 2) pinning
      const flags = a.map((_, i) => pinEval(a, i).on);
      const e = a.length - 1, cur = pinEval(a, e), badge = $("dvPinBadge");
      if (cur.on) {
        let i0 = e; while (i0 > 0 && flags[i0 - 1]) i0--;
        const since = hm(a[i0]);
        const txt = `\uD83D\uDCCC Pinning / Expiry-style activity &mdash; active since <b>${since}</b> (strike ${cur.K}, ${cur.s} bars)`;
        badge.innerHTML = txt; badge.className = "dvpin";
        chip.innerHTML = `\uD83D\uDCCC Pinning since ${since}`; chip.style.display = live ? "" : "none";
      } else {
        badge.innerHTML = cur.K ? `Pinning nahi: spot ${cur.K} &plusmn;${DV.PIN_RANGE_PTS} mein ${cur.s} bar(s) (chahiye ${DV.PIN_MIN_BARS}+)${cur.s >= DV.PIN_MIN_BARS ? " &mdash; par ATM CE/PE volume tezi se nahi badh raha" : ""}` : "Pinning: spot/ATM data nahi";
        badge.className = "dvpin off"; chip.style.display = "none";
      }
      $("dvPinInfo").textContent = day;
      volChart($("dvVol"), a, flags);
      $("dvPinNote").textContent = `Bar = history ka ek row. Spot ek strike ke \u00B1${DV.PIN_RANGE_PTS} pts mein ${DV.PIN_MIN_BARS}+ bars + ATM CE aur PE dono ka naya volume ${DV.PIN_VOL_ACCEL}x se tezi se badhe = badge. Peele band = pinning zone.`;
    } catch (err) { console.warn("divergence.js:", err); }
  }

  // render / renderHist ko wrap karo (purana code jaisa tha waisa hi chalta hai)
  ["render", "renderHist"].forEach(name => {
    const o = window[name];
    if (typeof o !== "function") return;
    window[name] = function () { const r = o.apply(this, arguments); dvUpdate(); return r; };
  });
  dvUpdate();
})();
