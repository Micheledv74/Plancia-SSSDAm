// Plancia sul telefono (29/12/2026). Legge da Supabase, schema md, dopo il login:
// - md.telefono: dati calcolati dal programma del PC ogni 5 minuti (navi, scali, consegne, azioni, certificati, agenda, rubrica);
// - md.todo: letti e scritti in tempo reale (si crea un to-do, si chiude un to-do; nient'altro);
// - md.posta_azioni: email che aspettano risposta, lette in tempo reale; dal telefono si segnano solo "fatte" (30/12/2026).
// - md.telefono_scelte (02/01/2027): "in mano a…" e "Serve a bordo per" dal telefono; il PC le applica con le regole di Procurement.
// Nessun dato nel codice: nomi, contatti e numeri arrivano solo da Supabase dopo il login.
"use strict";

const sb = supabase.createClient(MD_CONFIG.url, MD_CONFIG.chiave, {
  db: { schema: "md" },
  auth: { storageKey: "plancia-telefono", persistSession: true, autoRefreshToken: true },
});

const S = { base: null, flotta: null, oggi: null, rubrica: null, aggiornato: null, todo: [], posta: [], scelte: [], caricato: 0 };
const COL_SCELTE = "id,tipo,dati,stato,motivo,creato_il,applicata_il";
const COL_POSTA = "id,casella,link,da,nome,oggetto,ricevuta,nave,pratica,cosa_chiede,citazione,citazione_ok,lingua,scelte,diretta";
const ORDINE = ["MDT", "MLG", "PEP", "NOR", "VEGA"];
const $ = id => document.getElementById(id);

