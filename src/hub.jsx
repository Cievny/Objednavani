import { useEffect, useMemo, useState } from "react";
import { Btn, Callout, StatusChip, inputCls } from "./ui.jsx";
import { showToast } from "./toast.jsx";
import { DelaySms } from "./delaySms.jsx";
import { matchesQuery } from "./search.js";
import { plural } from "./staffUi.jsx";
import { CLINIC_KEYS } from "./hubData.js";
import { STAFF } from "./staffRoutes.js";
import { IconProbe, IconStethoscope } from "./hero.jsx";
import { fmtPhone } from "./printProgram.jsx";

// Úvodný prehľad správy (hub, v146): čo treba vybaviť, kto dnes príde, kam ďalej.
// Čísla pochádzajú z hubData.js; keď sa niečo nenačíta, píše sa to — nikdy nie „0“.

const IconScan = ({ className = "" }) => (
  <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
    <circle cx="30" cy="30" r="20" /><circle cx="30" cy="30" r="10" /><path d="M8 54h44M30 40v8M20 48h34a4 4 0 0 1 4 4v2" />
  </svg>
);
export const CLINIC = {
  usg: { name: "USG", full: "USG vyšetrenia", href: STAFF.usg, Icon: IconProbe },
  angio: { name: "Angiológia", full: "Angiologická ambulancia č. 1", href: STAFF.angio, Icon: IconStethoscope },
  ct: { name: "CT", full: "CT pracovisko", href: STAFF.ct, Icon: IconScan },
};
const STATUS_LABEL = { new: "Nová", confirmed: "Potvrdená", done: "Vykonaná", noshow: "Neprišiel", rejected: "Zrušená" };
const DOW = ["nedeľa", "pondelok", "utorok", "streda", "štvrtok", "piatok", "sobota"];
const asDate = (iso) => new Date(`${iso}T12:00:00`);
const dayLong = (iso) => { const d = asDate(iso); return `${DOW[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`; };
const dayShort = (iso) => { const d = asDate(iso); return `${DOW[d.getDay()].slice(0, 2)} ${d.getDate()}. ${d.getMonth() + 1}.`; };
const patients = (n) => `${n} ${plural(n, "pacient", "pacienti", "pacientov")}`;
const hhmm = (ts) => new Date(ts).toLocaleTimeString("sk-SK", { hour: "2-digit", minute: "2-digit" });
const mins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const waited = (iso) => { const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); const n = Math.max(0, Math.round((day(new Date()) - day(new Date(iso))) / 86400000)); return n === 0 ? "od dneška" : n === 1 ? "od včera" : `${n} ${plural(n, "deň", "dni", "dní")}`; };
const oldest = (rows) => rows.map((r) => r.createdAt).filter(Boolean).sort()[0];
const orderHref = (o) => `${CLINIC[o.clinic].href}/objednavky/${encodeURIComponent(o.id)}`;
const isOpen = (o) => o.status === "new" || o.status === "confirmed";

