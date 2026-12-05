/* Advanced PCR Engine - add-on for NIFTY Option Chain Dashboard
   Saare modules background mein calculate hote hain, page pe sirf panel dikhta hai. */
(function () {
  // ---------- CSS ----------
  const css = `
  #pcrEng{max-width:560px;margin-bottom:12px;background:#000;border:1px solid var(--line);border-radius:10px;padding:14px 16px}
  #pcrEng .eh{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}
  #pcrEng .et{font-size:15px;font-weight:700;color:#fff;letter-spacing:.3px}
  #pcrEng .pro{font-size:11px;font-weight:700;color:#00e676;background:rgba(0,230,118,.12);padding:3px 10px;border-radius:12px}
  #pcrEng .eg{display:grid;grid-template-columns:1fr 1fr;gap:12px 20px}
  #pcrEng .el{font-size:11.5px;color:#cfd8ea;text-transform:uppercase}
  #pcrEng .ev{font-size:26px;font-weight:700;color:#fff;margin:6px 0 4px}
  #pcrEng .ev.s{font-size:16px;margin-top:4px}
  #pcrEng .ed{font-size:12px}
  #pcrEng .oib{margin-top:12px;padding-top:10px;border-top:1px solid #1d2332}
  #pcrEng .oib .ov{font-size:14px;font-weight:700;margin-top:4px}
  #pcrEng .oib .od{font-size:11.5px;color:#9fc4ff;margin-top:2px}
  #pcrEng .ec{margin-top:14px;padding-top:12px;border-top:1px solid #1d2332}
  #pcrEng .ecr{display:flex;justify-content:space-between;align-items:center}
  #pcrEng .ecl{font-size:15px;font-weight:700;color:#fff}
  #pcrEng .esc{font-size:30px;font-weight:700;margin:8px 0}
  #pcrEng .bias{font-size:12px;font-weight:700;padding:3px 12px;border-radius:12px}
  #pcrEng .bar{height:9px;background:#222;border-radius:6px;overflow:hidden}
  #pcrEng .bar i{display:block;height:100%;width:0;border-radius:6px;transition:width .5s}
  #pcrEng .en{font-size:11px;color:#9fc4ff;margin-top:8px}
  .pe-g{color:#00e676}.pe-r{color:#ff1744}.pe-y{color:#ffd54f}
  `;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  // ---------- HTML ----------
  const box = document.createElement("div");
  box.id = "pcrEng"; box.className = "panel";
  box.innerHTML = `
    <div class="eh"><span class="et">ADVANCED PCR ENGINE</span><span class="pro">PRO DESIGN</span></div>
    <div class="eg">
      <div><div class="el">Total PCR</div><div class="ev" id="eTot">--</div><div class="ed" id="eTotT">--</div></div>
      <div><div class="el">Near ATM PCR</div><div class="ev" id="eNear">--</div><div class="ed" id="eNearT">--</div></div>
      <div><div class="el">PCR Momentum</div><div class="ev s" id="eMom">--</div></div>
      <div><div class="el">Divergence</div><div class="ev s" id="eDiv">--</div></div>
    </div>
    <div class="oib"><div class="el">OI Buildup</div><div class="ov" id="eOI">--</div><div class="od" id="eOId"></div></div>
    <div class="ec">
      <div class="ecr"><span class="ecl">PCR Confidence</span><span class="bias" id="eBias">--</span></div>
      <div class="esc" id="eScore">--/100</div>
      <div class="bar"><i id="eBar"></i></div>
      <div class="en" id="eNote"></div>
    </div>`;
  const anchor = document.getElementById("sr");
  anchor.parentNode.insertBefore(box, anchor);

  // ---------- helpers ----------
  const $e = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const okn = v => v != null && isFinite(v);
  const COL = { g: "#00e676", r: "#ff1744", y: "#ffd54f" };

  // Near ATM series ko localStorage mein rakhte hain (history sheet mein ye column nahi hai)
  function nearSeries(cur) {
    const key = "pcrEngNear", day = nowIST().d;
    let o = { d: day, p: [] };
    try { const s = JSON.parse(localStorage.getItem(key)); if (s && s.d === day) o = s; } catch (e) {}
    if (okn(cur) && (!o.p.length || o.p[o.p.length - 1] !== cur)) {
      o.p.push(cur); if (o.p.length > 400) o.p.shift();
      try { localStorage.setItem(key, JSON.stringify(o)); } catch (e) {}
    }
    return o.p;
  }

  // Aaj ki history (total PCR + spot), current value ko end mein jod kar
  function daySeries(curPcr, curSpot) {
    const H = (typeof getH === "function" ? getH() : []).filter(r => okn(r.pcr));
    const today = nowIST().d;
    let rows = [];
    if (H.length) {
      const day = H.some(r => r.d === today) ? today : H[H.length - 1].d;
      rows = H.filter(r => r.d === day).map(r => ({ p: r.pcr, s: r.spot }));
      if (day !== today) rows = [];
    }
    if (okn(curPcr) && (!rows.length || rows[rows.length - 1].p !== curPcr)) rows.push({ p: curPcr, s: curSpot });
    return rows;
  }

  // ---------- Module 2: Trend ----------
  function trend(v) {
    const n = v.length; if (n < 3) return null;
    const k = Math.min(5, n - 1), d = v[n - 1] - v[n - 1 - k];
    return { dir: d > 0.02 ? 1 : d < -0.02 ? -1 : 0, d };
  }
  // ---------- Module 3: Momentum (speed + acceleration) ----------
  function momentum(v) {
    const n = v.length; if (n < 4) return null;
    const sp = v[n - 1] - v[n - 4];
    const prev = n >= 7 ? v[n - 4] - v[n - 7] : null;
    const acc = prev == null ? 0 : sp - prev, fade = acc * sp < 0, mag = Math.abs(sp);
    const label = mag >= 0.06 ? (fade ? "Fading" : "Strong") : mag >= 0.03 ? "Moderate" : mag >= 0.01 ? "Weak" : "Flat";
    return { label, s: clamp(sp / 0.1, -1, 1) * (fade ? 0.5 : 1) };
  }
  // ---------- Module 4: Divergence (spot vs PCR) ----------
  function divergence(rows) {
    const r = rows.filter(x => okn(x.s)), n = r.length; if (n < 4) return { label: "None", s: 0 };
    const k = Math.min(6, n - 1), a = r[n - 1 - k];
    const ds = (r[n - 1].s - a.s) / a.s * 100, dp = r[n - 1].p - a.p;
    if (ds > 0.05 && dp < -0.03) return { label: "Bearish", s: -1 };
    if (ds < -0.05 && dp > 0.03) return { label: "Bullish", s: 1 };
    return { label: "None", s: 0 };
  }
  // ---------- Module 5: Reversal ----------
  function reversal(v) {
    const n = v.length; if (n < 8) return 0;
    const a = v[n - 1] - v[n - 4], b = v[n - 4] - v[n - 8];
    if (b < -0.04 && a > 0.03) return 1;
    if (b > 0.04 && a < -0.03) return -1;
    return 0;
  }
  // ---------- Module 6: OI Confirmation / Buildup ----------
  function oiBuild(t) {
    const c = t.ceOC, p = t.peOC, den = Math.abs(c) + Math.abs(p) || 1;
    let label, cls;
    if (p > 0 && c < 0) { label = "PE Buildup + CE Unwinding"; cls = "g"; }
    else if (c > 0 && p < 0) { label = "CE Buildup + PE Unwinding"; cls = "r"; }
    else if (p > 0 && c > 0) { label = p > c ? "PE Buildup (dominant)" : "CE Buildup (dominant)"; cls = p > c ? "g" : "r"; }
    else if (p < 0 && c < 0) { label = "Long Unwinding"; cls = "y"; }
    else { label = "Mixed"; cls = "y"; }
    return { label, cls, s: clamp((p - c) / den, -1, 1) };
  }

  const arrow = t => !t ? ["Collecting…", "y"] : t.dir > 0 ? ["Rising ↑", "g"] : t.dir < 0 ? ["Falling ↓", "r"] : ["Stable →", "y"];
  const setCol = (el, c) => { el.style.color = COL[c]; };

  // ---------- Main ----------
  let lastSig = "";
  function run() {
    if (typeof D === "undefined" || !D) return;
    const t = D.t, tot = t.peOI / (t.ceOI || 1);
    // Module 1: Multi PCR (Total, Near ATM)
    const list = D.list; let ai = list.findIndex(r => r.k === D.atm); if (ai < 0) ai = Math.floor(list.length / 2);
    const near = list.slice(Math.max(0, ai - 5), ai + 6);
    const nce = near.reduce((a, r) => a + r.ceOI, 0), npe = near.reduce((a, r) => a + r.peOI, 0);
    const nearP = nce ? npe / nce : null;

    const rows = daySeries(tot, D.spot), pv = rows.map(r => r.p);
    const ns = nearSeries(nearP);
    const sig = [tot, nearP, rows.length, t.ceOC, t.peOC].join("|");
    if (sig === lastSig) return; lastSig = sig;

    const tt = trend(pv), nt = trend(ns), mo = momentum(pv), dv = divergence(rows), rv = reversal(pv), oi = oiBuild(t);

    // Module 7: Confidence score (weighted, -1..+1)
    const lvl = v => okn(v) ? clamp((v - 1) / 0.4, -1, 1) : 0;
    const b = (20 * lvl(tot) + 15 * lvl(nearP) + 20 * (tt ? tt.dir : 0) + 15 * (mo ? mo.s : 0) +
               20 * oi.s + 5 * dv.s + 5 * rv) / 100;
    const score = Math.round(clamp(Math.abs(b) * 100, 0, 100));
    const bias = b >= 0.2 ? ["Bullish Bias", "g"] : b <= -0.2 ? ["Bearish Bias", "r"] : ["Neutral", "y"];

    $e("eTot").textContent = okn(tot) ? tot.toFixed(2) : "--";
    $e("eNear").textContent = okn(nearP) ? nearP.toFixed(2) : "--";
    const a1 = arrow(tt), a2 = arrow(nt);
    $e("eTotT").textContent = a1[0]; setCol($e("eTotT"), a1[1]);
    $e("eNearT").textContent = a2[0]; setCol($e("eNearT"), a2[1]);
    $e("eMom").textContent = mo ? mo.label : "Collecting…";
    $e("eDiv").textContent = dv.label;
    $e("eOI").textContent = oi.label; setCol($e("eOI"), oi.cls);
    $e("eOId").textContent = "CE Chg OI " + sgn(t.ceOC) + "  |  PE Chg OI " + sgn(t.peOC);
    $e("eScore").textContent = score + "/100"; setCol($e("eScore"), bias[1]);
    const bi = $e("eBias"); bi.textContent = bias[0]; bi.style.color = COL[bias[1]];
    bi.style.background = bias[1] === "g" ? "rgba(0,230,118,.12)" : bias[1] === "r" ? "rgba(255,23,68,.12)" : "rgba(255,213,79,.12)";
    const bar = $e("eBar"); bar.style.width = score + "%"; bar.style.background = COL[bias[1]];
    $e("eNote").textContent = "Live data | " + (rows.length < 4 ? "Trend/momentum ke liye abhi kuch updates aur chahiye" : "Updated " + nowIST().t);
  }
  setInterval(run, 3000);
  setTimeout(run, 1500);
})();