// ---------- strumenti ----------
function el(tag, attr, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attr || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") for (const [p, x] of Object.entries(v)) { if (p.startsWith("--")) e.style.setProperty(p, x); else e.style[p] = x; }
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const f of figli.flat(Infinity)) if (f != null && f !== false && f !== "") e.append(f instanceof Node ? f : String(f));
  return e;
}
let ultimaPagina = null;
const mostra = (...x) => {     // stessa pagina ridisegnata (aggiornamento, to-do spuntato): resta dov'eri
  const stessa = ultimaPagina === location.hash, y = window.scrollY;
  $("corpo").replaceChildren(...x.flat(Infinity).filter(f => f != null && f !== false && f !== ""));
  window.scrollTo(0, stessa ? y : 0); ultimaPagina = location.hash;
};
const pad = n => String(n).padStart(2, "0");
const isoL = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;   // data locale, mai UTC
const oggiS = () => isoL(new Date());
const piuGiorni = (n, da) => { const d = da ? new Date(da + "T12:00:00") : new Date(); d.setDate(d.getDate() + n); return isoL(d); };
const dm = s => s ? `${String(s).slice(8, 10)}/${String(s).slice(5, 7)}` : "";
const T0 = () => { const t = new Date(); t.setHours(12, 0, 0, 0); return t; };
const gg = s => s ? Math.round((new Date(String(s).slice(0, 10) + "T12:00:00") - T0()) / 864e5) : null;
const quandoG = d => d == null ? "" : d === 0 ? "oggi" : d === 1 ? "domani" : d === -1 ? "ieri" : d < 0 ? `${-d} giorni fa` : `tra ${d} giorni`;
const norm = s => String(s || "").normalize("NFKD").replace(/[^A-Za-z0-9]/g, "").toLowerCase();
const nomeNave = s => ((S.base && S.base.navi.find(n => n.sigla === s)) || {}).nome || s || "";
const ad = p => (/^[aeiou]/i.test(p) ? "ad " : "a ") + p;
const plur = (n, uno, piu) => `${n} ${n === 1 ? uno : piu}`;
const breve = p => String(p || "").replace(/^\d{4}-/, "");
const capit = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const fmtGiorno = () => capit(new Date().toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" }));
const giornoLav = () => { const d = new Date(); const w = d.getDay(); if (w === 6) d.setDate(d.getDate() + 2); if (w === 0) d.setDate(d.getDate() + 1); return isoL(d); };
const ora = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// ---------- dati ----------
async function caricaTutto() {
  const [t, po, td, sc] = await Promise.all([
    sb.from("telefono").select("sezione,dati,aggiornato_il"),
    sb.from("posta_azioni").select(COL_POSTA).eq("stato", "aperta").order("ricevuta", { ascending: false }).limit(40),
    sb.from("todo").select("id,testo,nave,pratica,scadenza,fatto,fatto_il,origine,ricorrenza,rif,verbo,quando,evento,creato_il,priorita,outlook_id")
      .eq("eliminato", false).or(`fatto.eq.false,fatto_il.gte.${new Date(Date.now() - 864e5).toISOString()}`)
      .order("scadenza", { ascending: true, nullsFirst: false }).limit(1000),
    sb.from("telefono_scelte").select(COL_SCELTE).gte("creato_il", new Date(Date.now() - 3 * 864e5).toISOString()).order("creato_il").limit(200),
  ]);
  if (t.error) throw t.error;
  if (td.error) throw td.error;
  for (const r of t.data) { S[r.sezione] = r.dati; if (!S.aggiornato || r.aggiornato_il > S.aggiornato) S.aggiornato = r.aggiornato_il; }
  S.todo = td.data || [];
  S.posta = po.error ? S.posta : (po.data || []);
  S.scelte = sc.error ? S.scelte : (sc.data || []);
  S.caricato = Date.now();
  modello();
}
async function ricaricaTodo() {
  const td = await sb.from("todo").select("id,testo,nave,pratica,scadenza,fatto,fatto_il,origine,ricorrenza,rif,verbo,quando,evento,creato_il,priorita,outlook_id")
    .eq("eliminato", false).or(`fatto.eq.false,fatto_il.gte.${new Date(Date.now() - 864e5).toISOString()}`)
    .order("scadenza", { ascending: true, nullsFirst: false }).limit(1000);
  if (!td.error) S.todo = td.data || [];
}

// ---------- modello (stesse regole del Radar e di "Tutte le navi" del PC) ----------
const M = { navi: {}, scali: [] };
// scelte dal telefono (02/01/2027): "in attesa del PC" finché il PC non le applica e non rifà i dati del telefono
const inAttesa = x => x.stato === "in_attesa" || (x.stato === "applicata" && (!S.aggiornato || x.applicata_il > S.aggiornato));
const rifiutata = x => x.stato === "rifiutata" && Date.now() - new Date(x.applicata_il || x.creato_il) < 864e5;
const tocca = (v, x) => (v.id != null && x.id != null && String(v.id) === String(x.id)) || (v.pratica && (v.pratica === x.pratica || (x.scalo && v.pratica === x.scalo.dal_po)));
const presaAttesa = x => S.scelte.slice().reverse().find(s => s.tipo === "presa" && inAttesa(s) && ((s.dati || {}).voci || []).some(v => tocca(v, x))) || null;
function modello() {
  const F = S.flotta || { arrivi: [], spedizioni: [], noon: {}, certificati: [], certificati_navi: [] };
  const sped = F.spedizioni || [];
  M.scali = [];
  for (const nave of ORDINE) {
    const a = (F.arrivi || []).find(x => x.nave === nave) || { scali: [] };
    for (const s of a.scali) {
      const eta = gg(s.eta), etb = gg(s.etb), ia = eta ?? etb;
      const lim = s.limite_consegne ? gg(s.limite_consegne) : s.giorni_utili;
      // stesso calcolo del Radar del PC (31/12/2026): pianificato (nd, blu), confermato "in mano a…" = coperto (ok),
      // rosso solo con un fatto (arrivo noto dopo il limite o la partenza, problema), ambra = non confermato con limite vicino o passato
      const tetto = lim != null ? lim : gg(s.etd);
      const its = sped.filter(x => x.nave === nave && x.scalo && x.scalo.id === s.id).map(x => {
        const prev = gg(x.arrivo_previsto); let k;
        if (x.fase === "a_bordo") k = "onb";
        else if (presaAttesa(x)) k = "att";
        else if (x.fase === "agenzia" || (x.presa_in_carico && x.scalo.confermato)) k = "ok";
        else if (x.fase === "problema") k = "late";
        else if (prev != null && tetto != null) k = prev <= tetto ? "nd" : "late";
        else k = lim != null && lim <= 2 ? "risk" : "nd";
        return { s: x, k };
      });
      const n = { ok: 0, risk: 0, late: 0, nd: 0, onb: 0, att: 0 }; its.forEach(x => n[x.k]++);
      M.scali.push({ id: s.id, s, nave, eta, etb, ia, lim, its, n, daPortare: its.length - n.onb });
    }
  }
  const rv = (S.base && S.base.regolazioni) || { noon_vecchio: 3 };
  for (const s of ORDINE) {
    const scali = M.scali.filter(c => c.nave === s && !c.s.da_aggiornare);
    const ora = scali.find(c => c.s.stato === "in_corso") || null;
    const futuri = scali.filter(c => c !== ora).sort((x, y) => (x.ia ?? 9999) - (y.ia ?? 9999));
    const call = scali.find(c => c.daPortare) || ora || futuri[0] || null;
    const dopo = call ? futuri.find(c => c !== call && norm(c.s.porto) !== norm(call.s.porto) && (c.ia ?? -1) > (call.ia ?? -1)) : null;
    const q = (F.noon || {})[s] || null;
    const senza = sped.filter(x => x.nave === s && (!x.scalo || x.scalo.id == null)).length;
    const noonOld = !!(q && q.giorni_fa > rv.noon_vecchio);
    const aut = q ? (q.autonomia || []).filter(x => x.livello) : [];
    const ordLiv = ["riserva", "quarto", "meta", "tre_quarti", "pieno"];
    aut.sort((x, y) => ordLiv.indexOf(x.livello) - ordLiv.indexOf(y.livello));
    const fwOl = aut.find(x => (x.gruppo === "fw" || x.gruppo === "olio") && x.livello === "riserva") || null;
    const certi = (F.certificati || []).filter(c => c.nave === s);
    const lista = (F.certificati_navi || []).find(x => x.nave === s);
    const vecchia = !!(lista && lista.fonte !== "doc_f01");
    let dove;
    if (ora) dove = (ora.s.in_rada || (ora.etb != null && ora.etb > 0) ? "In rada " : "In porto ") + ad(ora.s.porto) + (ora.s.eta ? ` dal ${dm(ora.s.eta)}` : "");
    else if (q) dove = q.tipo === "mare" ? (q.a_porto ? `In navigazione verso ${titolo(String(q.a_porto).split(",")[0])}` : "In navigazione") : ({ porto: "In porto", rada: "In rada", cantiere: "In cantiere" }[q.tipo] || "Ultima posizione") + (q.porto ? " " + ad(String(q.porto).split(/[,/]/)[0].trim()) : "");
    else dove = "Posizione non nota";
    // prossimo passo: una cosa sola, come in "Tutte le navi"
    let passo;
    if (call && call.daPortare && call.n.late) passo = { t: "r", testo: `${plur(call.n.late, "consegna", "consegne")} ` + (call.lim != null && call.lim < 0 ? "oltre il limite" : "non in tempo") + ` per ${call.s.porto}`, sotto: dopo ? `sposta a ${dopo.s.porto}${dopo.s.eta ? " (" + dm(dopo.s.eta) + ")" : ""} o avvisa l'agenzia` : "avvisa l'agenzia o anticipa con il fornitore" };
    else if (fwOl) passo = { t: "r", testo: `${fwOl.nome} in riserva, circa ${fwOl.giorni_mare ?? fwOl.giorni} giorni`, sotto: "chiedi alla nave quando e dove" };
    else if (call && call.daPortare && call.n.risk) passo = { t: "a", testo: `${plur(call.n.risk, "consegna", "consegne")} da confermare per ${call.s.porto}`, sotto: "limite vicino o passato: conferma in mano a chi è la merce" };
    else if (!call && senza) passo = { t: "a", testo: `${plur(senza, "consegna aspetta", "consegne aspettano")} uno scalo`, sotto: "imposta il prossimo scalo dal PC" };
    else if (noonOld) passo = { t: "a", testo: `Ultimo noon di ${q.giorni_fa} giorni fa`, sotto: "chiedilo alla nave" };
    else if (call && !call.s.confermato) passo = { t: "g", testo: `${call.s.porto}: porto e date da confermare`, sotto: "letti dalle email" };
    else passo = { t: "v", testo: "Nessuna urgenza", sotto: "" };
    M.navi[s] = { s, nome: nomeNave(s), ora, call, dopo, q, senza, noonOld, aut, fwOl, certi, lista, vecchia, dove, passo,
      scaduti: certi.filter(c => c.fascia === "scaduto"), entro30: certi.filter(c => c.fascia === "30") };
  }
}
const titolo = s => String(s || "").toLowerCase().replace(/(^|[\s-])\S/g, m => m.toUpperCase());
const naviAttive = () => ORDINE.filter(s => S.base && S.base.navi.some(n => n.sigla === s));
// stesso abbinamento della Rubrica del PC: nome senza parole generiche (agency, limited, srl...), poi nome InfoShip e alias
const RB_GENERICHE = new Set("agenzia marittima maritime shipping agency agencies limited ltd spa srl s r l co inc the services service solution solutions logistics logistic group company compagnia figli international".split(" "));
const rbNorm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const rbChiave = s => rbNorm(s).split(" ").filter(w => w && !RB_GENERICHE.has(w)).sort().join(" ");
function agenziaDi(call) {
  const k = rbChiave(call && call.s.agente);
  if (!k) return null;
  const C = (S.rubrica && S.rubrica.contatti) || [];
  const pari = C.filter(s => rbChiave(s.nome) === k || (s.nome_infoship && rbChiave(s.nome_infoship) === k) || (s.alias || []).some(a => rbChiave(a) === k));
  return pari.find(s => String(s.tipo || "").includes("agenzia") && s.email) || pari.find(s => s.email) || pari[0] || null;
}
function scaliDiAgenzia(c) {
  return M.scali.filter(x => x.s.agente && !x.s.da_aggiornare && (x.ia == null || x.ia >= -3) && agenziaDi(x) === c);
}
const limiteData = c => c.s.limite_consegne ? c.s.limite_consegne.slice(0, 10) : c.lim != null ? piuGiorni(c.lim) : null;

// ---------- le tre cose del mattino ----------
function treCose() {
  const out = [], az = (S.oggi && S.oggi.azioni) || [];
  const navi = naviAttive().map(s => M.navi[s]);
  const voceNave = (n, t) => ({ peso: t, c: n.s, testo: n.passo.testo + (n.call && n.passo.t === "r" && n.call.lim != null && n.call.lim < 0 ? ` del ${dm(limiteData(n.call))}` : ""),
    sotto: [n.nome, n.passo.sotto].filter(Boolean).join(" · "), apri: `#/nave/${n.s}`, apriT: n.call && n.passo.t === "r" && !n.fwOl ? "Apri lo scalo" : "Apri", ctx: () => ctxNave(n) });
  const voceAz = (a, t) => ({ peso: t, c: a.nave, testo: azTitolo(a), sotto: [breve((a.pratiche || [])[0]), a.giorni ? `da ${a.giorni} giorni` : "", a.sopra_po ? `${plur(a.sopra_po, "riga", "righe")} sopra l'ultimo PO` : ""].filter(Boolean).join(" · "),
    apri: `#/azione/${encodeURIComponent(a.chiave)}`, apriT: "Apri", ctx: () => ctxAzione(a) });
  // prima le offerte urgenti da scegliere, poi le navi in rosso (la peggiore prima), poi il resto
  az.filter(a => a.categoria === "decidere" && a.critico).forEach(a => out.push(voceAz(a, 0)));
  navi.filter(n => n.passo.t === "r").sort((a, b) => ((b.call && b.call.n.late) || 0) - ((a.call && a.call.n.late) || 0)).forEach(n => out.push(voceNave(n, 1)));
  navi.filter(n => n.passo.t === "a").forEach(n => out.push(voceNave(n, 2)));
  az.filter(a => a.categoria === "decidere" && !a.critico).forEach(a => out.push(voceAz(a, 3)));
  az.filter(a => a.categoria !== "decidere" && a.critico).forEach(a => out.push(voceAz(a, 3)));
  return out.sort((x, y) => x.peso - y.peso);
}
function azTitolo(a) {
  const t = a.titolo.replace(/^Scegliere l'offerta: \S+\s*/, "");
  if (a.categoria === "decidere") return `${t || "Offerta"} per ${nomeNave(a.nave)}: ${a.offerte === 1 ? "c'è una sola offerta" : a.offerte ? `${a.offerte} offerte da scegliere` : "offerte da scegliere"}${a.critico ? ", " + a.critico : ""}`;
  return a.titolo;
}

// ---------- testata e freschezza ----------
// dati del PC vecchi (30/12/2026): l'avviso dice da quando e cosa resta in tempo reale
function avvisoPC() {
  if (!S.aggiornato) return "";
  const min = Math.round((Date.now() - new Date(S.aggiornato)) / 60000), d = new Date(S.aggiornato);
  if (min <= 30) return "";
  const t = `${pad(d.getHours())}:${pad(d.getMinutes())}` + (d.toDateString() === new Date().toDateString() ? "" : ` del ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`);
  return el("div", { class: "avviso" }, `Il PC dell'ufficio non aggiorna dalle ${t}. Navi, offerte e certificati sono fermi a quell'ora; to-do e "Fatto" sulle email si salvano comunque, le conferme su consegne e scali aspettano che il PC si riaccenda.`);
}
function fresco() {
  if (!S.aggiornato) return el("span", { class: "fresco vecchio" }, "dati del PC non ancora arrivati");
  const min = Math.round((Date.now() - new Date(S.aggiornato)) / 60000), d = new Date(S.aggiornato);
  const t = `dal PC alle ${pad(d.getHours())}:${pad(d.getMinutes())}` + (min > 1440 ? ` del ${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : "");
  return el("span", { class: "fresco" + (min > 30 ? " vecchio" : "") }, min > 30 ? `${t}: il PC non aggiorna` : t);
}

// ---------- pagine ----------
function pagOggi() {
  const tutte = treCose(), tre = tutte.slice(0, 3), oggi = oggiS();
  const azioni = (S.oggi && S.oggi.azioni) || [], nDec = azioni.filter(a => a.categoria === "decidere").length;
  const agOggi = (((S.oggi && S.oggi.agenda) || []).find(g => g.data === oggi) || { voci: [] }).voci.filter(v => v.tipo !== "todo");
  const aperti = S.todo.filter(t => !t.fatto), scad = aperti.filter(t => t.scadenza && t.scadenza < oggi).length, diOggi = aperti.filter(t => t.scadenza === oggi).length;
  const nTre = tre.length;
  mostra(
    el("div", {}, el("div", { class: "data" }, el("span", {}, fmtGiorno()), fresco()),
      avvisoPC(),
      el("h1", { class: "titolo" }, nTre === 0 ? "Niente di urgente stamattina" : nTre === 1 ? "Una cosa prima di arrivare in ufficio" : `${nTre === 2 ? "Due" : "Tre"} cose prima di arrivare in ufficio`)),
    el("div", { class: "tre" }, tre.map((x, i) => el("div", { class: "card", style: { "--c": `var(--${x.c})` } }, el("span", { class: "n" }, i + 1),
      el("div", {}, el("b", {}, x.testo), el("small", {}, x.sotto),
        el("div", { class: "az" }, el("a", { class: "btn piccolo blu", href: x.apri }, x.apriT), el("button", { class: "btn piccolo", onclick: () => apriPiu(x.ctx()) }, "+ To-do")))))),
    el("div", { class: "navi-chip" }, naviAttive().map(s => { const n = M.navi[s];
      return el("a", { href: `#/nave/${s}`, style: { "--c": `var(--${s})` } }, el("b", {}, n.nome), n.call && n.call === n.ora ? n.dove.replace(/ dal .*/, "") : n.call ? `${n.call.s.porto} ${dm(n.call.s.eta || n.call.s.etb)}` : n.dove); })),
    righeNuove(azioni),
    azioni.length ? el("a", { class: "card riga2", href: "#/dafare" }, el("span", {}, "Da fare in ufficio", el("small", {}, [nDec ? plur(nDec, "offerta da scegliere", "offerte da scegliere") : "", `${azioni.length} voci in tutto, come in Oggi sul PC`].filter(Boolean).join(" · "))),
      el("b", {}, azioni.length)) : "",
    el("a", { class: "card riga2", href: "#/agenda" }, el("span", {}, "Oggi in agenda", el("small", {}, agOggi.length ? agOggi.slice(0, 2).map(v => v.titolo).join(" · ") : "niente in programma")), el("b", {}, agOggi.length)),
    el("a", { class: "card riga2", href: "#/todo" }, el("span", {}, "To-do", el("small", {}, [scad ? `${scad} scaduti` : "", diOggi ? `${diOggi} di oggi` : "", !scad && !diOggi ? `${aperti.length} aperti` : ""].filter(Boolean).join(", "))),
      el("b", { class: scad ? "r" : "" }, scad + diOggi || aperti.length)),
    el("button", { class: "esci", onclick: esci }, "Esci"));
}

function pagNavi() {
  const righe = naviAttive().map(s => M.navi[s]).sort((a, b) => ({ r: 0, a: 1, g: 2, v: 3 }[a.passo.t] - { r: 0, a: 1, g: 2, v: 3 }[b.passo.t]) || ORDINE.indexOf(a.s) - ORDINE.indexOf(b.s));
  const urg = righe.filter(n => n.passo.t === "r");
  mostra(el("div", {}, el("div", { class: "data" }, el("span", {}, fmtGiorno()), fresco()), el("h1", { class: "titolo", style: { fontSize: "24px" } }, "La flotta")),
    urg.length ? el("div", { class: "errore" }, el("b", {}, plur(urg.length, "urgente", "urgenti") + ": "), urg.map(n => `${n.nome}, ${n.passo.testo.charAt(0).toLowerCase() + n.passo.testo.slice(1)}`).join(" · ")) : "",
    righe.map(n => el("a", { class: "rnave", href: `#/nave/${n.s}`, style: { "--c": `var(--${n.s})` } },
      el("span", { class: "nn" }, n.nome), el("span", { class: "ora" }, oraBordo(n)),
      el("span", { class: "dove" }, n.dove, n.call && n.call !== n.ora ? ` · ${n.call.s.porto} ${n.call.s.eta ? dm(n.call.s.eta) : ""}` : ""),
      el("span", { class: "num" }, numeriNave(n)),
      n.passo.t !== "v" ? el("span", { class: "passo " + ({ r: "r", a: "a", g: "" }[n.passo.t]) }, n.passo.testo) : "")));
}
function oraBordo(n) {
  const lon = n.q && n.q.lon;
  if (lon == null || n.q.giorni_fa > 3) return "";
  const off = Math.round(lon / 15), d = new Date(Date.now() + new Date().getTimezoneOffset() * 60000 + off * 3600000);
  return `a bordo ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function numeriNave(n) {
  const out = [];
  if (n.call && n.call.daPortare) out.push(n.call.n.late ? el("span", {}, el("b", { class: "r" }, n.call.n.late), "non in tempo") : el("span", {}, el("b", { class: n.call.n.risk ? "a" : "" }, `${n.call.n.ok}/${n.call.daPortare}`), "coperte"));
  else if (n.senza) out.push(el("span", {}, el("b", { class: "a" }, n.senza), "senza scalo"));
  if (n.q) out.push(el("span", {}, el("b", { class: n.noonOld ? "a" : "" }, n.q.giorni_fa === 0 ? "oggi" : `${n.q.giorni_fa} gg`), "noon"));
  const p = n.aut[0];
  if (p) out.push(el("span", {}, el("b", { class: p.livello === "riserva" ? "r" : p.livello === "quarto" ? "a" : "" }, `${p.giorni_mare ?? p.giorni} gg`), p.nome.toLowerCase()));
  if (!n.vecchia && (n.scaduti.length || n.entro30.length)) out.push(el("span", {}, el("b", { class: n.scaduti.length ? "r" : "a" }, n.scaduti.length || n.entro30.length), n.scaduti.length ? "cert. scaduti" : "cert. 30 gg"));
  return out;
}

function pagNave(s) {
  const n = M.navi[s];
  if (!n) return pagNavi();
  const c = n.call, ag = agenziaDi(c), ctx = ctxNave(n);
  const tel = ag && (ag.telefono || ag.whatsapp);
  const verboPrimo = ctx.verbi[0];
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Navi"),
    el("h1", { class: "nome" }, el("i", { class: "pal", style: { "--c": `var(--${s})` } }), n.nome),
    el("div", { class: "card" }, el("small", {}, "Dove si trova"), el("b", {}, n.dove),
      n.q ? el("small", { class: n.noonOld ? "a" : "" }, `ultimo noon ${dm(n.q.data)}` + (n.noonOld ? `, ${n.q.giorni_fa} giorni fa` : "")) : el("small", {}, "nessun noon report")),
    c ? el("div", { class: "card" }, el("small", {}, c === n.ora ? "Scalo in corso" : "Prossimo scalo"),
      el("b", {}, `${c.s.porto}, ` + (c === n.ora && c.s.etb && c.etb > 0 ? `ormeggio ${dm(c.s.etb)}` : c.s.eta ? `arrivo ${dm(c.s.eta)}` : "date non indicate")),
      c.lim != null ? el("small", { class: c.lim < 0 ? "r" : "" }, `limite consegne ${dm(limiteData(c))}` + (c.lim < 0 ? " superato" : `, ${quandoG(c.lim)}`) + (c.s.limite_consegne ? "" : " (stimato)")) : "",
      c.daPortare ? [el("div", { class: "barra" }, ["ok", "att", "nd", "risk", "late"].map(k => c.n[k] ? el("i", { style: { width: `${c.n[k] / c.daPortare * 100}%`, background: { ok: "var(--bene)", risk: "var(--attesa)", nd: "#7fa6e8", late: "var(--allarme)", att: "repeating-linear-gradient(45deg, #7fa6e8 0 4px, #d3e0f7 4px 8px)" }[k] } }) : "")),
        el("small", {}, [c.n.late ? `${c.n.late} non in tempo` : "", `${c.n.ok} coperte su ${c.daPortare}`, c.n.risk ? `${c.n.risk} da confermare` : "", c.n.nd ? `${c.n.nd} pianificate` : "", c.n.att ? `${c.n.att} in attesa del PC` : ""].filter(Boolean).join(" · ")),
        rifiutiPresa(c),
        c.its.some(x => x.k !== "onb" && x.s.scalo.confermato) ? el("div", { class: "az" }, el("button", { class: "btn piccolo blu", type: "button", onclick: () => foglioPresa(c) }, "Conferma in mano a…")) : ""] : el("small", {}, "nessuna consegna per questo scalo"),
      n.dopo ? el("small", {}, `poi ${n.dopo.s.porto}${n.dopo.s.eta ? ", arrivo " + dm(n.dopo.s.eta) : ""}`) : "",
      c.s.confermato ? "" : el("small", { class: "a" }, "porto e date letti dalle email, da confermare")) : el("div", { class: "card" }, el("small", {}, "Prossimo scalo"), el("b", {}, "Nessun viaggio impostato"), n.senza ? el("small", { class: "a" }, `${plur(n.senza, "consegna aspetta", "consegne aspettano")} uno scalo`) : ""),
    c && c.s.agente ? el(ag ? "a" : "div", { class: "card", href: ag ? `#/contatto/${encodeURIComponent(ag.chiave)}` : null }, el("small", {}, "Agenzia"), el("b", {}, ag ? ag.nome : c.s.agente),
      el("small", {}, ag ? [ag.contatto, ag.telefono || (ag.email ? "" : "nessun telefono in Rubrica"), !ag.telefono && !ag.email ? "nessuna email in Rubrica" : ""].filter(Boolean).join(" · ") : "non in Rubrica")) : "",
    cardPiani(s),
    el("div", { class: "grandi" }, el("button", { class: "btn blu", onclick: () => apriPiu(ctx, verboPrimo) }, verboPrimo ? verboPrimo.corto : "+ To-do"),
      tel ? el("a", { class: "btn", href: `tel:${String(tel).replace(/[^\d+]/g, "")}` }, "Chiama agenzia") : el("button", { class: "btn", disabled: true }, "Agenzia senza telefono"),
      el("button", { class: "btn", onclick: () => apriPiu(ctx) }, "+ To-do")),
    n.aut.length ? el("div", { class: "card" }, el("small", {}, "Autonomia dai noon"), el("ul", { class: "elenco" }, n.aut.slice(0, 4).map(x => el("li", {}, el("span", {}, x.nome), el("b", { class: x.livello === "riserva" ? "r" : x.livello === "quarto" ? "a" : "" }, `circa ${x.giorni_mare ?? x.giorni} gg`)))),
      n.noonOld ? el("small", { class: "a" }, "noon vecchio: dato da verificare") : "") : "",
    el("div", { class: "card" }, el("small", {}, "Certificati"),
      n.vecchia ? el("b", {}, "Scadenziario vecchio, da rifare") : el("b", { class: n.scaduti.length ? "r" : "" }, n.scaduti.length ? plur(n.scaduti.length, "scaduto", "scaduti") : n.entro30.length ? `${n.entro30.length} entro 30 giorni` : "Nessuno scaduto"),
      !n.vecchia && (n.scaduti.length || n.entro30.length) ? el("ul", { class: "elenco" }, [...n.scaduti, ...n.entro30].slice(0, 8).map(x => el("li", {}, el("span", {}, titolo(x.nome)), el("span", { class: x.fascia === "scaduto" ? "r" : "a" }, dm(x.scadenza) + (x.piano ? " · pianificato" : ""))))) : "",
      n.lista && n.lista.data_lista ? el("small", {}, `lista del ${dm(n.lista.data_lista)}`) : ""));
}

