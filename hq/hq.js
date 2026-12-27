/* Austin HQ – eigen app: inloggen, versleutelde app openen, opslag en meldingen.
   In deze map staat geen enkel gegeven van klanten of de zaak. app.bin is versleuteld; de sleutel krijgt enkel de ingelogde eigenaar. */
(() => {
"use strict";
if (top !== self) { document.body.textContent = ""; return; }             // nooit in een kader van een andere site
const CFG = window.TD_CONFIG, sb = supabase.createClient(CFG.url, CFG.key), BASIS = new URL("./", location.href).href.split("#")[0];
const $ = (i) => document.getElementById(i), zeg = (t) => { const m = $("m"); if (m) m.textContent = t || ""; };
let uid = null, open = false;
const VERSIE = "19";                                                  // gelijk aan versie.txt: een oude kopie in de browser ververst zichzelf
async function nieuwste() {
  try {
    const v = (await (await fetch(BASIS + "versie.txt?" + Date.now(), { cache: "no-store" })).text()).trim(), q = new URLSearchParams(location.search).get("v");
    if (/^\d+$/.test(v) && v !== VERSIE && q !== v) { location.replace(BASIS + "?v=" + v + location.hash); return false; }
  } catch (_) { /* geen verbinding: gewoon verder */ }
  return true;
}

/* ---------- versleuteling ---------- */
const hex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
async function ontcijfer(buf, sleutel) {
  const b = new Uint8Array(buf), k = await crypto.subtle.importKey("raw", hex(sleutel), "AES-GCM", false, ["decrypt"]);
  const z = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, k, b.slice(12));
  return new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/* ---------- opslag: zelfde aanspreekpunt als in Claude, maar op de eigen database ---------- */
const DOCS = new Map(), SUBS = new Set(), klaar = {};
const kopie = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x))), ouder = (p) => p.slice(0, p.lastIndexOf("/"));
const docSnap = (p) => { const h = DOCS.has(p), v = DOCS.get(p); return { id: p.split("/").pop(), exists: h, data: () => (h ? kopie(v) : undefined), metadata: { fromCache: false } }; };
function seintje(p) { for (const s of [...SUBS]) if (!p || s.raakt(p)) s.stuur(); }
function luister(raakt, maak, cb) {
  let vorig = null; const s = { raakt, stuur() { const [sig, snap] = maak(); if (sig === vorig) return; vorig = sig; try { cb(snap()); } catch (e) { console.error(e); } } };
  SUBS.add(s); queueMicrotask(() => s.stuur()); return () => SUBS.delete(s);
}
function vraag(col, o = {}) {
  const kies = () => {
    let r = [...DOCS.keys()].filter((p) => ouder(p) === col).sort();
    for (const [f, op, w] of o.waar || []) r = r.filter((p) => { const v = DOCS.get(p)?.[f]; return op === "==" ? v === w : op === "!=" ? v !== w : op === ">" ? v > w : op === ">=" ? v >= w : op === "<" ? v < w : op === "<=" ? v <= w : op === "in" ? w.includes(v) : true; });
    if (o.op) { const [f, d] = o.op, n = d === "desc" ? -1 : 1; r = r.filter((p) => DOCS.get(p)?.[f] !== undefined).sort((a, b) => { const x = DOCS.get(a)[f], y = DOCS.get(b)[f]; return x < y ? -n : x > y ? n : 0; }); }
    return o.max ? r.slice(0, o.max) : r;
  };
  const snap = (r) => { const docs = r.map(docSnap); return { docs, size: docs.length, empty: !docs.length, forEach: (f) => docs.forEach(f), metadata: { fromCache: false } }; };
  return {
    where: (f, op, w) => vraag(col, { ...o, waar: [...(o.waar || []), [f, op, w]] }), orderBy: (f, d) => vraag(col, { ...o, op: [f, d] }), limit: (n) => vraag(col, { ...o, max: n }),
    get: async () => snap(kies()), doc: (id) => doc(col + "/" + (id || crypto.randomUUID())),
    onSnapshot: (cb) => luister((p) => ouder(p) === col, () => { const r = kies(); return [JSON.stringify(r.map((p) => [p, DOCS.get(p)])), () => snap(r)]; }, cb),
  };
}
const rij = {};                                                      // één wijziging tegelijk per document
const naElkaar = (p, f) => (rij[p] = (rij[p] || Promise.resolve()).catch(() => {}).then(f));
let bezig = 0;
function schrijf(p, nieuw) {                                         // nieuw === undefined: verwijderen
  const had = DOCS.has(p), oud = DOCS.get(p);
  if (nieuw === undefined) DOCS.delete(p); else DOCS.set(p, nieuw);
  seintje(p); bezig++;
  return naElkaar(p, async () => {
    try {
      const r = nieuw === undefined ? await sb.from("hq_docs").delete().eq("user_id", uid).eq("pad", p) : await sb.from("hq_docs").upsert({ user_id: uid, pad: p, data: nieuw });
      if (r.error) throw r.error;
    } catch (e) { if (DOCS.get(p) === nieuw) { if (had) DOCS.set(p, oud); else DOCS.delete(p); seintje(p); } throw Object.assign(new Error(e.message || "opslag"), { code: "unavailable" }); }
    finally { bezig--; }
  });
}
function doc(p) {
  return {
    id: p.split("/").pop(), path: p, get: async () => docSnap(p),
    set: (d, o) => schrijf(p, o?.merge ? { ...(DOCS.get(p) || {}), ...kopie(d) } : kopie(d)),
    update: (d) => (DOCS.has(p) ? schrijf(p, { ...DOCS.get(p), ...kopie(d) }) : Promise.reject(Object.assign(new Error("bestaat niet"), { code: "not_found" }))),
    delete: () => schrijf(p, undefined),
    onSnapshot: (cb) => luister((q) => q === p, () => [DOCS.has(p) ? JSON.stringify(DOCS.get(p)) : "-", () => docSnap(p)], cb),
  };
}
async function haalAlles() {
  const n = new Map();
  for (let v = 0; ; v += 1000) {
    const { data, error } = await sb.from("hq_docs").select("pad,data").eq("user_id", uid).order("pad").range(v, v + 999);
    if (error) throw error; data.forEach((r) => n.set(r.pad, r.data)); if (data.length < 1000) break;
  }
  return n;
}
async function ververs() {
  if (!uid || bezig || document.visibilityState !== "visible") return;
  try { const n = await haalAlles(); if (bezig) return; DOCS.clear(); n.forEach((v, k) => DOCS.set(k, v)); seintje(); } catch (e) { console.warn(e); }
}
function live() {
  sb.channel("hq").on("postgres_changes", { event: "*", schema: "public", table: "hq_docs" }, (e) => {
    const p = (e.eventType === "DELETE" ? e.old : e.new)?.pad; if (!p || bezig) return;
    if (e.eventType === "DELETE") DOCS.delete(p); else DOCS.set(p, e.new.data); seintje(p);
  }).subscribe();
  setInterval(ververs, 5 * 60e3);
}
const HQDB = Object.freeze({ doc, collection: (c) => vraag(c) });