// ---------- navigácia na všetkých stránkach správy ----------
export function StaffNav({ current, counts, role, patientHref }) {
  const items = [
    { id: "hub", href: STAFF.hub, label: "Prehľad" },
    { id: "usg", href: STAFF.usg, label: "USG", n: counts.usg },
    { id: "angio", href: STAFF.angio, label: "Angiológia", n: counts.angio },
    { id: "ct", href: STAFF.ct, label: "CT", n: counts.ct },
    { id: "consult", href: STAFF.consult, label: "Konzultácie", n: counts.consult },
    ...(role === "lekar" ? [] : [{ id: "pay", href: STAFF.pay, label: "Platby" }]),
  ];
  // na telefóne posunúť lištu tak, aby bola aktuálna položka vidno
  useEffect(() => { document.querySelector('[data-testid="staff-nav"] [aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [current]);
  return (
    <nav aria-label="Správa" className="bg-white border-b border-line sticky top-0 z-20" data-testid="staff-nav">
      <div className="max-w-5xl mx-auto px-2 sm:px-4 flex gap-1 sm:gap-3 overflow-x-auto">
        {items.map((i) => (
          <a key={i.id} href={i.href} aria-current={current === i.id ? "page" : undefined} data-testid={`nav-${i.id}`}
            className={`shrink-0 whitespace-nowrap px-2 py-3 text-sm font-semibold border-b-2 transition-colors ${current === i.id ? "text-brand border-brand" : "text-muted border-transparent hover:text-ink"}`}>
            {i.label}
            {i.n > 0 && <span className="ml-1.5 inline-block min-w-5 text-center text-xs font-semibold bg-warn-soft text-warn border border-warn/30 rounded-full px-1.5" title="Čaká na vybavenie">{i.n}</span>}
          </a>
        ))}
        {patientHref && <a href={patientHref} className="shrink-0 whitespace-nowrap ml-auto px-2 py-3 text-sm font-semibold text-muted hover:text-ink">Stránka pre pacientov</a>}
      </div>
    </nav>
  );
}

// ---------- čo treba vybaviť ----------
// akútne = zaradené ako akútne, alebo pacient dostal pokyn „lekár ešte dnes"
const isUrgent = (c) => c.triage.category === "akutne" || c.triage.advice === "dnes";
function actionRows({ src, today, role }) {
  const d = (k) => src[k]?.data || [];
  const rows = [];
  const add = (r) => { if (r.n > 0) rows.push(r); };
  const canReply = role !== "sestra";
  const consults = d("consults");
  const urgent = consults.filter((c) => isUrgent(c) && c.status === "new");
  const failed = consults.filter((c) => c.status === "failed");
  const rest = consults.filter((c) => c.status === "new" && !isUrgent(c));
  const forUs = rest.filter((c) => c.triage.category === "ustav").length;
  const since = (list) => { const o = oldest(list); return o ? `najstaršia čaká ${waited(o)}` : ""; };
  const st = src.status?.data;

  add({ id: "consult-urgent", n: urgent.length, tone: "danger", title: plural(urgent.length, "konzultácia s možným akútnym stavom", "konzultácie s možným akútnym stavom", "konzultácií s možným akútnym stavom"), text: "Prečítajte ako prvé.", href: STAFF.consult, cta: canReply ? "Odpovedať" : "Pozrieť" });
  add({ id: "consult-failed", n: failed.length, tone: "danger", title: plural(failed.length, "odpoveď pacientovi sa neodoslala", "odpovede pacientom sa neodoslali", "odpovedí pacientom sa neodoslalo"), text: "Treba ju poslať znova.", href: STAFF.consult, cta: "Pozrieť" });
  if (st?.bank?.set && !st.bank.ok) rows.push({ id: "bank", n: "!", tone: "danger", title: "Banka neodpovedá — platby sa nepárujú samy", text: st.bank.advice || st.bank.detail || "", href: "#stav", local: "hub-status", cta: "Podrobnosti" });

  const paid = d("usg").filter((o) => o.status === "new" && o.date >= today && (o.paid || !(o.price > 0)));
  add({ id: "usg-paid", n: paid.length, tone: "warn", title: plural(paid.length, "zaplatené USG na potvrdenie", "zaplatené USG na potvrdenie", "zaplatených USG na potvrdenie"), text: since(paid), href: STAFF.usg, cta: "Potvrdiť" });
  const an = d("angio").filter((o) => o.status === "new" && o.date >= today);
  add({ id: "angio-new", n: an.length, tone: "warn", title: plural(an.length, "nová objednávka v angiologickej ambulancii", "nové objednávky v angiologickej ambulancii", "nových objednávok v angiologickej ambulancii"), text: since(an), href: `${STAFF.angio}/nove`, cta: "Potvrdiť" });
  const ct = d("ct").filter((o) => o.status === "new" && o.date >= today);
  add({ id: "ct-new", n: ct.length, tone: "warn", title: plural(ct.length, "nová žiadosť o CT", "nové žiadosti o CT", "nových žiadostí o CT"), text: since(ct), href: `${STAFF.ct}/nove`, cta: "Potvrdiť" });
  const wl = d("waitlist");
  add({ id: "ct-waitlist", n: wl.length, tone: "warn", title: plural(wl.length, "žiadosť o CT bez termínu", "žiadosti o CT bez termínu", "žiadostí o CT bez termínu"), text: since(wl), href: STAFF.ct, cta: "Prideliť termín" });
  const cb = d("callbacks");
  add({ id: "callbacks", n: cb.length, tone: "warn", title: plural(cb.length, "pacient prosí o zavolanie späť", "pacienti prosia o zavolanie späť", "pacientov prosí o zavolanie späť"), text: oldest(cb) ? `čaká ${waited(oldest(cb))}` : "", href: `${STAFF.angio}/volania`, cta: "Zavolať" });
  add({ id: "consults", n: rest.length, tone: "warn", title: plural(rest.length, "žiadosť o konzultáciu", "žiadosti o konzultáciu", "žiadostí o konzultáciu"), text: [forUs > 0 ? `${forUs} pre ústav` : "", since(rest)].filter(Boolean).join(" · "), href: STAFF.consult, cta: canReply ? "Odpovedať" : "Pozrieť" });
  CLINIC_KEYS.forEach((k) => {
    const past = d(k).filter((o) => o.date < today && isOpen(o));
    add({ id: `past-${k}`, n: past.length, tone: "soft", title: `${plural(past.length, "neuzavretý termín", "neuzavreté termíny", "neuzavretých termínov")} z minulých dní — ${CLINIC[k].name}`, text: "Označte, či pacient prišiel.", href: `${CLINIC[k].href}/neuzavrete`, cta: "Uzavrieť" });
  });
  const pay = d("adhoc");
  add({ id: "adhoc", n: pay.length, tone: "soft", title: plural(pay.length, "nezaplatená platba za výkon", "nezaplatené platby za výkon", "nezaplatených platieb za výkon"), text: since(pay), href: STAFF.pay, cta: "Pozrieť" });
  return rows;
}
const NUM = { danger: "bg-danger text-white", warn: "bg-warn-soft text-warn border border-warn/30", soft: "bg-soft text-ink border border-line" };

function Actions({ rows, loading, failed }) {
  return (
    <section aria-labelledby="hub-actions-h" data-testid="hub-actions">
      <h2 id="hub-actions-h" className="text-lg font-semibold text-brand-dark mb-2">Čaká na vybavenie</h2>
      {failed.length > 0 && <Callout tone="danger" role="alert" className="mb-2 font-semibold" data-testid="hub-load-error">⚠ Nenačítalo sa: {failed.join(", ")}. Zoznam nižšie nie je úplný.</Callout>}
      {rows.length === 0 ? (
        loading ? <p className="text-muted py-3" role="status">Načítavam…</p>
          : failed.length === 0 && <p className="bg-success-soft border border-success/40 text-success font-semibold rounded-xl px-4 py-3" data-testid="hub-all-done">✓ Všetko je vybavené, nič nečaká.</p>
      ) : (
        <ul className="bg-white border border-line rounded-xl divide-y divide-line overflow-hidden">
          {rows.map((r) => (
            <li key={r.id}>
              <a href={r.href} data-testid={`action-${r.id}`} onClick={r.local ? (e) => { e.preventDefault(); document.getElementById(r.local)?.scrollIntoView({ behavior: "smooth", block: "start" }); } : undefined}
                className="group flex items-center gap-3 px-3 sm:px-4 py-3 hover:bg-page focus-visible:bg-brand-soft transition-colors">
                <span className={`shrink-0 min-w-9 h-9 px-2 rounded-lg flex items-center justify-center text-base font-semibold ${NUM[r.tone]}`}>{r.n}</span>
                <span className="grow min-w-0 leading-snug">
                  <span className="block font-semibold text-ink">{r.title}</span>
                  {r.text && <span className="block text-sm text-muted">{r.text}</span>}
                </span>
                <span className="shrink-0 text-sm font-semibold text-brand group-hover:underline">{r.cta} ›</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- pracovisko dnes ----------
function ClinicCard({ k, src, slots, today, now, role }) {
  const { full, href, Icon } = CLINIC[k];
  const all = src?.data;
  const list = useMemo(() => all || [], [all]);
  const day = list.filter((o) => o.date === today);
  const open = day.filter(isOpen).sort((a, b) => a.time.localeCompare(b.time));
  const waiting = open.filter((o) => o.arrived).length;
  const settled = day.length - open.length;
  // „ďalší“ = prvý nevybavený, ktorého čas ešte celý neuplynul; inak prvý nevybavený
  const next = open.find((o) => mins(o.time) + o.durationMin > now) || open[0];
  const later = list.filter((o) => o.date > today && isOpen(o)).map((o) => o.date).sort()[0];
  const laterN = later ? list.filter((o) => o.date === later && isOpen(o)).length : 0;
  const unpaid = k === "usg" ? list.filter((o) => o.status === "new" && o.date >= today && !o.paid && o.price > 0).length : 0;
  const free = useMemo(() => {
    if (!slots?.data) return null;
    const taken = new Set();
    list.filter(isOpen).forEach((o) => { for (let t = mins(o.time); t < mins(o.time) + o.durationMin; t += 5) taken.add(`${o.date} ${t}`); });
    const days = Object.keys(slots.data).sort().map((d) => ({ d, t: slots.data[d].slice().sort().find((x) => !taken.has(`${d} ${mins(x)}`) && (d > today || mins(x) > now)) })).filter((x) => x.t);
    return { first: days[0], days: days.length };
  }, [slots, list, today, now]);
  const lekar = role === "lekar";

  return (
    <article className="bg-white border border-line rounded-xl p-4 flex flex-col gap-3" data-testid={`clinic-${k}`}>
      <div className="flex items-center gap-2.5">
        <span className="shrink-0 w-10 h-10 rounded-lg bg-brand-soft text-brand flex items-center justify-center"><Icon className="w-6 h-6" /></span>
        <h3 className="font-semibold text-brand-dark leading-tight"><a href={href} className="hover:underline">{full}</a></h3>
      </div>
      {!all ? (
        src?.error ? <p className="text-sm text-danger font-semibold grow" role="alert">Objednávky sa nenačítali.</p> : <p className="text-sm text-muted grow">Načítavam…</p>
      ) : (
        <div className="grow space-y-1 leading-snug">
          <p className="text-ink"><span className="text-3xl font-semibold text-brand mr-1.5">{day.length}</span>{lekar ? plural(day.length, "váš pacient dnes", "vaši pacienti dnes", "vašich pacientov dnes") : plural(day.length, "pacient dnes", "pacienti dnes", "pacientov dnes")}</p>
          {day.length > 0 && <p className="text-sm text-muted">{[waiting > 0 ? `${waiting} v čakárni` : "", open.length > 0 ? `${open.length} ${plural(open.length, "čaká", "čakajú", "čaká")} na vyšetrenie` : "", settled > 0 ? `${settled} ${plural(settled, "vybavený", "vybavení", "vybavených")}` : ""].filter(Boolean).join(" · ")}</p>}
          {next && <p className="text-sm">Ďalší: <b className="tabular-nums">{next.time}</b> <b className="font-semibold">{next.name}</b></p>}
          {open.length === 0 && later && <p className="text-sm text-muted">Najbližšie {dayShort(later)} — {patients(laterN)}</p>}
          {open.length === 0 && !later && <p className="text-sm text-muted">Nikto nie je objednaný.</p>}
          {unpaid > 0 && <p className="text-sm text-muted">{unpaid} čaká na platbu</p>}
          {!lekar && (slots?.error && !slots.data ? <p className="text-sm text-danger">Voľné termíny sa nenačítali.</p>
            : free && <p className="text-sm text-muted">{free.first ? <>Prvý voľný čas: {dayShort(free.first.d)} o {free.first.t}{free.days > 1 ? ` (voľno v ${free.days} dňoch)` : ""}</> : <>Žiadne voľné termíny. <a href={`${href}/kalendar`} className="text-brand font-semibold hover:underline">Otvoriť</a></>}</p>)}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Btn size="sm" href={href} data-testid={`open-${k}`}>Otvoriť</Btn>
        {!lekar && <Btn size="sm" variant="secondary" href={`${href}/kalendar`}>Kalendár</Btn>}
        <Btn size="sm" variant="secondary" href={`${href}/pridat`}>+ Pacient</Btn>
        {open.length > 0 && <DelaySms clinic={k} demoRows={day.map((o) => ({ phone: o.phone, status: o.status, notify: o.notify, requestedBy: k === "ct" ? o.requestedBy : "" }))} />}
      </div>
    </article>
  );
}

// ---------- pacienti ----------
const PatientRow = ({ o, showDate, showStatus }) => (
  <li>
    <a href={orderHref(o)} data-testid="hub-patient" className="flex items-start gap-3 px-3 sm:px-4 py-2.5 hover:bg-page transition-colors">
      <span className="shrink-0 w-14 tabular-nums font-semibold text-brand leading-snug">{showDate && <span className="block text-xs text-muted font-normal">{dayShort(o.date)}{o.date.slice(0, 4) !== String(new Date().getFullYear()) ? ` ${o.date.slice(0, 4)}` : ""}</span>}{o.time}</span>
      <span className="grow min-w-0 leading-snug">
        <span className="block font-semibold break-words">{o.name}</span>
        <span className="block text-sm text-muted line-clamp-1">{CLINIC[o.clinic].name} · {o.exam}</span>
        {showStatus && o.phone && <span className="block text-sm text-muted">{fmtPhone(o.phone)}</span>}
      </span>
      <span className="shrink-0 flex flex-col items-end gap-1">
        {o.arrived && isOpen(o) && !showStatus ? <span className="text-xs font-semibold bg-success-soft text-success px-2 py-0.5 rounded-full whitespace-nowrap">✓ v čakárni</span>
          : (showStatus || o.status !== "confirmed") && <StatusChip status={o.status} label={STATUS_LABEL[o.status] || o.status} />}
      </span>
    </a>
  </li>
);

function Search({ loadAll, today }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState(null); // { q, rows } | { q, error }
  const query = q.trim();
  useEffect(() => {
    if (query.length < 2) { setRes(null); return undefined; }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const all = await loadAll();
        const rows = all.filter((o) => matchesQuery(query, [o.name, o.id, o.vs, o.email], o.phone))
          .sort((a, b) => (isOpen(b) && b.date >= today) - (isOpen(a) && a.date >= today) || b.date.localeCompare(a.date));
        if (alive) setRes({ q: query, rows });
      } catch (e) { if (alive) setRes({ q: query, error: e?.message || String(e) }); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [query, loadAll, today]);
  return (
    <div className="w-full sm:w-80" role="search">
      <label htmlFor="hub-search" className="sr-only">Nájsť pacienta vo všetkých ambulanciách</label>
      <input id="hub-search" type="search" className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Nájsť pacienta — meno alebo telefón" autoComplete="off" data-testid="hub-search" />
      {res && (
        <div className="mt-2 bg-white border border-brand/40 rounded-xl overflow-hidden" data-testid="hub-search-results" role="status">
          {res.error ? <p className="px-4 py-3 text-sm text-danger font-semibold">Hľadanie sa nepodarilo: {res.error}</p>
            : res.rows.length === 0 ? <p className="px-4 py-3 text-sm text-muted">Nikoho sme nenašli.</p>
              : <ul className="divide-y divide-line max-h-96 overflow-y-auto">{res.rows.slice(0, 20).map((o) => <PatientRow key={o.clinic + o.id} o={o} showDate showStatus />)}</ul>}
          {res.rows?.length > 20 && <p className="px-4 py-2 text-xs text-muted border-t border-line">Zobrazených prvých 20 z {res.rows.length} — spresnite hľadanie.</p>}
        </div>
      )}
    </div>
  );
}

// ---------- stav systému (superadmin) ----------
function SystemStatus({ s }) {
  if (!s) return null;
  const st = s.data;
  if (st?.notInstalled) return <p className="text-sm text-muted" id="hub-status">Stav systému (banka, e-maily) sa tu ukáže po spustení skriptu audit-vlna11-001.sql v databáze.</p>;
  if (!st && !s.error) return null;
  const when = (ts) => (ts ? new Date(ts).toLocaleString("sk-SK", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "nikdy");
  const rows = !st ? [] : [
    { ok: st.bank?.ok, name: "Banka (Fio)", text: !st.bank?.set ? "Token nie je nastavený — platby treba potvrdzovať ručne." : st.bank.ok ? `Platby sa párujú samy. Naposledy ${when(st.bank.last_ok)}.` : `Posledná odpoveď banky: ${when(st.bank.last_ok)}. ${st.bank.advice || st.bank.detail || ""}` },
    { ok: st.payments_to_check === 0, name: "Platby na preverenie", text: st.payments_to_check === 0 ? "Žiadne." : `${st.payments_to_check} za posledných 7 dní — podrobnosti máte v e-maile.` },
    { ok: st.mail?.set && st.mail?.sms_set && st.mail?.ok, name: "E-maily a SMS", text: !st.mail?.set || !st.mail?.sms_set ? "Chýba kľúč pre odosielanie." : st.mail.ok ? "Odchádzajú bez chýb." : `Chyba ${when(st.mail.last_fail)}: ${st.mail.detail || ""}` },
    { ok: st.jobs?.ok, name: "Automatické úlohy", text: st.jobs?.ok ? "Bežia." : `Za posledných 24 h zlyhalo: ${(st.jobs?.failed || 0) + (st.jobs?.caught || 0)}.` },
    { ok: st.mfa_enforced, soft: true, name: "Povinný druhý faktor", text: st.mfa_enforced ? "Zapnutý v databáze." : "V databáze zatiaľ nie je vynútený." },
  ];
  return (
    <section id="hub-status" className="scroll-mt-20" aria-labelledby="hub-status-h" data-testid="hub-status">
      <h2 id="hub-status-h" className="text-lg font-semibold text-brand-dark mb-2">Stav systému</h2>
      {s.error && <p className="text-sm text-danger font-semibold" role="alert">Stav sa nepodarilo načítať ({s.error}).</p>}
      {rows.length > 0 && (
        <ul className="bg-white border border-line rounded-xl divide-y divide-line">
          {rows.map((r) => (
            <li key={r.name} className="flex gap-3 px-3 sm:px-4 py-2.5 leading-snug">
              <span className={`shrink-0 font-semibold ${r.ok ? "text-success" : r.soft ? "text-warn" : "text-danger"}`}>{r.ok ? "✓" : "⚠"}<span className="sr-only">{r.ok ? " v poriadku" : " pozor"}</span></span>
              <span className="min-w-0"><b className="font-semibold">{r.name}</b> <span className="text-sm text-muted break-words">{r.text}</span></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- verejné stránky s kopírovaním odkazu ----------
// Žijú v pacientskej verzii — zo správy (/sprava/) o úroveň vyššie.
const publicBase = () => `${window.location.origin}${window.location.pathname.replace(/sprava\/?$/, "")}`;
function PublicPages() {
  const base = publicBase();
  const pub = [
    { url: `${base}#/`, title: "USG objednávanie", desc: "pacienti — platené USG vyšetrenia" },
    { url: `${base}#/angio1`, title: "Angiologická ambulancia — objednanie", desc: "pacienti — bez poplatku" },
    { url: `${base}zachrannohu/`, title: "Zachráň nohu", desc: "informačná stránka, samotest, Zavolajte mi späť" },
    { url: `${base}konzultacia/`, title: "Konzultácia — dotazník z Instagramu", desc: "bez termínu: iniciály, rok narodenia, ťažkosti" },
    { url: `${base}#/ct-lekar`, title: "CT pre lekárov NÚSCH", desc: "žiadosti o CT termín, spoločné heslo" },
    { url: `${base}#/som-tu`, title: "Som tu — príchod do čakárne", desc: "QR kód na stojane v čakárni" },
    { url: `${base}#/podmienky`, title: "Podmienky online objednávania", desc: "právne texty" },
    { url: `${base}#/osobne-udaje`, title: "Ochrana osobných údajov", desc: "právne texty" },
  ];
  const copy = async (url) => {
    try { await navigator.clipboard.writeText(url); showToast("Odkaz skopírovaný"); }
    catch { showToast("Odkaz sa nepodarilo skopírovať", "err"); }
  };
  return (
    <details className="group rounded-xl border border-line bg-white">
      <summary className="cursor-pointer select-none list-none px-4 py-3 text-sm font-semibold text-brand flex items-center gap-2" data-testid="hub-public-toggle">
        <span className="inline-block transition-transform group-open:rotate-90" aria-hidden="true">▸</span> Odkazy pre pacientov a lekárov ({pub.length})
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {pub.map((p) => (
          <li key={p.title} className="flex items-center gap-3 px-4 py-2" data-testid="hub-public">
            <div className="min-w-0 flex-1">
              <a href={p.url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-brand hover:underline">{p.title} ↗</a>
              <span className="block text-xs text-muted truncate">{p.desc} · {p.url.replace(/^https?:\/\//, "")}</span>
            </div>
            <button type="button" onClick={() => copy(p.url)} title="Kopírovať odkaz" aria-label={`Kopírovať odkaz: ${p.title}`}
              className="shrink-0 text-xs bg-soft hover:bg-line text-ink font-semibold px-2.5 py-1.5 rounded-lg">📋 Kopírovať</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

const toolsFor = (role) => [
  { href: STAFF.pay, label: "Platba za iný výkon (QR)", roles: ["superadmin", "sestra"] },
  { href: `${STAFF.usg}/faktury`, label: "Faktúry", roles: ["superadmin"] },
  { href: `${STAFF.usg}/statistika`, label: "Štatistika USG", roles: ["superadmin", "lekar"] },
  { href: `${STAFF.ct}/nastavenia`, label: "Heslo pre CT lekárov", roles: ["superadmin", "sestra"] },
  { href: `${STAFF.usg}/nastavenia`, label: "Nastavenia USG a denný program e-mailom", roles: ["superadmin"] },
  { href: `${STAFF.usg}/pouzivatelia`, label: "Používatelia", roles: ["superadmin"] },
].filter((t) => t.roles.includes(role));

const SOURCE = { usg: "USG", angio: "angiológia", ct: "CT", callbacks: "spätné volania", waitlist: "CT bez termínu", consults: "konzultácie", adhoc: "platby za výkon" };

export default function Hub({ hub, role = "superadmin", doctorName = "" }) {
  const { src, today, busy, reload, loadAll } = hub;
  const [now, setNow] = useState(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
  useEffect(() => { const iv = setInterval(() => { const d = new Date(); setNow(d.getHours() * 60 + d.getMinutes()); }, 30000); return () => clearInterval(iv); }, []);

  const failed = Object.keys(SOURCE).filter((k) => src[k]?.error).map((k) => SOURCE[k]);
  const loading = Object.keys(SOURCE).some((k) => !(role === "lekar" && (k === "waitlist" || k === "adhoc")) && !src[k]);
  const rows = actionRows({ src, today, role });
  const last = Math.max(0, ...Object.values(src).map((s) => s.at || 0));

  // zoznam pacientov: dnešok; keď dnes nikto nie je, najbližší deň s pacientmi
  const everyone = CLINIC_KEYS.flatMap((k) => src[k]?.data || []);
  const byTime = (a, b) => a.time.localeCompare(b.time);
  const todays = everyone.filter((o) => o.date === today).sort((a, b) => isOpen(b) - isOpen(a) || byTime(a, b));
  const nextDay = everyone.filter((o) => o.date > today && isOpen(o)).map((o) => o.date).sort()[0];
  const listDay = todays.length > 0 ? today : nextDay;
  const list = listDay === today ? todays : everyone.filter((o) => o.date === listDay && isOpen(o)).sort(byTime);
  const ordersReady = CLINIC_KEYS.every((k) => src[k]?.data);
  const h = Math.floor(now / 60);

  return (
    <div className="space-y-6" data-testid="hub">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-2xl font-semibold text-brand-dark leading-tight">{h < 10 ? "Dobré ráno" : h < 18 ? "Dobrý deň" : "Dobrý večer"}{doctorName ? `, ${doctorName}` : ""}</h1>
          <p className="text-muted">{dayLong(today)}
            <button type="button" onClick={reload} disabled={busy} className="ml-3 text-sm font-semibold text-brand hover:underline disabled:opacity-60" data-testid="hub-reload">{busy ? "obnovujem…" : "↻ Obnoviť"}</button>
            {last > 0 && <span className="ml-2 text-xs">stav z {hhmm(last)}</span>}
          </p>
        </div>
        <Search loadAll={loadAll} today={today} />
      </div>

      <Actions rows={rows} loading={loading} failed={failed} />

      <section aria-labelledby="hub-today-h">
        <h2 id="hub-today-h" className="text-lg font-semibold text-brand-dark mb-2">Pracoviská dnes</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {CLINIC_KEYS.map((k) => <ClinicCard key={k} k={k} src={src[k]} slots={src[`slots_${k}`]} today={today} now={now} role={role} />)}
        </div>
      </section>

      {ordersReady && (
        <section aria-labelledby="hub-list-h" data-testid="hub-patients">
          <h2 id="hub-list-h" className="text-lg font-semibold text-brand-dark mb-2">{!listDay || listDay === today ? "Dnešní pacienti" : `Najbližší pacienti — ${dayLong(listDay)}`}</h2>
          {list.length === 0 ? <p className="text-muted">Nikto nie je objednaný.</p>
            : <ul className="bg-white border border-line rounded-xl divide-y divide-line overflow-hidden">{list.map((o) => <PatientRow key={o.clinic + o.id} o={o} />)}</ul>}
        </section>
      )}

      <section aria-labelledby="hub-tools-h">
        <h2 id="hub-tools-h" className="text-lg font-semibold text-brand-dark mb-2">Ďalšie</h2>
        {toolsFor(role).length > 0 && (
          <ul className="flex flex-wrap gap-2 mb-3" data-testid="hub-tools">
            {toolsFor(role).map((t) => <li key={t.label}><Btn size="sm" variant="secondary" href={t.href}>{t.label}</Btn></li>)}
          </ul>
        )}
        <PublicPages />
      </section>

      {role === "superadmin" && <SystemStatus s={src.status} />}
    </div>
  );
}