// "Serve a bordo per" (31/12/2026): richieste con lo scalo segnato sul PC, verdetto e data entro cui ordinare
const VERD = { comodo: ["v", "comodo"], stretto: ["a", "stretto"], non_ce_la_fa: ["r", "non ce la fa"], limite_non_noto: ["", "limite non noto"], da_definire: ["", "da definire"], scalo_tolto: ["r", "scalo tolto"] };
const ORD_VERD = { non_ce_la_fa: 0, stretto: 1, scalo_tolto: 2, limite_non_noto: 3, da_definire: 4, comodo: 5 };
const pianiNave = s => ((S.flotta && S.flotta.piani) || []).filter(p => p.nave === s).sort((a, b) => (ORD_VERD[a.verdetto] ?? 9) - (ORD_VERD[b.verdetto] ?? 9));
function rigaPiano(p, tocco) {
  const [c, t] = VERD[p.verdetto] || ["", p.verdetto];
  const porto = p.porto || (p.dopo_porto ? `dopo ${p.dopo_porto}` : "");
  return el("li", { class: tocco ? "tocca" : null, role: tocco ? "button" : null, tabindex: tocco ? "0" : null, onclick: tocco || null }, el("span", {}, titolo(p.descrizione || breve(p.richiesta)),
      el("small", {}, [`${breve(p.richiesta).replace(/^[A-Z]+-/, "")} · per ${porto}`, p.limite ? `limite ${dm(p.limite)}` : "", p.arrivo ? `arrivo ${dm(p.arrivo)}${p.reali ? " (offerta)" : ""}` : "",
        p.ordina_entro && ["stretto", "comodo"].includes(p.verdetto) ? `ordina entro ${dm(p.ordina_entro)}` : ""].filter(Boolean).join(" · "))),
    el("b", { class: c }, t));
}
const numRq = n => breve(n).replace(/^[A-Z]+-/, "");
const richiesteNave = s => ((S.flotta && S.flotta.richieste) || []).filter(r => r.nave === s);
const portoScalo = id => ((M.scali.find(c => c.id === id) || {}).s || {}).porto || "scalo";
// ultima scelta "Serve a bordo per" mandata dal telefono per ogni richiesta, se ancora da mostrare
function scelteServe(s) {
  const out = {};
  S.scelte.filter(x => x.tipo === "shpr_scalo" && (x.dati || {}).nave === s).forEach(x => { out[x.dati.richiesta] = x; });
  return Object.values(out).filter(x => inAttesa(x) || rifiutata(x));
}
function cardPiani(s) {
  const P = pianiNave(s), pend = scelteServe(s), pendRq = new Set(pend.map(x => x.dati.richiesta));
  const R = richiesteNave(s);
  const riga = x => { const d = x.dati, r = R.find(y => y.numero === d.richiesta) || {};
    const dove = d.scalo_id ? `per ${d.porto || portoScalo(d.scalo_id)}` : d.dopo_scalo_id ? `il prossimo dopo ${d.porto || portoScalo(d.dopo_scalo_id)}` : "scalo tolto";
    return el("li", {}, el("span", {}, titolo(r.descrizione || numRq(d.richiesta)), el("small", {}, `${numRq(d.richiesta)} · ${dove}` + (inAttesa(x) && (d.scalo_id || d.dopo_scalo_id) ? " · il PC calcola il verdetto" : "")),
        rifiutata(x) ? el("span", { class: "rifiuto" }, `Il PC non l'ha salvata: ${x.motivo || "motivo non indicato"}.`) : ""),
      rifiutata(x) ? el("b", { class: "r" }, "non salvata") : el("span", { class: "attesa-tag" }, "in attesa del PC")); };
  const vis = P.filter(p => !pendRq.has(p.richiesta));
  return el("div", { class: "card" }, el("small", {}, "Richieste per gli scali"),
    vis.length || pend.length ? el("ul", { class: "elenco" }, pend.map(riga), vis.slice(0, 10).map(p => rigaPiano(p, () => foglioServe(s, p.richiesta)))) : el("b", { style: { fontSize: "14px", fontWeight: 600 } }, "Nessuna richiesta con lo scalo segnato"),
    R.length ? el("div", { class: "az" }, el("button", { class: "btn piccolo", type: "button", onclick: () => foglioServe(s) }, "+ Segna una richiesta")) : "",
    vis.length ? el("small", { style: { marginTop: "6px" } }, "Tocca una riga per cambiare o togliere lo scalo.") : "");
}