/* ---------- meldingen ---------- */
const PUSH = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const APP = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const u8 = (k) => Uint8Array.from(atob(k.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (k.length % 4)) % 4)), (c) => c.charCodeAt(0));
async function push(pad, body, method = "POST") {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(CFG.url + "/functions/v1/push/" + pad, { method, headers: { apikey: CFG.key, Authorization: "Bearer " + (session?.access_token || CFG.key), "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body || {}) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
}
const reg = () => navigator.serviceWorker.register(BASIS + "sw.js", { scope: BASIS });
async function isAan() { if (!PUSH || Notification.permission !== "granted") return false; const r = await navigator.serviceWorker.getRegistration(BASIS); return !!(r && (await r.pushManager.getSubscription())); }
async function zetAan() {
  if (await Notification.requestPermission() !== "granted") throw new Error("geweigerd");
  await reg(); const r = await navigator.serviceWorker.ready, { key } = await push("key", null, "GET");
  const s = (await r.pushManager.getSubscription()) || (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) })), j = s.toJSON();
  await push("subscribe", { endpoint: j.endpoint, keys: j.keys, ua: IOS ? "iPhone Austin HQ" : "Browser Austin HQ" });
}
async function zetUit() { const r = await navigator.serviceWorker.getRegistration(BASIS), s = r && (await r.pushManager.getSubscription()); if (s) { await push("unsubscribe", { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); } }

/* balkje onderaan de app: meldingen en afmelden */
async function balk() {
  if (document.getElementById("hqx")) return;
  const h = document.createElement("div"); h.id = "hqx"; const w = h.attachShadow({ mode: "open" }); document.body.append(h);
  const aan = await isAan().catch(() => false);
  w.innerHTML = '<style>div{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;padding:18px 16px calc(110px + env(safe-area-inset-bottom));font:15px/1.4 -apple-system,system-ui,sans-serif}button{min-height:44px;padding:0 16px;border-radius:22px;border:1px solid rgba(128,128,128,.45);background:none;color:inherit;font:inherit;cursor:pointer}button.v{background:#ec7f42;border-color:#ec7f42;color:#1d0d04;font-weight:600}p{flex-basis:100%;text-align:center;margin:0;min-height:20px}</style><div></div>';
  const d = w.querySelector("div"), msg = document.createElement("p"); msg.setAttribute("role", "status");
  const knop = (t, f, v) => { const b = document.createElement("button"); b.textContent = t; if (v) b.className = "v"; b.onclick = async () => { b.disabled = true; msg.textContent = ""; try { await f(); } catch (e) { console.warn(e); msg.textContent = e.message === "geweigerd" ? "Meldingen zijn geweigerd. Zet ze aan bij Instellingen, Meldingen, Austin HQ." : "Dat lukte niet. Probeer opnieuw."; } b.disabled = false; }; d.append(b); };
  const opnieuw = async (t) => { h.remove(); await balk(); const p = document.getElementById("hqx").shadowRoot.querySelector("p"); p.textContent = t; };
  if (PUSH && (!IOS || APP())) {
    if (aan) { knop("Testmelding", async () => { const j = await push("test"); msg.textContent = j.sent ? "Testmelding verstuurd." : "Er kon geen melding verstuurd worden."; }); knop("Meldingen uitzetten", async () => { await zetUit(); await opnieuw("Meldingen staan uit."); }); }
    else knop("Meldingen aanzetten", async () => { await zetAan(); await opnieuw("Meldingen staan aan."); }, true);
  } else if (IOS) msg.textContent = "Zet deze app op je beginscherm (Deel, Zet op beginscherm) om meldingen te krijgen.";
  knop("Afmelden", async () => { await zetUit().catch(() => {}); await sb.auth.signOut(); location.replace(BASIS); });
  d.append(msg);
}

/* ---------- app openen ---------- */
async function openApp(sleutel) {
  zeg("");
  const html = await ontcijfer(await (await fetch(BASIS + "app.bin?" + (window.HQ_V || Date.now()))).arrayBuffer(), sleutel);
  live();
  document.activeElement?.blur?.();                                  // toetsenbord dicht vóór de app opent
  document.open(); document.write(html); document.close();
  // document.open wist de luisteraars: daarna pas opnieuw koppelen
  document.addEventListener("visibilitychange", ververs); document.addEventListener("visibilitychange", gVers); setInterval(gVers, 5 * 60e3);
  addEventListener("pageshow", (e) => { if (e.persisted) ververs(); });
  const na = () => { balk(); if (PUSH) { reg().catch(() => {}); navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "hq-ga" && e.data.hash) location.hash = e.data.hash; if (e.data?.type === "hq-ververs") ververs(); }); } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", na); else na();
}
/* ---------- Garmin: rechtstreeks uit de eigen database (elk kwartier aangevuld), in de vorm die de app verwacht ---------- */
const GS = "Garmin connect Austin", GEEN = { code: "geen" };
const dagNu = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const gem = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null), rond = (x, n = 0) => (x == null ? null : Math.round(x * 10 ** n) / 10 ** n);
const duurTxt = (s) => { const u = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return u ? `${u}u ${String(m).padStart(2, "0")}min` : `${m} min`; };
const SOORT = { paddelball: "padel", paddel: "padel", lap_swimming: "lap_swimming" };
function training({ s, day }) {
  const km = (s.distanceInMeters || 0) / 1000, sec = s.durationInSeconds || 0, t = String(s.activityType || "").toLowerCase(), l = new Date(((s.startTimeInSeconds || 0) + (s.startTimeOffsetInSeconds || 0)) * 1000).toISOString();
  const p = km && sec ? sec / km : 0, ps = Math.round(p);
  return { activity_id: s.activityId, name: s.activityName, type: SOORT[t] || t, start_local: s.startTimeInSeconds ? l.slice(0, 19).replace("T", " ") : day, distance_km: rond(km, 2), duration: duurTxt(sec), duration_seconds: sec,
    pace_per_km: ps ? `${Math.floor(ps / 60)}:${String(ps % 60).padStart(2, "0")} /km` : "", heart_rate: { average_bpm: s.averageHeartRateInBeatsPerMinute ?? null, max_bpm: s.maxHeartRateInBeatsPerMinute ?? null }, calories: s.activeKilocalories ?? null };
}
let gBel = null, gTijd = 0;
async function garmin(vers) {
  if (gBel && !vers && Date.now() - gTijd < 60e3) return gBel;
  gTijd = Date.now();
  gBel = (async () => {
    const [a, b] = await Promise.all([
      sb.from("garmin_data").select("day,s:data->summary").eq("user_id", uid).eq("kind", "activity").order("day", { ascending: false }).limit(60),
      sb.from("garmin_data").select("kind,day,data").eq("user_id", uid).neq("kind", "activity").gte("day", dagNu(-42)).order("day").limit(1000)]);
    if (a.error || b.error) throw a.error || b.error;
    const k = (n, f) => new Map(b.data.filter((r) => r.kind === n && f(r.data) != null).map((r) => [r.day, f(r.data)]));
    const rust = k("daily", (d) => d.restingHeartRateInBeatsPerMinute), hrv = k("hrv", (d) => d.lastNightAvg), bb = k("stress", (d) => d.bbLast), bm = k("stress", (d) => d.bbMax), vo = k("metrics", (d) => d.vo2Max), sl = k("sleep", (d) => d.durationInSeconds), sc = k("sleep", (d) => d.overallSleepScore?.value);
    const nu = dagNu(), week = Array.from({ length: 7 }, (_, i) => dagNu(i - 6)), van7 = (m) => week.filter((d) => m.has(d)).map((d) => m.get(d));
    const laatst = [...rust.keys(), ...bb.keys(), ...sl.keys()].sort().pop() || null, extra = DOCS.get("sport/garmin") || {}, vers3 = extra.datum && extra.datum >= dagNu(-3);
    const rk = (m) => [...m].filter(([d]) => d >= dagNu(-28)).map(([d, v]) => ({ d, v }));
    const h7 = gem(van7(hrv)), hA = [...hrv.values()], hG = gem(hA), hS = hA.length > 9 ? Math.sqrt(gem(hA.map((x) => (x - hG) ** 2))) : null;
    const ready = { date: nu, oud: laatst && laatst < nu ? laatst : null, body_battery: { now: bb.get(nu) ?? null, max: bm.get(nu) ?? null }, resting_hr: { today: rust.get(nu) ?? null, seven_day_avg: rond(gem(van7(rust))), basis: rond(gem([...rust.values()])) },
      reeks: { hrv: rk(hrv), rust: rk(rust) },
      hrv: { vannacht: hrv.get(nu) ?? null, basis: rond(hG), weekly_avg_ms: rond(h7), status: h7 == null || !hS ? null : h7 < hG - hS ? "low" : "balanced" }, vo2max: [...vo.values()].pop() ?? null, training_status: vers3 ? extra.training_status || {} : {}, load_focus: vers3 ? extra.load_focus || {} : {}, credit: "Garmin Forerunner 255" };
    const st = new Map((extra.stappen || []).map((x) => [x.date, x.steps]));
    return { get_readiness: ready, get_activities: { activities: a.data.filter((r) => r.s).map(training).sort((x, y) => (x.start_local < y.start_local ? 1 : -1)).slice(0, 40), credit: "Garmin Forerunner 255" },
      get_daily_summary: { rows: week.filter((d) => st.has(d)).map((d) => ({ date: d, steps: st.get(d) })) }, get_sleep_data: { rows: week.map((d) => (sl.has(d) ? { date: d, sleep_hours: rond(sl.get(d) / 3600, 2), score: sc.get(d) ?? null } : { date: d, missing: "geen gegevens" })) } };
  })();
  gBel.catch(() => { gBel = null; }); return gBel;
}
const KIJK = new Set();
const HQMCP = Object.freeze({
  callTool: async (s, t, i) => { if (s !== GS) throw GEEN;
    if (t === "training_detail") { const { data, error } = await sb.from("garmin_data").select("st:data->st").eq("user_id", uid).eq("kind", "activity").eq("ref", String(i?.id)).maybeSingle(); if (error) throw { code: "upstream_error" }; return { payload: data || {} }; } return { payload: (await garmin())[t] }; },
  invalidate: async () => { gBel = null; },
  watchTool: (s, t, i, cb) => {
    const f = async () => { if (s !== GS) return cb({ type: "error", error: GEEN }); try { cb({ type: "data", result: { payload: (await garmin())[t], cache: { storedAt: gTijd } } }); } catch (e) { console.warn(e); cb({ type: "error", error: { code: "upstream_error" } }); } };
    if (s === GS) KIJK.add(f); f(); return () => KIJK.delete(f);
  },
});
const gVers = () => { if (document.visibilityState === "visible" && Date.now() - gTijd > 5 * 60e3) { gBel = null; KIJK.forEach((f) => f()); } };
/* ---------- ploeg-app (onderaannemers): alleen planning en uren gaan over en weer ---------- */
const pl = async (q) => { const { data, error } = await q; if (error) throw error; return data; };
window.HQ_PLOEG = Object.freeze({
  link: new URL("../ploeg/", BASIS).href,
  laden: async (van) => { const [leden, toestellen, uren] = await Promise.all([pl(sb.from("ploeg_lid").select("id,naam,actief,code_tot").order("naam")), pl(sb.from("ploeg_toestel").select("lid,laatst")), pl(sb.from("ploeg_uren").select("*").gte("datum", van).order("datum"))]); return { leden, toestellen, uren }; },
  planning: async (lid, van, tot, rijen) => {
    const had = await pl(sb.from("ploeg_beurt").select("id").eq("lid", lid).gte("datum", van).lte("datum", tot)), ids = new Set(rijen.map((r) => r.id)), weg = had.map((r) => r.id).filter((x) => !ids.has(x));
    if (rijen.length) await pl(sb.from("ploeg_beurt").upsert(rijen.map((r) => ({ ...r, lid, bijgewerkt: new Date().toISOString() }))));
    for (let i = 0; i < weg.length; i += 50) await pl(sb.from("ploeg_beurt").delete().eq("lid", lid).in("id", weg.slice(i, i + 50)));
  },
  code: async (lid) => {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", c = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => A[x % 32]).join("");
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(c)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    await pl(sb.from("ploeg_lid").update({ code_hash: h, code_tot: new Date(Date.now() + 14 * 864e5).toISOString() }).eq("id", lid)); return c.slice(0, 5) + "-" + c.slice(5);
  },
  afsluiten: (lid) => pl(sb.from("ploeg_toestel").delete().eq("lid", lid)),
});
/* ---------- diensten op de server: koersen, agenda van de gsm, coach (altijd met de code van 6 cijfers) ---------- */
async function dienst(pad, body) {
  const { data: { session } } = await sb.auth.getSession(); if (!session) throw { code: "niet_ingelogd" };
  const r = await fetch(CFG.url + "/functions/v1/" + pad, { method: "POST", headers: { apikey: CFG.key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw { code: j.error || "fout" }; return j;
}
window.HQ_DIENST = Object.freeze({
  koers: (stap) => pl(sb.rpc("hq_koersen_nu", { stap })), vers: ververs,
  coach: (b) => dienst("coach", b), agenda: (b) => dienst("agenda", b), agTest: (url) => dienst("agenda/test", { url }),
  agLijst: () => pl(sb.from("agenda_bron").select("id,naam,actief").order("created_at")),
  agBewaar: (url, naam) => pl(sb.from("agenda_bron").insert({ url, naam, soort: "prive" })), agWeg: (id) => pl(sb.from("agenda_bron").delete().eq("id", id)),
});
window.claude = Object.freeze({ use: async (n) => (n === "db" ? HQDB : n === "mcp" ? HQMCP : null) });

/* ---------- schermen vóór de app ---------- */
function login() {
  $("s").innerHTML = '<h1>Austin HQ</h1><p>Log in met je e-mail en wachtwoord.</p><form id="f"><label>E-mail<input type="email" id="e" autocomplete="username" required></label><label>Wachtwoord<input type="password" id="w" autocomplete="current-password" required></label><button id="g">Inloggen</button></form><button class="stil" id="v">Wachtwoord vergeten?</button>';
  $("f").onsubmit = async (ev) => { ev.preventDefault(); $("g").disabled = true; zeg(""); const { data, error } = await sb.auth.signInWithPassword({ email: $("e").value.trim(), password: $("w").value }); if (error) { zeg(/Invalid login/i.test(error.message) ? "E-mail of wachtwoord klopt niet." : "Inloggen lukte niet. Controleer je internet en probeer opnieuw."); $("g").disabled = false; } else start(data.session); };
  $("v").onclick = async () => { const m = $("e").value.trim(); if (!m) return zeg("Vul eerst je e-mail in."); await sb.auth.resetPasswordForEmail(m, { redirectTo: new URL("../", BASIS).href }); zeg("Je krijgt een mail om een nieuw wachtwoord te kiezen."); };
}
function inladen(sleutel) {
  $("s").innerHTML = '<h1>Je gegevens overzetten</h1><p>Je app is klaar, maar nog leeg. Kies het bestand <b>Austin-HQ-gegevens.hq</b> dat je van Claude kreeg.</p><label class="kn" for="b">Bestand kiezen</label><input class="uit" type="file" id="b">';
  $("b").onchange = async () => {
    const f = $("b").files[0]; if (!f) return; zeg("Bezig met overzetten…");
    try {
      let lijst; try { lijst = JSON.parse(await ontcijfer(await f.arrayBuffer(), sleutel)); } catch (_) { zeg("Dit is niet het juiste bestand."); $("b").value = ""; return; }
      for (let i = 0; i < lijst.length; i += 50) { const { error } = await sb.from("hq_docs").upsert(lijst.slice(i, i + 50).map((d) => ({ user_id: uid, pad: d.pad, data: d.data }))); if (error) throw error; }
      const n = await haalAlles(); if (n.size < lijst.length) throw new Error("onvolledig"); DOCS.clear(); n.forEach((v, k) => DOCS.set(k, v)); await openApp(sleutel);
    } catch (e) { console.error(e); zeg("Overzetten lukte niet helemaal. Kies het bestand nog eens."); $("b").value = ""; }
  };
}
/* tweede slot: een code van 6 cijfers. De database geeft zonder die code niets vrij. */
async function tweede() {
  const { data: a, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel(); if (error) throw error;
  if (a.currentLevel === "aal2") return true;
  const { data: l, error: e2 } = await sb.auth.mfa.listFactors(); if (e2) throw e2;
  const f = l.totp.find((x) => x.status === "verified"); if (f) { codeVraag(f.id, "<h1>Je code</h1><p>Open <b>Wachtwoorden</b> op je iPhone en typ de 6 cijfers van Austin HQ.</p>"); return false; }
  for (const x of l.all || []) if (x.status !== "verified") await sb.auth.mfa.unenroll({ factorId: x.id });
  const { data: n, error: e3 } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Austin HQ", issuer: "Austin HQ" }); if (e3) throw e3;
  codeVraag(n.id, '<h1>Tweede slot instellen</h1><p>Zo komt niemand binnen met enkel je wachtwoord. Dit doe je één keer.</p><p><b>1.</b> Op je iPhone: tik op de knop en kies je login voor Austin HQ.</p><a class="kn" id="ot">Open in Wachtwoorden</a><details><summary>Op een pc, of werkt de knop niet?</summary><img id="qr" alt="QR-code om te scannen met je iPhone"><p>Scan dit met de camera van je iPhone, of kopieer de sleutel naar Wachtwoorden (Stel code in).</p><button type="button" class="stil" id="ks">Kopieer de sleutel</button></details><p><b>2.</b> Typ de 6 cijfers die je dan ziet.</p>');
  $("ot").href = n.totp.uri; $("qr").src = n.totp.qr_code; $("ks").onclick = async () => { try { await navigator.clipboard.writeText(n.totp.secret); zeg("Sleutel gekopieerd. Deel hem met niemand."); } catch (_) { zeg("Kopiëren lukte niet."); } };
  return false;
}
function codeVraag(id, kop) {
  $("s").innerHTML = kop + '<form id="f"><label>Code van 6 cijfers<input type="text" id="c" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required></label><button id="g">Openen</button></form><button class="stil" id="v">Met een ander account inloggen</button>';
  $("f").onsubmit = async (ev) => {
    ev.preventDefault(); $("g").disabled = true; zeg("");
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: id, code: $("c").value.replace(/\D/g, "") });
    if (error) { zeg(error.status >= 500 || !error.status ? "Geen verbinding. Probeer opnieuw." : "Die code klopt niet. Neem de code die er nu staat."); $("g").disabled = false; $("c").select(); return; }
    start((await sb.auth.getSession()).data.session);
  };
  $("v").onclick = async () => { await sb.auth.signOut(); zeg(""); login(); };
}
async function start(session) {
  if (!session) return login(); if (open) return; open = true; uid = session.user.id;
  $("s").innerHTML = "<h1>Austin HQ</h1><p>Even laden…</p>"; zeg("");
  try {
    if (!(await tweede())) { open = false; return; }
    const [n, k] = await Promise.all([haalAlles(), sb.from("hq_sleutel").select("sleutel").maybeSingle()]);
    if (k.error) throw k.error; if (!k.data) { open = false; $("s").innerHTML = "<h1>Geen toegang</h1><p>Dit account hoort niet bij Austin HQ.</p><button id=\"o\">Met een ander account inloggen</button>"; $("o").onclick = async () => { await sb.auth.signOut(); login(); }; return; }
    n.forEach((v, p) => DOCS.set(p, v)); if (!DOCS.size) return inladen(k.data.sleutel); await openApp(k.data.sleutel);
  } catch (e) {
    console.error(e); open = false; $("s").innerHTML = '<h1>Geen verbinding</h1><p>Austin HQ kon je gegevens niet ophalen.</p><button id="o">Opnieuw proberen</button>'; $("o").onclick = () => location.reload();
  }
}
nieuwste().then((ok) => ok && sb.auth.getSession().then(({ data }) => start(data.session)).catch(() => login()));
})();
