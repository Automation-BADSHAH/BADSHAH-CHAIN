/* Advanced PCR Engine v2 - add-on for NIFTY Option Chain Dashboard
   Page pe sirf panel dikhta hai, baaki sab background mein calculate hota hai. */
(function () {
  // ================= SETTINGS =================
  const NTFY_TOPIC = "";          // <-- apna ntfy topic naam yahan daalo (khali = alerts band)
  const COOLDOWN_MIN = 15;        // ek hi type ka alert dobara 15 min baad
  const WIN = 15;                 // momentum/trend window (minutes)
  const SMOOTH = 0.35;            // score smoothing (kam = zyada smooth)
  const CONFIRM_RUNS = 3;         // bias badalne ke liye itne updates lagataar chahiye
  const SCORE_GAIN = 1.3;         // score ko 0-100 mein failane ka multiplier
  const ALERT_SCORE = 70;         // is score pe high-confidence alert

  // ================= CSS + HTML =================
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
  #pcrEng .en{font-size:11px;color:#9fc4ff;margin-top:8px}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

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

  // ================= helpers =================
  const $e = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const okn = v => v != null && isFinite(v);
  const COL = { g: "#00e676", r: "#ff1744", y: "#ffd54f" };
  const toMin = s => { const m = String(s).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/); return m ? +m[1] * 60 + +m[2] + (+m[3] || 0) / 60 : null; };
  const nowMin = () => toMin(nowIST().t);

  const lsGet = (k, def) => { try { const s = JSON.parse(localStorage.getItem(k)); return s && s.d === nowIST().d ? s : def; } catch (e) { return def; } };
  const lsSet = (k, o) => { try { localStorage.setItem(k, JSON.stringify(o)); } catch (e) {} };

  // series = [{tm, v}] ; "ago" = WIN minute pehle ki value (time-based)
  function ago(arr, min) {
    if (arr.length < 2) return null;
    const target = arr[arr.length - 1].tm - min;
    for (let i = arr.length - 2; i >= 0; i--) if (arr[i].tm <= target) return arr[i].v;
    return null;
  }

  // Aaj ki history + current point
  function daySeries(curPcr, curSpot) {
    const H = (typeof getH === "function" ? getH() : []).filter(r => okn(r.pcr));
    const today = nowIST().d;
    let rows = H.filter(r => r.d === today).map(r => ({ tm: toMin(r.t), p: r.pcr, s: r.spot })).filter(r => r.tm != null);
    if (okn(curPcr) && (!rows.length || rows[rows.length - 1].p !== curPcr)) rows.push({ tm: nowMin(), p: curPcr, s: curSpot });
    return rows;
  }

  // Near ATM series (localStorage)
  function nearSeries(cur) {
    const o = lsGet("pcrEngNear", { d: nowIST().d, p: [] });
    if (okn(cur) && (!o.p.length || o.p[o.p.length - 1][1] !== cur)) {
      o.p.push([nowMin(), cur]); if (o.p.length > 500) o.p.shift(); lsSet("pcrEngNear", o);
    }
    return o.p.map(x => ({ tm: x[0], v: x[1] }));
  }

  // ================= Modules =================
  function trend(arr) {
    if (!arr.length) return null;
    const a = ago(arr, WIN); if (a == null) return null;
    const d = arr[arr.length - 1].v - a;
    return { dir: d > 0.02 ? 1 : d < -0.02 ? -1 : 0, d };
  }
  function momentum(arr) {
    if (!arr.length) return null;
    const cur = arr[arr.length - 1].v, a1 = ago(arr, WIN); if (a1 == null) return null;
    const a2 = ago(arr, WIN * 2), sp = cur - a1;
    const acc = a2 == null ? 0 : sp - (a1 - a2), fade = acc * sp < 0, mag = Math.abs(sp);
    const label = mag >= 0.06 ? (fade ? "Fading" : "Strong") : mag >= 0.03 ? "Moderate" : mag >= 0.01 ? "Weak" : "Flat";
    return { label, s: clamp(sp / 0.1, -1, 1) * (fade ? 0.5 : 1) };
  }
  function divergence(rows) {
    const r = rows.filter(x => okn(x.s));
    if (r.length < 3) return { label: "None", s: 0 };
    const sp = r.map(x => ({ tm: x.tm, v: x.s })), pc = r.map(x => ({ tm: x.tm, v: x.p }));
    const a = ago(sp, WIN * 2), b = ago(pc, WIN * 2);
    if (a == null || b == null) return { label: "None", s: 0 };
    const ds = (sp[sp.length - 1].v - a) / a * 100, dp = pc[pc.length - 1].v - b;
    if (ds > 0.05 && dp < -0.03) return { label: "Bearish", s: -1 };
    if (ds < -0.05 && dp > 0.03) return { label: "Bullish", s: 1 };
    return { label: "None", s: 0 };
  }
  function reversal(arr) {
    if (!arr.length) return 0;
    const cur = arr[arr.length - 1].v, a1 = ago(arr, 10), a2 = ago(arr, 20);
    if (a1 == null || a2 == null) return 0;
    const a = cur - a1, b = a1 - a2;
    if (b < -0.04 && a > 0.03) return 1;
    if (b > 0.04 && a < -0.03) return -1;
    return 0;
  }
  // Day-level OI fallback
  function oiDay(t) {
    const c = t.ceOC, p = t.peOC, den = Math.abs(c) + Math.abs(p) || 1;
    let label, cls;
    if (p > 0 && c < 0) { label = "PE Buildup + CE Unwinding"; cls = "g"; }
    else if (c > 0 && p < 0) { label = "CE Buildup + PE Unwinding"; cls = "r"; }
    else if (p > 0 && c > 0) { label = p > c ? "PE Buildup (dominant)" : "CE Buildup (dominant)"; cls = p > c ? "g" : "r"; }
    else if (p < 0 && c < 0) { label = "Long Unwinding"; cls = "y"; }
    else { label = "Mixed"; cls = "y"; }
    return { label, cls, s: clamp((p - c) / den, -1, 1), basis: "day basis" };
  }
  // Price + OI buildup (per-strike snapshots, WIN min pehle se compare)
  function snapshot(near) {
    const o = lsGet("pcrEngSnap", { d: nowIST().d, s: [] });
    const m = {}; near.forEach(r => m[r.k] = [r.ceL, r.peL, r.ceOI, r.peOI]);
    o.s.push([nowMin(), m]); if (o.s.length > 150) o.s.shift(); lsSet("pcrEngSnap", o);
    return o.s;
  }
  function priceOI(snaps) {
    if (snaps.length < 2) return null;
    const cur = snaps[snaps.length - 1], target = cur[0] - WIN;
    let past = null;
    for (let i = snaps.length - 2; i >= 0; i--) if (snaps[i][0] <= target) { past = snaps[i]; break; }
    if (!past) return null;
    const keys = Object.keys(cur[1]).filter(k => past[1][k]);
    if (!keys.length) return null;
    const S = (idx, o) => keys.reduce((a, k) => a + o[1][k][idx], 0);
    const rel = (i) => { const b = S(i, past); return b ? (S(i, cur) - b) / b : 0; };
    const dir = (v, th) => v > th ? "u" : v < -th ? "d" : null;
    const side = (li, oi, tbl, names, nm) => {
      const l = dir(rel(li), 0.01), o = dir(rel(oi), 0.005);
      if (!l || !o) return null;
      const k = l + o; return { v: tbl[k], name: nm + " " + names[k] };
    };
    const ce = side(0, 2, { uu: 1, du: -1, ud: .6, dd: -.6 }, { uu: "Long Buildup", du: "Writing", ud: "Short Covering", dd: "Long Unwinding" }, "CE");
    const pe = side(1, 3, { uu: -1, du: 1, ud: -.6, dd: .6 }, { uu: "Long Buildup", du: "Writing", ud: "Short Covering", dd: "Long Unwinding" }, "PE");
    if (!ce && !pe) return null;
    const s = ((ce ? ce.v : 0) + (pe ? pe.v : 0)) / 2;
    return { label: [ce, pe].filter(Boolean).map(x => x.name).join(" + "), cls: s > .25 ? "g" : s < -.25 ? "r" : "y", s, basis: "last " + WIN + " min" };
  }

  // ================= Alerts (ntfy) =================
  function alertNtfy(key, title, msg, state) {
    if (!NTFY_TOPIC) return;
    if (!$e("mkt") || $e("mkt").textContent !== "Market OPEN") return;
    const now = Date.now(), last = (state.al && state.al[key]) || 0;
    if (now - last < COOLDOWN_MIN * 60000) return;
    state.al = state.al || {}; state.al[key] = now;
    fetch("https://ntfy.sh/" + encodeURIComponent(NTFY_TOPIC), {
      method: "POST", body: msg, headers: { Title: title, Tags: "chart_with_upwards_trend" }
    }).catch(() => {});
  }

  // ================= Main =================
  const arrow = t => !t ? ["Collecting…", "y"] : t.dir > 0 ? ["Rising ↑", "g"] : t.dir < 0 ? ["Falling ↓", "r"] : ["Stable →", "y"];
  const setCol = (el, c) => { el.style.color = COL[c]; };
  const NAME = { B: ["Bullish Bias", "g"], R: ["Bearish Bias", "r"], N: ["Neutral", "y"] };
  let lastSig = "", firstRun = true;

  function run() {
    if (typeof D === "undefined" || !D) return;
    const t = D.t, tot = t.peOI / (t.ceOI || 1);
    const list = D.list; let ai = list.findIndex(r => r.k === D.atm); if (ai < 0) ai = Math.floor(list.length / 2);
    const near = list.slice(Math.max(0, ai - 5), ai + 6);
    const nce = near.reduce((a, r) => a + r.ceOI, 0), npe = near.reduce((a, r) => a + r.peOI, 0);
    const nearP = nce ? npe / nce : null;

    const sig = [tot, nearP, t.ceOC, t.peOC, D.spot, getH().length].join("|");
    if (sig === lastSig) return; lastSig = sig;

    const rows = daySeries(tot, D.spot), pArr = rows.map(r => ({ tm: r.tm, v: r.p }));
    const nArr = nearSeries(nearP), snaps = snapshot(near);

    const tt = trend(pArr), nt = trend(nArr), mo = momentum(pArr), dv = divergence(rows), rv = reversal(pArr);
    const oi = priceOI(snaps) || oiDay(t);

    // Confidence score (weighted -1..+1)
    const lvl = v => okn(v) ? clamp((v - 1) / 0.4, -1, 1) : 0;
    const raw = (20 * lvl(tot) + 15 * lvl(nearP) + 20 * (tt ? tt.dir : 0) + 15 * (mo ? mo.s : 0) +
                 20 * oi.s + 5 * dv.s + 5 * rv) / 100;

    // Smoothing + hysteresis
    const S = lsGet("pcrEngState", { d: nowIST().d, sm: null, bias: null, pend: 0, pendTo: null, armed: true, al: {} });
    S.sm = S.sm == null ? raw : SMOOTH * raw + (1 - SMOOTH) * S.sm;
    const cand = S.sm >= .25 ? "B" : S.sm <= -.25 ? "R" : Math.abs(S.sm) < .15 ? "N" : (S.bias || "N");
    const prevBias = S.bias;
    if (!S.bias) S.bias = cand;
    else if (cand !== S.bias) {
      if (S.pendTo === cand) S.pend++; else { S.pendTo = cand; S.pend = 1; }
      if (S.pend >= CONFIRM_RUNS) { S.bias = cand; S.pend = 0; S.pendTo = null; }
    } else { S.pend = 0; S.pendTo = null; }
    const score = Math.round(clamp(Math.abs(S.sm) * 100 * SCORE_GAIN, 0, 100));
    const bias = NAME[S.bias];

    // Alerts (page open hona chahiye)
    if (!firstRun) {
      const sc = score + "/100 | PCR " + tot.toFixed(2) + " | " + oi.label;
      if (prevBias && S.bias !== prevBias && S.bias !== "N") alertNtfy("bias", "NIFTY PCR: " + bias[0], sc, S);
      if (score >= ALERT_SCORE && S.armed && S.bias !== "N") { alertNtfy("score", "NIFTY PCR high confidence: " + bias[0], sc, S); S.armed = false; }
      if (score < ALERT_SCORE - 10) S.armed = true;
      if (rv !== 0) alertNtfy("rev" + rv, "NIFTY PCR " + (rv > 0 ? "Bullish" : "Bearish") + " reversal", sc, S);
    }
    firstRun = false; lsSet("pcrEngState", S);

    // ---------- render ----------
    $e("eTot").textContent = okn(tot) ? tot.toFixed(2) : "--";
    $e("eNear").textContent = okn(nearP) ? nearP.toFixed(2) : "--";
    const a1 = arrow(tt), a2 = arrow(nt);
    $e("eTotT").textContent = a1[0]; setCol($e("eTotT"), a1[1]);
    $e("eNearT").textContent = a2[0]; setCol($e("eNearT"), a2[1]);
    $e("eMom").textContent = mo ? mo.label : "Collecting…";
    $e("eDiv").textContent = dv.label;
    $e("eOI").textContent = oi.label; setCol($e("eOI"), oi.cls);
    $e("eOId").textContent = "CE Chg OI " + sgn(t.ceOC) + "  |  PE Chg OI " + sgn(t.peOC) + "  (" + oi.basis + ")";
    $e("eScore").textContent = score + "/100"; setCol($e("eScore"), bias[1]);
    const bi = $e("eBias"); bi.textContent = bias[0]; bi.style.color = COL[bias[1]];
    bi.style.background = bias[1] === "g" ? "rgba(0,230,118,.12)" : bias[1] === "r" ? "rgba(255,23,68,.12)" : "rgba(255,213,79,.12)";
    const bar = $e("eBar"); bar.style.width = score + "%"; bar.style.background = COL[bias[1]];
    $e("eNote").textContent = "Live data | " + (mo ? "Updated " + nowIST().t : "Trend ke liye ~" + WIN + " min ka data chahiye") +
      " | Alerts " + (NTFY_TOPIC ? "ON" : "OFF");
  }
  setInterval(run, 3000);
  setTimeout(run, 1500);
})();