// ---------- scelte dal telefono: il PC le applica (02/01/2027) ----------
async function mandaScelta(tipo, dati) {
  const { data, error } = await sb.from("telefono_scelte").insert({ tipo, dati }).select(COL_SCELTE).single();
  if (error) { alert("Non mandata: " + error.message); return false; }
  S.scelte.push(data); modello();
  return true;
}
const PRESA_NOME = { agenzia: "Agenzia", dogana: "Dogana", hub: "Hub", corriere: "Corriere", fornitore_porto: "Fornitore nel porto" };
const oraDi = t => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function rifiutiPresa(c) {
  const L = S.scelte.filter(x => x.tipo === "presa" && String((x.dati || {}).scalo_id) === String(c.id) && Date.now() - new Date(x.applicata_il || x.creato_il) < 864e5
    && (x.stato === "rifiutata" || (x.stato === "applicata" && /non salvate/.test(x.motivo || ""))));
  return L.map(x => el("div", { class: "rifiuto" }, `Conferma delle ${oraDi(x.creato_il)}: ` + (x.stato === "rifiutata" ? `il PC non l'ha salvata (${x.motivo || "motivo non indicato"}).` : `${x.motivo}.`)));
}
function foglioPresa(c) {
  const f = $("foglio"), chiudi = () => { f.hidden = true; f.replaceChildren(); };
  const chiave = x => x.s.id != null ? "i" + x.s.id : "p" + x.s.pratica;
  // prima quelle da fare (da confermare, non in tempo, pianificate), poi in attesa e coperte, in fondo quelle senza scalo deciso
  const rango = x => x.s.scalo.confermato ? ({ risk: 0, late: 0, nd: 1, att: 2, ok: 3 }[x.k] ?? 3) : 4;
  const L = c.its.filter(x => x.k !== "onb").sort((a, b) => rango(a) - rango(b));
  const sel = new Set(L.filter(x => x.s.scalo.confermato && ["risk", "nd", "late"].includes(x.k)).map(chiave));
  const ST = { ok: ["v", "coperta"], risk: ["a", "da confermare"], nd: ["", "pianificata"], late: ["r", "non in tempo"], att: ["", "in attesa del PC"] };
  const manda = async presa => {
    const scelti = L.filter(x => sel.has(chiave(x)));
    if (!scelti.length) return;
    const voci = [], visti = new Set();
    scelti.forEach(x => { const v = x.s.scalo.dal_po ? { pratica: x.s.scalo.dal_po } : { id: x.s.id, pratica: x.s.pratica };
      const k = v.pratica + "|" + (v.id ?? ""); if (!visti.has(k)) { visti.add(k); voci.push(v); } });
    f.querySelectorAll("button").forEach(b => { b.disabled = true; });
    if (await mandaScelta("presa", { nave: c.nave, scalo_id: c.id, porto: c.s.porto, presa, voci })) { chiudi(); vai(); }
    else f.querySelectorAll("button").forEach(b => { b.disabled = false; });
  };
  const disegna = () => {
    const scelti = L.filter(x => sel.has(chiave(x)));
    f.replaceChildren(el("div", { class: "sheet", role: "dialog", "aria-label": "In mano a chi", onclick: e => e.stopPropagation() },
      el("div", { class: "maniglia" }),
      el("div", { class: "sh-testa" }, el("h2", {}, "In mano a chi?"), el("button", { type: "button", onclick: chiudi }, "Annulla")),
      el("div", { class: "sh-rif", style: { "--c": `var(--${c.nave})` } }, el("i", { class: "pal" }), el("span", {}, `${c.s.porto} · ${nomeNave(c.nave)}`),
        el("small", {}, c.lim != null ? `limite consegne ${dm(limiteData(c))}` : "limite consegne non noto")),
      el("div", { class: "etich" }, `Consegne (${plur(scelti.length, "scelta", "scelte")})`),
      L.map(x => { const ok = x.s.scalo.confermato, k = chiave(x), [cl, t] = ok ? ST[x.k] || ["", ""] : ["", "scalo da decidere"];
        return el("button", { type: "button", class: "cons" + (sel.has(k) ? " on" : "") + (ok ? "" : " off"), disabled: !ok, "aria-pressed": sel.has(k) ? "true" : "false",
            onclick: () => { sel.has(k) ? sel.delete(k) : sel.add(k); disegna(); } },
          el("span", { class: "sc" }, sel.has(k) ? "✓" : ""), el("span", { class: "cn" }, [breve(x.s.pratica).replace(/^[A-Z]+-HQ/, ""), nomeBreve(x.s.fornitore)].filter(Boolean).join(" · ")),
          el("span", { class: "st " + cl }, t + (x.k === "ok" && x.s.presa_in_carico ? ` (${(PRESA_NOME[x.s.presa_in_carico] || "").toLowerCase()})` : "")),
          el("small", {}, !ok ? "lo scalo si decide in Procurement, sul PC" : [titolo(x.s.descrizione || ""), x.s.scalo.dal_po ? `la conferma va sul ${breve(x.s.scalo.dal_po).replace(/^[A-Z]+-HQ/, "")}` : ""].filter(Boolean).join(" · "))); }),
      el("div", { class: "etich" }, "La merce è in mano a"),
      el("div", { class: "scelte5" }, Object.entries(PRESA_NOME).map(([v, t]) => el("button", { class: "btn", type: "button", disabled: !scelti.length, onclick: () => manda(v) }, t))),
      scelti.some(x => x.s.presa_in_carico) ? el("button", { class: "verbo rosso", type: "button", onclick: () => manda(null) }, "Togli la conferma", el("small", {}, "torna pianificata")) : "",
      el("div", { class: "nota-sh" }, "Il PC la applica entro circa un minuto, se è acceso. Fino ad allora la consegna resta \"in attesa del PC\".")));
  };
  f.onclick = chiudi; f.hidden = false; disegna();
}
function foglioServe(s, numero) {
  const f = $("foglio"), chiudi = () => { f.hidden = true; f.replaceChildren(); };
  const R = richiesteNave(s).slice().sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
  const st = { rq: numero || null, scelta: null, cerca: "", libera: !numero };
  const scali = M.scali.filter(c => c.nave === s && !c.s.da_aggiornare && (c.ia == null || c.ia >= -1)).sort((x, y) => (x.ia ?? 9999) - (y.ia ?? 9999));
  const ultimo = scali[scali.length - 1];
  const lista = el("div", { class: "verbi" });
  const disegnaLista = () => {
    const q = norm(st.cerca), V = R.filter(r => !q || norm(r.descrizione).includes(q) || norm(r.numero).includes(q)).slice(0, 25);
    lista.replaceChildren(...(V.length ? V.map(r => el("button", { type: "button", class: "rq" + (st.rq === r.numero ? " on" : ""), onclick: () => { st.rq = r.numero; st.scelta = null; disegna(); } },
      el("b", {}, titolo(r.descrizione || numRq(r.numero))), el("span", { class: "p" }, numRq(r.numero)),
      el("small", {}, [r.data ? `del ${dm(r.data)}` : "", r.po ? `${plur(r.po, "PO già fatto", "PO già fatti")}` : "", r.scalo_id ? `ora per ${portoScalo(r.scalo_id)}` : r.dopo_scalo_id ? `ora il prossimo dopo ${portoScalo(r.dopo_scalo_id)}` : ""].filter(Boolean).join(" · ")))) : [el("small", {}, "Nessuna richiesta aperta con questo testo.")]));
  };
  const manda = async () => {
    const r = R.find(x => x.numero === st.rq), o = st.scelta;
    if (!r || !o) return;
    const b = f.querySelector(".aggiungi"); b.disabled = true;
    if (await mandaScelta("shpr_scalo", { nave: s, richiesta: r.numero, scalo_id: o.scalo_id || null, dopo_scalo_id: o.dopo_scalo_id || null, porto: o.porto || null })) { chiudi(); vai(); }
    else b.disabled = false;
  };
  const disegna = () => {
    const r = R.find(x => x.numero === st.rq);
    const opz = [...scali.map(c => ({ scalo_id: c.id, porto: c.s.porto, sotto: [c.s.eta ? `arrivo ${dm(c.s.eta)}` : "date non indicate", c.lim != null ? `limite ${dm(limiteData(c))}` : ""].filter(Boolean).join(" · ") })),
      ultimo ? { dopo_scalo_id: ultimo.id, porto: ultimo.s.porto, testo: `Il prossimo dopo ${ultimo.s.porto}`, sotto: "quando sarà impostato" } : null,
      r && (r.scalo_id || r.dopo_scalo_id) ? { togli: true, testo: "Togli lo scalo", sotto: "la richiesta torna senza scalo" } : null].filter(Boolean);
    const uguale = o => o && st.scelta && o.scalo_id === st.scelta.scalo_id && o.dopo_scalo_id === st.scelta.dopo_scalo_id && !!o.togli === !!st.scelta.togli;
    f.replaceChildren(el("div", { class: "sheet", role: "dialog", "aria-label": "Serve a bordo per", onclick: e => e.stopPropagation() },
      el("div", { class: "maniglia" }),
      el("div", { class: "sh-testa" }, el("h2", {}, "Serve a bordo per"), el("button", { type: "button", onclick: chiudi }, "Annulla")),
      st.libera && !r ? [el("div", { class: "etich" }, `Richiesta (${plur(R.length, "aperta", "aperte")})`),
        el("input", { class: "cerca-in", type: "search", placeholder: "Cerca per numero o descrizione", value: st.cerca, oninput: e => { st.cerca = e.target.value; disegnaLista(); } }), lista]
        : r ? el("div", { class: "sh-rif", style: { "--c": `var(--${s})` } }, el("i", { class: "pal" }), el("span", {}, titolo(r.descrizione || numRq(r.numero))),
          st.libera ? el("button", { type: "button", onclick: () => { st.rq = null; st.scelta = null; disegna(); } }, "Cambia") : "",
          el("small", {}, [numRq(r.numero), nomeNave(s), r.po ? plur(r.po, "PO già fatto", "PO già fatti") : ""].filter(Boolean).join(" · "))) : "",
      r ? [el("div", { class: "etich" }, "Scalo"),
        scali.length ? "" : el("small", {}, "Nessuno scalo impostato per questa nave: impostalo dal PC."),
        el("div", { class: "verbi" }, opz.map(o => el("button", { type: "button", class: "verbo" + (uguale(o) ? " on" : "") + (o.togli ? " rosso" : ""), onclick: () => { st.scelta = o; disegna(); } }, o.testo || o.porto, el("small", {}, o.sotto)))),
        st.scelta && !st.scelta.togli && r.po ? el("div", { class: "avv-po" }, `Questa richiesta ha già ${plur(r.po, "PO", "PO")}: quelli senza scalo deciso prendono ${st.scelta.scalo_id ? st.scelta.porto : "lo scalo scelto"}, come pianificato.`) : "",
        el("button", { class: "btn blu aggiungi", type: "button", disabled: !st.scelta, onclick: manda }, !st.scelta ? "Scegli lo scalo" : st.scelta.togli ? "Togli lo scalo" : st.scelta.scalo_id ? `Segna per ${st.scelta.porto}` : `Segna: il prossimo dopo ${st.scelta.porto}`)] : "",
      el("div", { class: "nota-sh" }, "Il PC la applica entro circa un minuto, se è acceso. Il verdetto (comodo, stretto, non ce la fa) lo calcola il PC con i tempi storici.")));
    if (st.libera && !r) disegnaLista();
  };
  f.onclick = chiudi; f.hidden = false; disegna();
}

function pagAzione(chiave) {
  const a = ((S.oggi && S.oggi.azioni) || []).find(x => x.chiave === chiave);
  if (!a) return mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Indietro"), el("div", { class: "card" }, "Questa voce non c'è più: il PC l'ha già tolta da Oggi."));
  const ctx = ctxAzione(a);
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Oggi"),
    el("h1", { class: "nome", style: { fontSize: "21px" } }, el("i", { class: "pal", style: { "--c": `var(--${a.nave})` } }), (a.pratiche || [])[0] ? `${breve(a.pratiche[0])}` : a.titolo),
    el("div", { class: "card" }, el("small", {}, (S.oggi && S.base && S.base.categorie[a.categoria]) || a.categoria), el("b", {}, a.titolo.replace(/^Scegliere l'offerta: \S+\s*/, "")),
      el("small", {}, [nomeNave(a.nave), a.dettaglio].filter(Boolean).join(" · ")), a.giorni ? el("small", {}, `ferma da ${a.giorni} giorni`) : "",
      a.critico ? el("small", { class: "r" }, a.critico) : ""),
    el("div", { class: "avviso" }, "Il confronto delle offerte e le bozze si fanno dal PC. Da qui segni cosa fare e quando."),
    el("div", { class: "verbi" }, ctx.verbi.map(v => el("button", { class: "verbo", onclick: () => apriPiu(ctx, v) }, v.testo, v.nota ? el("small", {}, v.nota) : ""))));
}

function pagCerca() {
  const inp = el("input", { class: "cerca-in", type: "search", placeholder: "Fornitore, agenzia, porto, nave, PO...", autocomplete: "off", value: sessionStorage.getItem("plancia.cerca") || "" });
  const ris = el("div", { class: "ris" });
  const fai = () => {
    const t = inp.value.trim(); sessionStorage.setItem("plancia.cerca", t);
    const k = norm(t);
    if (k.length < 2) { ris.replaceChildren(el("p", { class: "p" }, "Scrivi almeno due lettere. Cerca in Rubrica, navi, scali, consegne e voci di Oggi.")); return; }
    const C = (S.rubrica && S.rubrica.contatti) || [];
    const contatti = C.filter(c => [c.nome, c.contatto, c.citta, c.paese, ...(c.alias || [])].some(x => norm(x).includes(k))).slice(0, 25);
    const navi = naviAttive().filter(s => norm(M.navi[s].nome).includes(k) || norm(s) === k);
    const scali = M.scali.filter(c => !c.s.da_aggiornare && norm(c.s.porto).includes(k)).slice(0, 10);
    const cons = ((S.flotta && S.flotta.spedizioni) || []).filter(x => [x.pratica, x.fornitore, x.descrizione].some(y => norm(y).includes(k))).slice(0, 15);
    const az = ((S.oggi && S.oggi.azioni) || []).filter(a => [a.titolo, ...(a.pratiche || [])].some(y => norm(y).includes(k))).slice(0, 10);
    const g = (t2, L) => L.length ? [el("div", { class: "gruppo" }, t2), ...L] : [];
    const tutto = [
      ...g("Navi", navi.map(s => el("a", { href: `#/nave/${s}` }, el("b", {}, M.navi[s].nome), el("small", {}, M.navi[s].dove)))),
      ...g("Rubrica", contatti.map(c => el("a", { href: `#/contatto/${encodeURIComponent(c.chiave)}` }, el("b", {}, c.nome), el("small", {}, [c.tipo, c.contatto, c.citta, c.paese].filter(Boolean).join(" · "))))),
      ...g("Scali", scali.map(c => el("a", { href: `#/nave/${c.nave}` }, el("b", {}, `${c.s.porto} · ${nomeNave(c.nave)}`), el("small", {}, [c.s.eta ? `arrivo ${dm(c.s.eta)}` : "", c.daPortare ? `${c.daPortare} consegne` : ""].filter(Boolean).join(" · "))))),
      ...g("Da fare in Oggi", az.map(a => el("a", { href: `#/azione/${encodeURIComponent(a.chiave)}` }, el("b", {}, a.titolo), el("small", {}, [nomeNave(a.nave), a.dettaglio].filter(Boolean).join(" · "))))),
      ...g("Consegne", cons.map(x => el("a", { href: `#/nave/${x.nave}` }, el("b", {}, `${breve(x.pratica)} · ${x.fornitore || ""}`), el("small", {}, [nomeNave(x.nave), (x.descrizione || "").slice(0, 60), FASE[x.fase] || x.fase].filter(Boolean).join(" · "))))),
    ];
    ris.replaceChildren(...(tutto.length ? tutto : [el("p", { class: "p" }, `Niente per "${t}".`)]));
  };
  inp.addEventListener("input", fai);
  mostra(el("div", {}, el("div", { class: "data" }, el("span", {}, "Cerca"), fresco())), inp, ris);
  fai();
  if (!inp.value) inp.focus();
}
const FASE = { problema: "problema", ordinato: "ordinato", confermato: "confermato", pronto: "pronto dal fornitore", verso_hub: "verso l'hub", hub: "all'hub", verso_nave: "verso la nave", agenzia: "in agenzia", a_bordo: "a bordo", non_chiaro: "non chiaro" };

function pagContatto(chiave) {
  const c = ((S.rubrica && S.rubrica.contatti) || []).find(x => x.chiave === chiave);
  if (!c) return mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Indietro"), el("div", { class: "card" }, "Contatto non trovato in Rubrica."));
  const ctx = ctxContatto(c), sc = scaliDiAgenzia(c);
  // WhatsApp solo con il prefisso internazionale: senza, wa.me aprirebbe la chat di un altro numero
  const tel = c.telefono ? String(c.telefono).replace(/[^\d+]/g, "") : "";
  const waS = String(c.whatsapp || c.telefono || "").trim(), wa = /^(\+|00)/.test(waS) ? waS.replace(/^00/, "").replace(/\D/g, "") : "";
  const copia = async b => { const testo = [c.nome, c.contatto, c.telefono, c.email, [c.citta, c.paese].filter(Boolean).join(", ")].filter(Boolean).join("\n");
    try { await navigator.clipboard.writeText(testo); b.textContent = "Copiato"; } catch (e) { b.textContent = "Non copiato"; } setTimeout(() => { b.textContent = "Copia"; }, 1600); };
  const st = c.stat || {};
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Indietro"),
    el("div", {}, el("h1", { class: "nome", style: { fontSize: "23px" } }, c.nome),
      el("div", { class: "ruolo" }, [(sc.length ? "Agenzia" : { agenzia: "Agenzia", fornitore: "Fornitore", hub: "Hub" }[c.tipo] || c.tipo) + (c.citta ? " " + ad(titolo(c.citta)) : ""), c.contatto].filter(Boolean).join(" · ")),
      sc.length ? el("small", {}, sc.map(x => `${nomeNave(x.nave)} ${x.s.stato === "in_corso" ? "è lì" : "arriva il " + dm(x.s.eta)}`).join(" · ")) : ""),
    el("div", { class: "grandi2" },
      tel ? el("a", { class: "btn blu", href: `tel:${tel}` }, "Chiama") : el("button", { class: "btn", disabled: true }, "Nessun telefono"),
      wa.length >= 8 ? el("a", { class: "btn", href: `https://wa.me/${wa}`, target: "_blank", rel: "noopener" }, "WhatsApp") : el("button", { class: "btn", disabled: true, title: "serve il numero con il prefisso internazionale in Rubrica" }, "WhatsApp"),
      el("button", { class: "btn", onclick: e => copia(e.currentTarget) }, "Copia"),
      el("button", { class: "btn", onclick: () => apriPiu(ctx) }, "+ To-do")),
    el("div", { class: "card" },
      c.email ? el("div", { class: "campo" }, el("span", {}, "Email"), el("span", {}, c.email)) : el("div", { class: "campo" }, el("span", {}, "Email"), el("span", { class: "p" }, "non in Rubrica")),
      el("div", { class: "campo" }, el("span", {}, "Telefono"), el("span", {}, c.telefono || "non in Rubrica", c.telefono && !/^(\+|00)/.test(String(c.telefono).trim()) ? el("small", { class: "a" }, "senza prefisso internazionale: dall'Italia la chiamata può non partire") : "")),
      c.whatsapp && c.whatsapp !== c.telefono ? el("div", { class: "campo" }, el("span", {}, "WhatsApp"), el("span", {}, c.whatsapp)) : "",
      el("div", { class: "campo" }, el("span", {}, "Dove"), el("span", {}, [c.citta, c.paese].filter(Boolean).join(", ") || "n.d.")),
      st.offerte || st.po ? el("div", { class: "campo" }, el("span", {}, "Con noi"), el("span", {}, [st.offerte ? plur(st.offerte, "offerta", "offerte") : "", st.po ? `${st.po} PO` : "", st.risposta_giorni != null ? (st.risposta_giorni <= 1 ? "risponde in giornata" : `risponde in ${st.risposta_giorni} giorni`) : ""].filter(Boolean).join(", "))) : ""),
    sc.filter(x => x.daPortare).map(x => el("a", { class: "card riga2", href: `#/nave/${x.nave}` }, el("span", {}, `Consegne per ${x.s.porto}`, el("small", {}, `${nomeNave(x.nave)} · ${x.n.ok} coperte su ${x.daPortare}` + (x.lim != null ? ` · limite ${dm(limiteData(x))}` : ""))),
      el("b", { class: x.n.late ? "r" : x.n.ok < x.daPortare ? "a" : "v" }, `${x.n.ok}/${x.daPortare}`))));
}

