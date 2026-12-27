// Ploeg-app van AD Omniserve: planning en uren van de onderaannemers. Geen prijzen, geen toegangscodes, geen gegevens van anderen.
import { createClient } from "jsr:@supabase/supabase-js@2";
const env = (k: string) => Deno.env.get(k) ?? "";
const key = () => { try { const j = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"); const v = j.default ?? Object.values(j)[0]; if (v) return String(v); } catch { /* oude sleutel */ } return env("SUPABASE_SERVICE_ROLE_KEY"); };
const db = createClient(env("SUPABASE_URL"), key(), { auth: { persistSession: false, autoRefreshToken: false } });
const OK = new Set(["https://dhaeneee.github.io"]);
const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const dag = (n = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date(Date.now() + n * 864e5));
Deno.serve(async (r) => {
  const o = r.headers.get("origin") ?? "", H = { "content-type": "application/json", "cache-control": "no-store", ...(OK.has(o) ? { "access-control-allow-origin": o, "access-control-allow-headers": "content-type, authorization, apikey", vary: "origin" } : {}) };
  const uit = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: H });
  if (r.method === "OPTIONS") return new Response(null, { headers: H });
  if (r.method !== "POST" || Number(r.headers.get("content-length") ?? 0) > 5000) return uit({ fout: "nee" }, 400);
  let q: Record<string, unknown>; try { q = await r.json(); } catch { return uit({ fout: "nee" }, 400); }
  try {
    if (q.doe === "koppel") {
      const ip = (r.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 60), sinds = new Date(Date.now() - 36e5).toISOString();
      const [a, b] = await Promise.all([db.from("ploeg_poging").select("t", { count: "exact", head: true }).gte("t", sinds).eq("ip", ip), db.from("ploeg_poging").select("t", { count: "exact", head: true }).gte("t", sinds)]);
      if (a.error || b.error) throw a.error ?? b.error;
      if ((a.count ?? 0) >= 10 || (b.count ?? 0) >= 60) return uit({ fout: "wacht" }, 429);
      const c = String(q.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const { data: l } = c.length === 10 ? await db.from("ploeg_lid").update({ code_hash: null, code_tot: null }).eq("code_hash", await hash(c)).eq("actief", true).gt("code_tot", new Date().toISOString()).select("id,naam").maybeSingle() : { data: null };
      if (!l) { await db.from("ploeg_poging").insert({ ip }); return uit({ fout: "code" }, 401); }
      const t = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const { error } = await db.from("ploeg_toestel").insert({ token_hash: await hash(t), lid: l.id }); if (error) throw error;
      return uit({ token: t, naam: l.naam });
    }
    const tk = String(q.token ?? ""); if (!/^[0-9a-f]{64}$/.test(tk)) return uit({ fout: "uit" }, 401);
    const { data: d, error: e1 } = await db.from("ploeg_toestel").update({ laatst: new Date().toISOString() }).eq("token_hash", await hash(tk)).select("lid, ploeg_lid!inner(naam,actief)").maybeSingle();
    if (e1) throw e1;
    const lid = (d as { lid?: string } | null)?.lid, info = (d as { ploeg_lid?: { naam: string; actief: boolean } } | null)?.ploeg_lid;
    if (!lid || !info?.actief) return uit({ fout: "uit" }, 401);
    if (q.doe === "data") {
      const [b, u] = await Promise.all([db.from("ploeg_beurt").select("id,datum,gebouw,gemeente,adres,taak,min,samen,bijgewerkt").eq("lid", lid).gte("datum", dag(-14)).lte("datum", dag(42)).order("datum"), db.from("ploeg_uren").select("beurt,datum,gebouw,min,nota,extra").eq("lid", lid).gte("datum", dag(-75)).order("datum")]);
      if (b.error || u.error) throw b.error ?? u.error;
      return uit({ naam: info.naam, beurten: b.data, uren: u.data });
    }
    const min = Math.round(Number(q.min)), nota = String(q.nota ?? "").slice(0, 300);
    if (q.doe === "uren") {
      const { data: b } = await db.from("ploeg_beurt").select("id,datum,gebouw").eq("lid", lid).eq("id", String(q.beurt ?? "")).maybeSingle();
      if (!b || b.datum > dag() || b.datum < dag(-14) || !(min >= 0 && min <= 960)) return uit({ fout: "invoer" }, 400);
      const { error } = await db.from("ploeg_uren").upsert({ lid, beurt: b.id, datum: b.datum, gebouw: b.gebouw, min, nota, extra: false, ingevuld: new Date().toISOString() }); if (error) throw error;
      return uit({ ok: 1 });
    }
    if (q.doe === "extra") {
      const datum = String(q.datum ?? ""), gebouw = String(q.gebouw ?? "").trim().slice(0, 80);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || datum > dag() || datum < dag(-14) || !gebouw || !(min > 0 && min <= 960)) return uit({ fout: "invoer" }, 400);
      const { count } = await db.from("ploeg_uren").select("beurt", { count: "exact", head: true }).eq("lid", lid).eq("datum", datum).eq("extra", true); if ((count ?? 0) >= 10) return uit({ fout: "invoer" }, 400);
      const { error } = await db.from("ploeg_uren").insert({ lid, beurt: "x-" + crypto.randomUUID(), datum, gebouw, min, nota, extra: true }); if (error) throw error;
      return uit({ ok: 1 });
    }
    if (q.doe === "wis") { const { error } = await db.from("ploeg_uren").delete().eq("lid", lid).eq("beurt", String(q.beurt ?? "")).gte("datum", dag(-14)); if (error) throw error; return uit({ ok: 1 }); }
    return uit({ fout: "nee" }, 400);
  } catch (e) { console.error(e); return uit({ fout: "stuk" }, 500); }
});