function pagDaFare() {
  const az = (S.oggi && S.oggi.azioni) || [], cat = (S.base && S.base.categorie) || {};
  const ordine = Object.keys(cat);
  const gruppi = ordine.map(k => [cat[k], az.filter(a => a.categoria === k)]).filter(([, L]) => L.length);
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Oggi"),
    el("div", {}, el("div", { class: "data" }, el("span", {}, "Da fare in ufficio"), fresco()), el("h1", { class: "titolo", style: { fontSize: "24px" } }, `${az.length} voci`)),
    gruppi.map(([t, L]) => [el("div", { class: "gruppo" }, `${t} · ${L.length}`),
      el("div", { class: "ris" }, L.map(a => el("a", { href: `#/azione/${encodeURIComponent(a.chiave)}`, style: { boxShadow: `var(--ombra), inset 4px 0 0 var(--${a.nave})` } },
        el("b", {}, a.titolo.replace(/^Scegliere l'offerta: /, "")), el("small", { class: a.critico ? "r" : "" }, [nomeNave(a.nave), a.dettaglio, a.giorni ? `${a.giorni} gg` : "", a.critico || ""].filter(Boolean).join(" · ")))))]));
}

// festivi (31/12/2026): d'Italia e del paese in cui ogni nave si trova o arriva, come nell'agenda del PC
function festiviGiorno(d) {
  const F = (S.flotta && S.flotta.festivi) || { paesi: {}, navi: {} }, out = [];
  const it = ((F.paesi || {}).IT || {})[d];
  if (it) out.push({ testo: `Festivo in Italia: ${it}` });
  for (const nave of ORDINE) {
    const T = (F.navi || {})[nave] || [];
    const tr = T.find(x => x.dal && x.dal <= d && (x.al ? d <= x.al : x.stato === "in_corso" || d === x.dal))
      || T.filter(x => x.dal && x.dal > d).sort((a, b) => a.dal.localeCompare(b.dal))[0];
    const nm = tr && tr.iso !== "IT" ? ((F.paesi || {})[tr.iso] || {})[d] : null;
    if (nm) out.push({ nave, testo: `Festivo in ${tr.paese} (${tr.porto}): ${nm}` });
  }
  return out;
}
function pagAgenda() {
  const giorni = (S.oggi && S.oggi.agenda) || [];
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Oggi"), el("h1", { class: "titolo", style: { fontSize: "24px" } }, "Agenda"),
    giorni.map(g => g.voci.length || festiviGiorno(g.data).length ? [el("div", { class: "gruppo" }, capit(new Date(g.data + "T12:00:00").toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" }))),
      festiviGiorno(g.data).map(f => el("div", { class: "fest" }, f.nave ? el("i", { class: "pal", style: { "--c": `var(--${f.nave})`, marginRight: "6px" } }) : "", f.testo)),
      g.voci.length ? el("div", { class: "card" }, el("ul", { class: "elenco" }, g.voci.map(v => el("li", {}, el("span", {}, v.nave ? el("i", { class: "pal", style: { "--c": `var(--${v.nave})`, marginRight: "6px" } }) : "", v.titolo,
        v.dettaglio ? el("small", {}, v.dettaglio) : ""), el("span", { class: "p" }, v.ora || ""))))) : ""] : ""));
}


// ---------- email, offerte, certificati (collaudo F82, 30/12/2026) ----------
const dec = () => ((S.oggi && S.oggi.azioni) || []).filter(a => a.categoria === "decidere").sort((a, b) => (b.critico ? 1 : 0) - (a.critico ? 1 : 0) || (b.giorni || 0) - (a.giorni || 0));
const certiNave = s => {
  const F = S.flotta || {}, C = (F.certificati || []).filter(c => c.nave === s), W = (F.finestre || []).filter(w => w.nave === s);
  return { scaduti: C.filter(c => c.fascia === "scaduto").sort((a, b) => (a.scadenza || "").localeCompare(b.scadenza || "")), entro30: C.filter(c => c.fascia === "30").sort((a, b) => (a.scadenza || "").localeCompare(b.scadenza || "")),
    aperte: W.filter(w => w.aperta), siAprono: W.filter(w => !w.aperta), lista: (F.certificati_navi || []).find(x => x.nave === s) };
};
function righeNuove() {
  const P = S.posta || [], D = dec(), urg = D.filter(a => a.critico).length;
  let sc = 0, e30 = 0, ap = 0;
  naviAttive().forEach(s => { const c = certiNave(s); sc += c.scaduti.length; e30 += c.entro30.length; ap += c.aperte.length; });
  return [
    el("a", { class: "card riga2", href: "#/email" }, el("span", {}, "Email che aspettano te", el("small", {}, P.length ? P.slice(0, 2).map(m => (m.nome || m.da || "").split(" ")[0] + ": " + (m.cosa_chiede || m.oggetto || "").slice(0, 40)).join(" · ") : "nessuna")), el("b", { class: P.length ? "r" : "" }, P.length)),
    el("a", { class: "card riga2", href: "#/offerte" }, el("span", {}, "Offerte da scegliere", el("small", {}, D.length ? [urg ? `${urg} urgenti` : "", `${D.length - urg} con le offerte arrivate`].filter(Boolean).join(" · ") : "nessuna")), el("b", { class: urg ? "r" : "" }, D.length)),
    el("a", { class: "card riga2", href: "#/certificati" }, el("span", {}, "Certificati", el("small", {}, [`${sc} scaduti`, `${e30} entro 30 giorni`, ap ? plur(ap, "finestra aperta", "finestre aperte") : ""].filter(Boolean).join(" · "))), el("b", { class: sc ? "r" : "" }, sc)),
  ];
}
const copiaTesto = async (b, testo, ok) => { const prima = b.textContent;
  try { await navigator.clipboard.writeText(testo); b.textContent = ok || "Copiato"; } catch (e) { b.textContent = "Non copiato"; } setTimeout(() => { b.textContent = prima; }, 1800); };
async function nuovoTodo(riga) {
  const r = Object.assign({ id: "tel-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7), origine: "telefono", dispositivo: "telefono", quando: "ufficio", scadenza: giornoLav() }, riga);
  const { error } = await sb.from("todo").insert(r);
  if (error) { alert("Non salvato: " + error.message); return false; }
  S.todo.push(Object.assign({ fatto: false, creato_il: new Date().toISOString() }, r));
  return true;
}

function pagEmail() {
  const P = S.posta || [];
  const quando = m => m.ricevuta ? new Date(m.ricevuta).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "") : "";
  const carta = m => {
    const sc = m.scelte || [], st = { i: 0 };
    const testo = el("div", { class: "testo-r" });
    const pill = el("div", { class: "pp" });
    const disegna = () => {
      pill.replaceChildren(...(sc.length > 1 ? sc.map((x, i) => el("button", { type: "button", class: st.i === i ? "on" : "", onclick: () => { st.i = i; disegna(); } }, x.etichetta)) : []));
      const x = sc[st.i];
      testo.replaceChildren(x ? x.testo : "Nessuna risposta proposta: rispondi dall'email.", x && x.traduzione ? el("small", { class: "trad" }, "In italiano: " + x.traduzione) : "");
    };
    disegna();
    const fatto = el("button", { class: "btn piccolo", type: "button", onclick: async e => { const b = e.currentTarget; b.disabled = true;
      const { error } = await sb.from("posta_azioni").update({ stato: "fatta", dispositivo: "telefono", modificato_il: new Date().toISOString() }).eq("id", m.id);
      if (error) { b.disabled = false; alert("Non salvato: " + error.message); return; }
      S.posta = S.posta.filter(x => x.id !== m.id); vai(); } }, "Fatto");
    const alPC = el("button", { class: "btn piccolo", type: "button", onclick: async e => { const b = e.currentTarget; b.disabled = true;
      const ok = await nuovoTodo({ testo: `Rispondere a ${m.nome || m.da}: ${m.cosa_chiede || m.oggetto}`.slice(0, 1000), nave: m.nave || null, pratica: m.pratica || null,
        rif: { tipo: "email", chiave: m.id, titolo: `Email di ${m.nome || m.da}`, sotto: m.oggetto || "", link: "#/email" } });
      b.textContent = ok ? "In ufficio" : "Al PC"; if (!ok) b.disabled = false; } }, "Al PC");
    return el("div", { class: "card bordo", style: { "--c": m.nave ? `var(--${m.nave})` : "var(--inchiostro-3)" } },
      el("small", {}, [m.nome || m.da, nomeNave(m.nave) !== (m.nome || m.da) ? nomeNave(m.nave) : "", m.pratica, quando(m), m.diretta ? "a te" : "in copia"].filter(Boolean).join(" · ")),
      el("b", {}, m.cosa_chiede || m.oggetto),
      m.citazione ? el("div", { class: "cit" }, `"${m.citazione}"`) : "",
      pill, testo,
      el("div", { class: "az" },
        sc.length ? el("button", { class: "btn piccolo blu", type: "button", onclick: e => copiaTesto(e.currentTarget, (sc[st.i] || {}).testo || "", "Copiata") }, "Copia la risposta") : "",
        m.link ? el("a", { class: "btn piccolo", href: m.link, target: "_blank", rel: "noopener" }, "Apri l'email")
          : el("button", { class: "btn piccolo", type: "button", title: "Email della casella personale: cercala in Outlook con l'oggetto", onclick: e => copiaTesto(e.currentTarget, m.oggetto || "", "Oggetto copiato") }, "Copia l'oggetto")),
      el("div", { class: "az" }, fatto, alPC));
  };
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Oggi"),
    el("div", {}, el("div", { class: "data" }, el("span", {}, "Email"), el("span", { class: "fresco" }, "in tempo reale")),
      el("h1", { class: "titolo", style: { fontSize: "24px" } }, P.length ? plur(P.length, "email aspetta te", "email aspettano te") : "Nessuna email aspetta te")),
    P.map(carta),
    P.length ? el("p", { class: "p" }, "\"Copia la risposta\" mette il testo negli appunti; \"Apri l'email\" la apre in Outlook: rispondi, incolli e invii tu. \"Al PC\" la mette tra le cose da fare in ufficio, dove il pulsante apre la bozza in Outlook. L'email resta qui finché non premi Fatto o rispondi.") : "");
}

const soldi = (v, val) => v == null ? "" : `${val || ""} ${Number(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
const nomeBreve = f => titolo(String(f || "").replace(/\b(co\.?,?\s*ltd\.?|ltd\.?|s\.?r\.?l\.?|s\.?p\.?a\.?|limited|inc\.?)\b/gi, "").replace(/[,.\s]+$/, "").trim());
function pagOfferte() {
  const D = dec();
  const riga = a => { const c = a.confronto || {}, O = c.offerte || [];
    return el("a", { class: "card bordo", href: `#/offerta/${encodeURIComponent(a.chiave)}`, style: { "--c": `var(--${a.nave})` } },
      a.critico ? el("span", { class: "tag t-r" }, a.critico) : "",
      el("b", {}, `${titolo(c.descrizione || azTitolo(a))} · ${breve((a.pratiche || [])[0]).replace(/-SHPR-0*/, " ")}`),
      el("small", {}, [O.length ? (O.length === 1 ? `1 offerta: ${nomeBreve(O[0].fornitore)}, ${soldi(O[0].totale, O[0].valuta)}` : `${O.length} offerte, da ${soldi(Math.min(...O.map(o => o.eur || 1e12)), "€")}`) : plur(a.offerte || 0, "offerta", "offerte"),
        a.sopra_po ? `${plur(a.sopra_po, "riga", "righe")} sopra l'ultimo PO` : "", a.giorni ? `da ${plur(a.giorni, "giorno", "giorni")}` : ""].filter(Boolean).join(" · "))); };
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Oggi"),
    el("div", {}, el("div", { class: "data" }, el("span", {}, "Offerte"), fresco()), avvisoPC(),
      el("h1", { class: "titolo", style: { fontSize: "24px" } }, D.length ? plur(D.length, "richiesta da decidere", "richieste da decidere") : "Nessuna offerta da scegliere")),
    D.map(riga));
}
function pagOfferta(chiave) {
  const a = dec().find(x => x.chiave === chiave);
  if (!a) return mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Offerte"), el("div", { class: "card" }, "Questa richiesta non è più da decidere: il PC l'ha già tolta."));
  const c = a.confronto || {}, O = (c.offerte || []).slice().sort((x, y) => (x.eur ?? 1e12) - (y.eur ?? 1e12)), pr = (a.pratiche || [])[0];
  const minEur = O.length > 1 ? O[0].eur : null;
  const scegli = o => async e => { const b = e.currentTarget; b.disabled = true;
    const ok = await nuovoTodo({ testo: `Ordinare a ${nomeBreve(o.fornitore)}: ${titolo(c.descrizione || "")} (${breve(pr)})`.slice(0, 1000), nave: a.nave, pratica: pr, verbo: "scegli_offerta",
      rif: { tipo: "azione", chiave: a.chiave, titolo: `Richiesta ${breve(pr).replace(/^[A-Z]+-SHPR-0*/, "")} · ${nomeNave(a.nave)}`, sotto: `scelta: ${nomeBreve(o.fornitore)}, ${soldi(o.totale, o.valuta)}`, link: `#/offerta/${encodeURIComponent(a.chiave)}`, pratica: pr, link_pc: a.link } });
    b.textContent = ok ? "To-do creato" : b.textContent; if (!ok) b.disabled = false; };
  mostra(el("button", { class: "su", onclick: () => history.back() }, "‹ Offerte"),
    el("div", {}, el("div", { class: "data" }, el("span", {}, `${nomeNave(a.nave)} · ${breve(pr)}`), el("span", {}, a.giorni ? `da ${a.giorni} giorni` : "")),
      el("h1", { class: "titolo", style: { fontSize: "23px" } }, `${titolo(c.descrizione || "Offerte")}: ${O.length === 1 ? "1 offerta" : plur(O.length, "offerta", "offerte")}`)),
    el("div", { class: "card" },
      el("small", {}, [c.righe ? plur(c.righe, "riga", "righe") : "", c.consegna_richiesta ? `consegna richiesta ${dm(c.consegna_richiesta)}` : "", a.sopra_po ? `${plur(a.sopra_po, "riga", "righe")} sopra l'ultimo PO` : ""].filter(Boolean).join(" · ")),
      c.piano ? el("ul", { class: "elenco" }, rigaPiano(c.piano, () => foglioServe(a.nave, pr))) : /-SHPR-/.test(pr || "") && richiesteNave(a.nave).some(r => r.numero === pr)
        ? el("div", { class: "az" }, el("button", { class: "btn piccolo", type: "button", onclick: () => foglioServe(a.nave, pr) }, "Segna per quale scalo serve")) : "",
      O.length ? O.map((o, i) => el("div", { class: "off" },
        el("span", {}, el("b", {}, nomeBreve(o.fornitore)),
          el("small", {}, [o.quotate != null && o.righe ? `${o.quotate} su ${o.righe} righe` : "", o.tempo || "consegna non indicata", o.paese ? `da ${o.paese}` : "",
            o.porto && o.entro ? (o.margine != null && o.margine < 0 ? `non arriva per ${o.porto}` : `arriva per ${o.porto}`) : ""].filter(Boolean).join(" · ")),
          minEur != null && i === 0 ? el("span", { class: "tag t-v" }, "più economica") : ""),
        el("span", { class: "prezzo" }, soldi(o.totale, o.valuta), o.eur != null && o.valuta !== "EUR" ? el("small", {}, "≈ " + soldi(o.eur, "€")) : ""))) : el("small", {}, "Il confronto non è arrivato dal PC: guardalo in ufficio."),
      O.length ? el("div", { class: "az" }, O.map((o, i) => el("button", { class: "btn piccolo" + (i === 0 ? " blu" : ""), type: "button", onclick: scegli(o) }, `Scelgo ${nomeBreve(o.fornitore).split(" ")[0]}`))) : "",
      el("small", { style: { marginTop: "8px" } }, "Il tocco crea il to-do \"Ordinare a …\" in ufficio, collegato alla richiesta. L'ordine lo fai in InfoShip dal PC.")),
    el("div", { class: "grandi" }, el("button", { class: "btn", onclick: () => apriPiu(ctxAzione(a)) }, "Altro: + To-do")));
}

function pagCertificati(sel) {
  const navi = naviAttive().filter(s => s !== "VEGA" || certiNave(s).scaduti.length || certiNave(s).entro30.length);
  const vis = sel ? navi.filter(s => s === sel) : navi;
  const giorno = d => d ? `${dm(d)}${d.slice(0, 4) !== String(new Date().getFullYear()) ? "/" + d.slice(0, 4) : ""}` : "";
  const CHI = { service: "il service", comandante: "il comandante", acquisto: "Acquisto", ufficio: "l'ufficio", ispettore: "l'ispettore" };
  const piu = (s, nome, sotto) => el("button", { class: "mini", type: "button", onclick: () => apriPiu({ rif: { tipo: "certificato", chiave: `${s}|${nome}`, titolo: `${titolo(nome)} · ${nomeNave(s)}`, sotto, link: `#/certificati/${s}`, link_pc: `#/certificati/${s}` },
    nave: s, pratica: null, verbi: [{ v: "organizza_cert", testo: `Organizza: ${titolo(nome)}`, corto: "Organizza" }], quando: Q_BASE() }) }, "+ To-do");
  const voce = (s, x, cls) => el("div", { class: "cert" }, el("span", {}, titolo(x.nome), el("span", { class: "chi" }, [x.scadenza === oggiS() ? "oggi" : giorno(x.scadenza), x.chi ? `se ne occupa ${CHI[x.chi] || x.chi}` : "nessuno assegnato"].join(" · "))), piu(s, x.nome, `scade ${giorno(x.scadenza)}`));
  // finestre con le stesse date: una riga sola
  const gruppiF = L => { const G = {}; L.forEach(w => { const k = `${w.dal}|${w.al}|${w.aperta}`; (G[k] = G[k] || []).push(w); }); return Object.values(G); };
  const sigla = n => String(n || "").replace(/\(.*?\)/g, "").replace(/\b(certificate|international|or|national|of|for|the|statment|statement|compliance|cargo ship|form)\b/gi, "").replace(/\s+/g, " ").trim();
  const finestra = (s, L) => { const w = L[0], nomi = L.map(x => titolo(sigla(x.padre))).filter(Boolean);
    return el("div", { class: "cert" }, el("span", {}, el("span", { class: "tag " + (w.aperta ? "t-v" : "t-a") }, w.aperta ? "aperta" : "si apre"),
      nomi.slice(0, 2).join(", ") + (nomi.length > 2 ? ` e altri ${nomi.length - 2}` : ""), el("span", { class: "chi" }, `${w.tipo === "intermedia" ? "visita intermedia" : "visita annuale"} · ` + (w.aperta ? `si chiude il ${giorno(w.al)}` : `dal ${giorno(w.dal)} al ${giorno(w.al)}`))),
      piu(s, `${nomi[0] || "visita"}: ${w.tipo === "intermedia" ? "visita intermedia" : "visita annuale"}`, w.aperta ? `finestra fino al ${giorno(w.al)}` : `finestra dal ${giorno(w.dal)}`)); };
  const carta = s => { const c = certiNave(s), vecchia = c.lista && c.lista.fonte !== "doc_f01";
    const riass = [plur(c.scaduti.length, "scaduto", "scaduti"), `${c.entro30.length} entro 30 giorni`, c.aperte.length ? plur(gruppiF(c.aperte).length, "finestra aperta", "finestre aperte") : ""].filter(Boolean).join(" · ");
    if (!sel) return el("a", { class: "card bordo", href: `#/certificati/${s}`, style: { "--c": `var(--${s})` } }, el("b", {}, nomeNave(s)), el("small", { class: c.scaduti.length ? "r" : "" }, riass),
      vecchia ? el("small", { class: "a" }, "scadenziario vecchio, da rifare") : "");
    return el("div", { class: "card bordo", style: { "--c": `var(--${s})` } }, el("b", {}, nomeNave(s)), el("small", {}, riass + (c.lista && c.lista.data_lista ? ` · lista del ${dm(c.lista.data_lista)}` : "")),
      vecchia ? el("small", { class: "a" }, "Scadenziario vecchio: le date possono non essere aggiornate.") : "",
      c.scaduti.length ? [el("div", { class: "sez" }, "Scaduti"), c.scaduti.map(x => voce(s, x))] : "",
      c.entro30.length ? [el("div", { class: "sez" }, "Entro 30 giorni"), c.entro30.map(x => voce(s, x))] : "",
      c.aperte.length || c.siAprono.length ? [el("div", { class: "sez" }, "Finestre delle visite"), gruppiF(c.aperte).map(L => finestra(s, L)), gruppiF(c.siAprono).map(L => finestra(s, L))] : "");
  };
  mostra(el("button", { class: "su", onclick: () => history.back() }, sel ? "‹ Certificati" : "‹ Oggi"),
    el("div", {}, el("div", { class: "data" }, el("span", {}, "Certificati"), fresco()), avvisoPC(), el("h1", { class: "titolo", style: { fontSize: "24px" } }, sel ? "Certificati" : "Certificati per nave")),
    el("div", { class: "pp navi-pp" }, ["", ...navi].map(s => el("a", { class: "nv" + (sel === s ? " on" : ""), href: s ? `#/certificati/${s}` : "#/certificati" }, s ? el("i", { class: "pal", style: { "--c": `var(--${s})` } }) : "", s ? (s === "NOR" ? nomeNave(s) : s) : "Tutte"))),
    vis.map(carta));
}

// ---------- to-do ----------
function pagTodo() {
  const oggi = oggiS(), aperti = S.todo.filter(t => !t.fatto), fattiOra = S.todo.filter(t => t.fatto && t._qui);
  const aspetta = t => t.evento && !t.evento.arrivato_il && (!t.scadenza || t.scadenza > oggi);
  const ufficio = aperti.filter(t => t.quando === "ufficio" && !aspetta(t));
  const resto = aperti.filter(t => !ufficio.includes(t));
  const gruppi = [
    ["In ufficio", ufficio],
    ["Scaduti e di oggi", resto.filter(t => !aspetta(t) && t.scadenza && t.scadenza <= oggi)],
    ["Aspettano un evento", resto.filter(aspetta)],
    ["Prossimi giorni", resto.filter(t => !aspetta(t) && t.scadenza && t.scadenza > oggi)],
    ["Senza data", resto.filter(t => !aspetta(t) && !t.scadenza)],
  ];
  mostra(el("div", {}, el("div", { class: "data" }, el("span", {}, fmtGiorno()), el("span", { class: "fresco" }, "in tempo reale")), el("h1", { class: "titolo" }, "To-do")),
    gruppi.map(([t, L]) => L.length ? [el("div", { class: "gruppo" }, `${t} · ${L.length}`), L.slice(0, t === "Senza data" ? 30 : 80).map(rigaTodo)] : ""),
    fattiOra.length ? [el("div", { class: "gruppo" }, "Fatti adesso"), fattiOra.map(rigaTodo)] : "",
    aperti.length ? "" : el("div", { class: "card vuoto" }, "Nessun to-do aperto."));
}
function rigaTodo(t) {
  const oggi = oggiS(), r = t.rif;
  const scad = t.scadenza ? (t.scadenza < oggi ? el("span", { class: "scad r" }, `scaduto il ${dm(t.scadenza)}`) : t.scadenza === oggi ? el("span", { class: "scad a" }, "oggi") : el("span", { class: "scad p" }, dm(t.scadenza))) : "";
  const ev = t.evento && !t.evento.arrivato_il && (!t.scadenza || t.scadenza > oggi) ? el("span", { class: "ev" }, testoEvento(t)) : t.evento && t.evento.arrivato_il ? el("span", { class: "ev" }, t.evento.testo || "evento arrivato") : "";
  const chip = r ? el("a", { class: "rif", href: r.link || null, style: { "--c": `var(--${t.nave || "NOR"})` } }, el("i", { class: "pal" }), el("span", {}, r.titolo)) : t.nave ? el("span", { class: "rif", style: { "--c": `var(--${t.nave})` } }, el("i", { class: "pal" }), el("span", {}, nomeNave(t.nave))) : t.origine === "notiziario" ? el("span", { class: "rif" }, el("span", {}, "dal notiziario")) : "";
  const ck = el("button", { class: "ck", "aria-label": t.fatto ? "Fatto" : "Segna come fatto", disabled: t.fatto || !!t.ricorrenza, title: t.ricorrenza ? "to-do ricorrente: chiudilo dal PC" : null,
    onclick: async e => { e.currentTarget.disabled = true; await segnaFatto(t); } });
  return el("div", { class: "td" + (t.fatto ? " fatto" : "") + (t.priorita === "alta" ? " alta" : "") }, ck,
    el("button", { class: "tt", type: "button", disabled: t.fatto, onclick: () => azioniTodo(t) }, t.testo),
    el("span", { class: "sotto" }, chip, scad, ev, t.priorita === "alta" ? el("span", { class: "scad r" }, "priorità alta") : "", t.ricorrenza ? el("span", { class: "p" }, "ricorrente") : ""));
}
// azioni sul to-do (30/12/2026, come sul PC): rimanda, modifica, priorità alta, elimina. Outlook si allinea al giro dei to-do del PC.
async function salvaTodo(t, cambia) {
  const r = Object.assign({}, cambia, { modificato_il: new Date().toISOString(), dispositivo: "telefono" });
  const { error } = await sb.from("todo").update(r).eq("id", t.id);
  if (error) { alert("Non salvato: " + error.message); return false; }
  Object.assign(t, cambia, r);
  if (cambia.eliminato) S.todo = S.todo.filter(x => x.id !== t.id);
  return true;
}
function azioniTodo(t) {
  const f = $("foglio"), chiudi = () => { f.hidden = true; f.replaceChildren(); };
  const fatto = async cambia => { if (await salvaTodo(t, cambia)) { chiudi(); vai(); } };
  const etD = d => capit(new Date(d + "T12:00:00").toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" }));
  const lun = (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return isoL(d); })();
  const st = { modifica: false, nave: t.nave || null };
  const disegna = () => {
    let corpo;
    if (!st.modifica) {
      const cal = el("input", { type: "date", class: "giorno-in", min: piuGiorni(1), "aria-label": "Un giorno", onchange: e => { if (e.target.value) fatto({ scadenza: e.target.value }); } });
      corpo = [el("div", { class: "etich" }, "Rimanda"),
        el("div", { class: "pp" }, [["Domani", piuGiorni(1)], ["Dopodomani", piuGiorni(2)], ["Lunedì", lun], ["Fra una settimana", piuGiorni(7)]].map(([x, d]) =>
          el("button", { type: "button", onclick: () => fatto({ scadenza: d }) }, x, el("small", { class: "p" }, " " + etD(d)))),
          t.scadenza ? el("button", { type: "button", onclick: () => fatto({ scadenza: null }) }, "Senza data") : ""),
        el("div", { class: "etich" }, "Un giorno"), cal,
        el("div", { class: "etich" }, "Altro"),
        el("div", { class: "verbi" },
          el("button", { class: "verbo", type: "button", onclick: () => { st.modifica = true; disegna(); } }, "Modifica", el("small", {}, "testo e nave")),
          el("button", { class: "verbo", type: "button", onclick: () => fatto({ priorita: t.priorita === "alta" ? null : "alta" }) }, t.priorita === "alta" ? "Togli la priorità alta" : "Priorità alta"),
          el("button", { class: "verbo rosso", type: "button", onclick: () => { if (confirm("Eliminare questo to-do? Non viene segnato fatto." + (t.outlook_id ? " In Outlook la voce si chiude." : ""))) fatto({ eliminato: true }); } }, "Elimina", el("small", {}, "per quelli inutili o doppi")))];
    } else {
      const testo = el("textarea", { class: "libero", rows: 3 }); testo.value = t.testo;
      corpo = [el("div", { class: "etich" }, "Testo"), testo,
        el("div", { class: "etich" }, "Nave"),
        el("div", { class: "pp" }, [...naviAttive(), null].map(s2 => el("button", { type: "button", class: "nv" + (st.nave === s2 ? " on" : ""), onclick: () => { st.nave = s2; const v = testo.value; disegna(); f.querySelector(".libero").value = v; } },
          s2 ? el("i", { class: "pal", style: { "--c": `var(--${s2})` } }) : "", s2 ? (s2 === "NOR" ? nomeNave(s2) : s2) : "Nessuna nave"))),
        el("button", { class: "btn blu aggiungi", type: "button", onclick: () => { const v = f.querySelector(".libero").value.trim(); if (!v) return; fatto({ testo: v.slice(0, 1000), nave: st.nave }); } }, "Salva")];
    }
    f.replaceChildren(el("div", { class: "sheet", role: "dialog", "aria-label": "Azioni del to-do", onclick: e => e.stopPropagation() },
      el("div", { class: "maniglia" }),
      el("div", { class: "sh-testa" }, el("h2", {}, st.modifica ? "Modifica" : "To-do"), el("button", { type: "button", onclick: chiudi }, "Annulla")),
      el("div", { class: "sh-rif", style: { "--c": `var(--${t.nave || "NOR"})` } }, el("i", { class: "pal" }), el("span", {}, t.testo),
        el("small", {}, [t.scadenza ? `scadenza ${dm(t.scadenza)}` : "senza data", nomeNave(t.nave)].filter(Boolean).join(" · "))),
      corpo,
      el("div", { class: "nota-sh" }, t.outlook_id ? "Outlook To Do si aggiorna al prossimo giro del PC (ogni 15 minuti)" : "")));
  };
  f.onclick = chiudi; f.hidden = false; disegna();
}
function testoEvento(t) {
  const e = t.evento || {};
  if (e.etichetta) return e.etichetta;
  return { noon: "quando arriva il noon", offerta: "quando arriva un'altra offerta", ormeggio: "prima dell'ormeggio", arrivo: "all'arrivo", limite: "prima del limite" }[e.tipo] || "aspetta un evento";
}
async function segnaFatto(t) {
  const adesso = new Date().toISOString();
  const { error } = await sb.from("todo").update({ fatto: true, fatto_il: adesso, modificato_il: adesso, dispositivo: "telefono" }).eq("id", t.id);
  if (error) { alert("Non salvato: " + error.message); return vai(); }
  t.fatto = true; t.fatto_il = adesso; t._qui = true;
  vai();
}

// ---------- il "+": situazione, verbi pronti, quando legato agli eventi ----------
const Q_BASE = () => [
  { k: "ufficio", testo: "In ufficio", scadenza: giornoLav(), quando: "ufficio" },
  { k: "oggi", testo: "Oggi", scadenza: oggiS(), quando: "data" },
  { k: "domani", testo: "Domani", scadenza: piuGiorni(1), quando: "data" },
];
function ctxNave(n) {
  const c = n.call, ag = agenziaDi(c), verbi = [], quando = Q_BASE();
  if (n.noonOld || !n.q) verbi.push({ v: "chiedi_noon", testo: `Chiedi il noon a ${n.nome}`, corto: "Chiedi il noon" });
  if (c && c.daPortare) verbi.push({ v: "avvisa_agenzia", testo: `Avvisa l'agenzia di ${c.s.porto}`, corto: "Avvisa l'agenzia" });
  if (c && c.n.late && n.dopo) verbi.push({ v: "sposta_consegne", testo: `Sposta le consegne a ${n.dopo.s.porto}`, corto: `Sposta a ${n.dopo.s.porto}` });
  if (n.fwOl) verbi.push({ v: "chiedi_rob", testo: `Chiedi a ${n.nome} quando imbarca ${n.fwOl.gruppo === "fw" ? "acqua dolce" : "olio cilindri"}`, corto: "Messaggio alla nave" });
  if (!n.noonOld && n.q) verbi.push({ v: "chiedi_noon", testo: `Chiedi il noon a ${n.nome}`, corto: "Chiedi il noon" });
  if (c && !c.daPortare && ag) verbi.push({ v: "email_agenzia", testo: `Scrivi all'agenzia di ${c.s.porto}`, corto: "Scrivi all'agenzia" });
  if (c) {
    const etb = c.s.etb || c.s.eta;
    if (etb && gg(etb) > 0) quando.push({ k: "ormeggio", testo: `Prima dell'ormeggio, ${dm(piuGiorni(-1, etb.slice(0, 10)))}`, scadenza: piuGiorni(-1, etb.slice(0, 10)) < oggiS() ? oggiS() : piuGiorni(-1, etb.slice(0, 10)), quando: "evento", evento: { tipo: "ormeggio", scalo: c.id, etichetta: "il giorno prima dell'ormeggio" } });
  }
  quando.push({ k: "noon", testo: "Quando arriva il noon", scadenza: piuGiorni(3), quando: "evento", evento: { tipo: "noon", base: (n.q && n.q.data) || "", entro: piuGiorni(3), etichetta: "quando arriva il noon" } });
  return { rif: c ? { tipo: "scalo", chiave: String(c.id), titolo: `Scalo di ${c.s.porto} · ${n.nome}`, sotto: n.passo.t !== "v" ? n.passo.testo : (c.s.eta ? `arrivo ${dm(c.s.eta)}` : ""), link: `#/nave/${n.s}`, scalo: c.id }
                    : { tipo: "nave", chiave: n.s, titolo: n.nome, sotto: n.dove, link: `#/nave/${n.s}` },
    nave: n.s, pratica: null, verbi: dedup(verbi), quando };
}
function ctxAzione(a) {
  const nave = nomeNave(a.nave), pr = (a.pratiche || [])[0] || null, verbi = [], quando = Q_BASE();
  if (a.categoria === "decidere") {
    verbi.push({ v: "scegli_offerta", testo: "Scegli l'offerta", corto: "Scegli l'offerta" });
    verbi.push({ v: "chiedi_offerte", testo: "Chiedi altre offerte", corto: "Chiedi altre offerte" });
    verbi.push({ v: "chiedi_rob", testo: `Chiedi a ${nave} ROB e consumo`, corto: "Chiedi ROB e consumo" });
    quando.push({ k: "offerta", testo: "Quando arriva un'altra offerta", scadenza: piuGiorni(3), quando: "evento", evento: { tipo: "offerta", base: a.offerte || 0, entro: piuGiorni(3), etichetta: "quando arriva un'altra offerta" } });
  } else if (a.categoria === "sollecitare") verbi.push({ v: "sollecita", testo: "Sollecita i fornitori", corto: "Sollecita" });
  else if (a.categoria === "avviare") verbi.push({ v: "manda_rfq", testo: "Manda le RFQ", corto: "Manda le RFQ" });
  else if (a.categoria === "dn") verbi.push({ v: "chiedi_dn", testo: `Chiedi a ${nave} la ricezione a bordo`, corto: "Chiedi la ricezione" });
  else if (a.categoria === "po") verbi.push({ v: "chiedi_conferma", testo: "Chiedi la conferma del PO", corto: "Chiedi la conferma" });
  return { rif: { tipo: "azione", chiave: a.chiave, titolo: pr ? `Richiesta ${breve(pr).replace(/^[A-Z]+-SHPR-0*/, "")} · ${nave}` : `${a.titolo.slice(0, 40)} · ${nave}`,
    sotto: a.dettaglio || "", link: `#/azione/${encodeURIComponent(a.chiave)}`, pratica: pr, link_pc: a.link }, nave: a.nave, pratica: pr, verbi, quando };
}
function ctxContatto(c) {
  const verbi = [], quando = Q_BASE();
  const sc = scaliDiAgenzia(c).filter(x => x.daPortare || x.s.stato !== "fatto");     // anche se in Rubrica è segnato fornitore: conta lo scalo
  const x = sc.sort((p, q) => (p.ia ?? 999) - (q.ia ?? 999))[0];
  if (x) verbi.push({ v: "email_agenzia", testo: `Email all'agenzia: consegne per ${nomeNave(x.nave)}`, corto: "Email all'agenzia" });
  else verbi.push({ v: "email_contatto", testo: `Scrivi a ${c.nome}`, corto: "Scrivi" });
  if (c.telefono) verbi.push({ v: "chiama", testo: `Chiama ${c.contatto || c.nome}`, nota: c.telefono, corto: "Chiama" });
  if (x) {
    const lim = limiteData(x);
    if (lim && gg(lim) > 2) quando.push({ k: "limite", testo: `2 giorni prima del limite, ${dm(piuGiorni(-2, lim))}`, scadenza: piuGiorni(-2, lim), quando: "evento", evento: { tipo: "limite", scalo: x.id, etichetta: "2 giorni prima del limite di consegna" } });
    if (x.s.eta && gg(x.s.eta) > 0) quando.push({ k: "arrivo", testo: `All'arrivo a ${x.s.porto}`, scadenza: x.s.eta.slice(0, 10), quando: "evento", evento: { tipo: "arrivo", scalo: x.id, etichetta: `all'arrivo a ${x.s.porto}` } });
  }
  return { rif: { tipo: "contatto", chiave: c.chiave, titolo: `${c.nome}${c.citta ? ", " + c.citta : ""}${x ? " · " + nomeNave(x.nave) : ""}`,
    sotto: x ? [x.s.eta ? `arrivo ${dm(x.s.eta)}` : "", x.daPortare ? `${x.n.ok} consegne su ${x.daPortare} coperte` : ""].filter(Boolean).join(" · ") : [c.contatto, c.telefono].filter(Boolean).join(" · "),
    link: `#/contatto/${encodeURIComponent(c.chiave)}`, scalo: x ? x.id : null }, nave: x ? x.nave : null, pratica: null, verbi, quando };
}
const dedup = L => L.filter((x, i) => L.findIndex(y => y.v === x.v) === i);
function ctxPagina() {
  const h = location.hash;
  let m;
  if ((m = /^#\/nave\/(\w+)/.exec(h)) && M.navi[m[1]]) return ctxNave(M.navi[m[1]]);
  if ((m = /^#\/azione\/(.+)/.exec(h))) { const a = ((S.oggi && S.oggi.azioni) || []).find(x => x.chiave === decodeURIComponent(m[1])); if (a) return ctxAzione(a); }
  if ((m = /^#\/contatto\/(.+)/.exec(h))) { const c = ((S.rubrica && S.rubrica.contatti) || []).find(x => x.chiave === decodeURIComponent(m[1])); if (c) return ctxContatto(c); }
  return { rif: null, nave: null, pratica: null, verbi: [], quando: Q_BASE().concat([{ k: "senza", testo: "Senza data", scadenza: null, quando: "data" }]) };
}

function apriPiu(ctx, verboScelto) {
  ctx = ctx || ctxPagina();
  const st = { rif: ctx.rif, verbo: verboScelto || ctx.verbi[0] || null, libero: "", q: ctx.quando[0], nave: ctx.nave };
  // data esatta (Michele 30/12/2026): "Un giorno…" apre il calendario del telefono
  const giornoQ = { k: "giorno", testo: "Un giorno…", scadenza: null, quando: "data" };
  const f = $("foglio");
  const chiudi = () => { f.hidden = true; f.replaceChildren(); };
  const disegna = () => {
    const libero = el("textarea", { class: "libero", rows: 2, placeholder: ctx.verbi.length ? "Scrivi o detta un altro testo..." : "Cosa devi fare? Scrivi o detta", oninput: e => { st.libero = e.target.value; if (st.libero.trim()) { st.verbo = null; verbiBox.querySelectorAll(".verbo").forEach(b => b.classList.remove("on")); } } });
    libero.value = st.libero;
    const verbiBox = el("div", { class: "verbi" }, ctx.verbi.map(v => el("button", { class: "verbo" + (st.verbo === v ? " on" : ""), type: "button", onclick: () => { st.verbo = v; st.libero = ""; disegna(); } }, v.testo, v.nota ? el("small", {}, v.nota) : "")), libero);
    const ql = ctx.quando.filter(x => !x.evento).concat([giornoQ]), qe = ctx.quando.filter(x => x.evento);
    const calendario = st.q === giornoQ ? el("input", { type: "date", class: "giorno-in", min: piuGiorni(1), value: giornoQ.scadenza || "", "aria-label": "Giorno del to-do",
      onchange: e => { giornoQ.scadenza = e.target.value || null; giornoQ.testo = giornoQ.scadenza ? capit(new Date(giornoQ.scadenza + "T12:00:00").toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" })) : "Un giorno…"; disegna(); } }) : "";
    const pill = x => el("button", { type: "button", class: (x.evento ? "ev-p" : "") + (st.q === x ? " on" : ""), onclick: () => { st.q = x; disegna(); } }, x.testo);
    const navi = !ctx.rif ? el("div", { class: "pp" }, [...naviAttive(), null].map(s => el("button", { type: "button", class: "nv" + (st.nave === s ? " on" : ""), onclick: () => { st.nave = s; disegna(); } },
      s ? el("i", { class: "pal", style: { "--c": `var(--${s})` } }) : "", s ? (s === "NOR" ? nomeNave(s) : s) : "Nessuna nave"))) : "";
    const nota = st.q.quando === "ufficio" ? "sul PC compare in cima a Oggi, nel riquadro Dal telefono" : st.q.evento ? (st.q.evento.tipo === "noon" || st.q.evento.tipo === "offerta" ? `se non arriva entro il ${dm(st.q.evento.entro)}, ricompare comunque` : `se le date dello scalo cambiano, il giorno si sposta da solo`) : "nasce anche in Outlook To Do";
    const aggiungi = el("button", { class: "btn blu aggiungi", type: "button", onclick: async () => {
      const testo = (st.libero.trim() || (st.verbo && st.verbo.testo) || "").slice(0, 1000);
      if (!testo) { libero.focus(); return; }
      if (st.q === giornoQ && !giornoQ.scadenza) { const c = f.querySelector(".giorno-in"); if (c) c.focus(); return; }
      aggiungi.disabled = true; aggiungi.textContent = "Salvo...";
      const riga = { id: "tel-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7), testo, nave: st.nave || null, pratica: ctx.pratica || null,
        scadenza: st.q.scadenza || null, origine: "telefono", dispositivo: "telefono", rif: st.rif || null, verbo: st.libero.trim() ? null : (st.verbo && st.verbo.v) || null,
        quando: st.q.quando, evento: st.q.evento || null };
      const { error } = await sb.from("todo").insert(riga);
      if (error) { aggiungi.disabled = false; aggiungi.textContent = "Aggiungi"; alert("Non salvato: " + error.message); return; }
      S.todo.push(Object.assign({ fatto: false, creato_il: new Date().toISOString() }, riga));
      chiudi(); vai();
    } }, "Aggiungi");
    f.replaceChildren(el("div", { class: "sheet", role: "dialog", "aria-label": "Nuovo to-do", onclick: e => e.stopPropagation() },
      el("div", { class: "maniglia" }),
      el("div", { class: "sh-testa" }, el("h2", {}, "Nuovo to-do"), el("button", { type: "button", onclick: chiudi }, "Annulla")),
      st.rif ? el("div", { class: "sh-rif", style: { "--c": `var(--${ctx.nave || "NOR"})` } }, el("i", { class: "pal" }), el("span", {}, st.rif.titolo), el("small", {}, st.rif.sotto || ""),
        el("button", { type: "button", onclick: () => { st.rif = null; disegna(); } }, "togli")) : "",
      el("div", { class: "etich" }, "Cosa"), verbiBox,
      navi,
      el("div", { class: "etich" }, "Quando"), el("div", { class: "pp" }, ql.map(pill)), calendario, qe.length ? el("div", { class: "pp" }, qe.map(pill)) : "",
      aggiungi, el("div", { class: "nota-sh" }, nota)));
    if (!ctx.verbi.length && !st.libero) setTimeout(() => libero.focus(), 50);
  };
  f.onclick = chiudi;
  f.hidden = false;
  disegna();
}

// ---------- navigazione ----------
function vai() {
  const h = location.hash || "#/oggi";
  document.querySelectorAll(".tab a").forEach(a => a.classList.toggle("on", h.startsWith("#/" + a.dataset.t) || (a.dataset.t === "navi" && h.startsWith("#/nave/")) || (a.dataset.t === "cerca" && h.startsWith("#/contatto/"))));
  let m;
  if ((m = /^#\/nave\/(\w+)/.exec(h))) return pagNave(m[1]);
  if (h.startsWith("#/navi")) return pagNavi();
  if ((m = /^#\/azione\/(.+)/.exec(h))) return pagAzione(decodeURIComponent(m[1]));
  if ((m = /^#\/contatto\/(.+)/.exec(h))) return pagContatto(decodeURIComponent(m[1]));
  if (h.startsWith("#/cerca")) return pagCerca();
  if (h.startsWith("#/todo")) { if (ultimaPagina !== h) ricaricaTodo().then(() => { if (location.hash.startsWith("#/todo")) pagTodo(); }); return pagTodo(); }
  if (h.startsWith("#/agenda")) return pagAgenda();
  if (h.startsWith("#/dafare")) return pagDaFare();
  if (h.startsWith("#/email")) return pagEmail();
  if ((m = /^#\/offerta\/(.+)/.exec(h))) return pagOfferta(decodeURIComponent(m[1]));
  if (h.startsWith("#/offerte")) return pagOfferte();
  if ((m = /^#\/certificati(?:\/(\w+))?/.exec(h))) return pagCertificati(m[1] || "");
  return pagOggi();
}

// ---------- accesso ----------
function pagAccesso(msg) {
  $("tab").hidden = true;
  const em = el("input", { type: "email", placeholder: "Email", autocomplete: "username", inputmode: "email" });
  const pw = el("input", { type: "password", placeholder: "Password", autocomplete: "current-password" });
  const btn = el("button", { class: "btn blu", type: "submit" }, "Entra");
  const err = el("div", { class: "errore", hidden: !msg }, msg || "");
  mostra(el("form", { class: "accesso", onsubmit: async e => { e.preventDefault(); btn.disabled = true; btn.textContent = "Entro...";
      const { error } = await sb.auth.signInWithPassword({ email: em.value.trim(), password: pw.value });
      if (error) { btn.disabled = false; btn.textContent = "Entra"; err.hidden = false; err.textContent = /invalid/i.test(error.message) ? "Email o password non corrette." : "Accesso non riuscito: " + error.message; return; }
      avvio(); } },
    el("h1", { class: "titolo" }, "Plancia"), el("p", { class: "p" }, "Accesso riservato."), em, pw, btn, err));
}
async function esci() { await sb.auth.signOut(); location.hash = ""; pagAccesso(); }

async function avvio() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return pagAccesso();
  mostra(el("p", { class: "p" }, "Carico i dati..."));
  try { await caricaTutto(); }
  catch (e) { if (/JWT|401|permission/i.test(e.message || "")) return pagAccesso("Sessione scaduta: entra di nuovo."); return mostra(el("div", { class: "errore" }, "Dati non raggiungibili: " + (e.message || e)), el("button", { class: "btn", onclick: avvio }, "Riprova")); }
  $("tab").hidden = false;
  vai();
}
$("piu").addEventListener("click", () => apriPiu());
window.addEventListener("hashchange", () => { const f = $("foglio"); f.hidden = true; f.replaceChildren(); if (S.caricato) vai(); });
// dati freschi: ogni minuto con la pagina in vista, e subito tornando sulla pagina; mai con il "+" aperto o mentre si scrive in Cerca
async function rinfresca(dopo) {
  if (!S.caricato || document.visibilityState !== "visible" || !$("foglio").hidden || location.hash.startsWith("#/cerca") || Date.now() - S.caricato < dopo) return;
  try { await caricaTutto(); vai(); } catch (e) { /* resta quello che c'è */ }
}
document.addEventListener("visibilitychange", () => rinfresca(30000));
setInterval(() => rinfresca(55000), 60000);
avvio();
