import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabaseClient.js";
import { inputCls, labelCls, Btn, Callout } from "./ui.jsx";
import { useMsg } from "./toast.jsx";

// Denný program e-mailom (denny-program-001) — USG, angio, CT.
// Každé ráno odíde na nastavené adresy (sestry) zoznam pacientov objednaných na ten deň.
// Adresy, čas a to, či ide aj poznámka (zdravotný údaj), nastavuje len superadmin;
// e-mail skladá a posiela databáza (pravidelná úloha), stránka len ukladá nastavenie.
// Demo režim (bez databázy): nastavenie v prehliadači, nič sa neodosiela.

const NEED_SQL = "Denný program e-mailom ešte nie je zapnutý v databáze — spustite supabase/denny-program-001.sql.";
const DEMO_KEY = "dayMail_v1";
const CLINICS = ["usg", "angio", "ct"];
const EMPTY = { recipients: "", time: "06:30", withNotes: false, updatedAt: null, updatedBy: "", last: [] };
const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;

// „a@b.sk; C@d.sk" → { list: [...], bad: "prvá neplatná adresa" }
export function parseRecipients(text) {
  const list = [];
  for (const a of String(text || "").toLowerCase().split(/[,;\s]+/).filter(Boolean)) {
    if (a.length > 254 || !EMAIL_RE.test(a)) return { list, bad: a };
    if (!list.includes(a)) list.push(a);
  }
  return { list, bad: "" };
}

const demoLoad = () => { try { return JSON.parse(localStorage.getItem(DEMO_KEY) || "{}"); } catch { return {}; } };
const demoState = () => {
  const m = demoLoad();
  return { mailReady: true, alertTo: 0, demo: true, clinics: Object.fromEntries(CLINICS.map((c) => [c, { ...EMPTY, ...(m[c] || {}) }])) };
};
const fromDb = (d) => ({
  mailReady: Boolean(d?.mailReady), alertTo: Number(d?.alertTo || 0), demo: false,
  clinics: Object.fromEntries(CLINICS.map((c) => {
    const x = d?.clinics?.[c] || {};
    return [c, {
      recipients: x.recipients || "", time: x.time || "06:30", withNotes: Boolean(x.withNotes), updatedAt: x.updatedAt || null, updatedBy: x.updatedBy || "",
      last: (x.last || []).map((l) => ({ day: l.day, sentAt: l.sentAt, patients: l.patients || 0, recipients: l.recipients || 0, status: l.status, error: l.error || "" })),
    }];
  })),
});
const rpcErr = (error) => { const e = new Error(error.code === "PGRST202" ? NEED_SQL : error.message); e.needsSql = error.code === "PGRST202"; return e; };

export const dayMailApi = {
  async get() {
    if (!supabase) return demoState();
    const { data, error } = await supabase.rpc("day_mail_get");
    if (error) throw rpcErr(error);
    return fromDb(data);
  },
  async save(clinic, { recipients, time, withNotes }) {
    if (!supabase) {
      const m = demoLoad();
      m[clinic] = { recipients: parseRecipients(recipients).list.join(", "), time, withNotes: Boolean(withNotes), updatedAt: new Date().toISOString(), updatedBy: "demo" };
      localStorage.setItem(DEMO_KEY, JSON.stringify(m));
      return demoState();
    }
    const { data, error } = await supabase.rpc("day_mail_save", { p_clinic: clinic, p_recipients: recipients, p_time: time, p_with_notes: Boolean(withNotes) });
    if (error) throw rpcErr(error);
    return fromDb(data);
  },
  async test(clinic) {
    if (!supabase) return { recipients: parseRecipients(demoLoad()[clinic]?.recipients).list.length, patients: 0, demo: true };
    const { data, error } = await supabase.rpc("day_mail_test", { p_clinic: clinic });
    if (error) throw rpcErr(error);
    return { recipients: data?.recipients || 0, patients: data?.patients || 0, demo: false };
  },
};

const fmtDay = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().map(Number).join(". ") : "");
const fmtTime = (iso) => { try { return new Date(iso).toLocaleTimeString("sk-SK", { hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
const plural = (n) => (n === 1 ? "pacient" : n >= 2 && n <= 4 ? "pacienti" : "pacientov");
const STATUS = {
  sent: { text: "odoslané", cls: "text-success" },
  sending: { text: "odosiela sa", cls: "text-muted" },
  empty: { text: "bez pacientov — nič sa neposlalo", cls: "text-muted" },
  failed: { text: "NEODOSLANÉ", cls: "text-danger font-semibold" },
};

export function DayMailSettings({ clinic }) {
  const [state, setState] = useState(null); // null = načítava sa
  const [loadErr, setLoadErr] = useState("");
  const [f, setF] = useState({ recipients: "", time: "06:30", withNotes: false });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useMsg();

  const apply = useCallback((s) => {
    setState(s);
    const c = s.clinics[clinic] || EMPTY;
    setF({ recipients: c.recipients, time: c.time, withNotes: c.withNotes });
  }, [clinic]);

  useEffect(() => {
    let on = true;
    dayMailApi.get().then((s) => { if (on) apply(s); }).catch((e) => { if (on) setLoadErr(e?.message || String(e)); });
    return () => { on = false; };
  }, [apply]);

  const box = "bg-white rounded-xl border border-line p-4 md:p-5 space-y-3";
  const title = <h3 className="text-lg font-semibold text-brand">Denný program e-mailom</h3>;
  if (loadErr) return <div className={box} data-testid="day-mail">{title}<Callout tone="warn" data-testid="day-mail-unavailable">{loadErr}</Callout></div>;
  if (!state) return <div className={box} data-testid="day-mail">{title}<p className="text-sm text-muted">Načítavam…</p></div>;

  const saved = state.clinics[clinic] || EMPTY;
  const parsed = parseRecipients(f.recipients);
  const dirty = parsed.list.join(", ") !== saved.recipients || f.time !== saved.time || f.withNotes !== saved.withNotes || Boolean(parsed.bad);
  const on = Boolean(saved.recipients);

  const save = async () => {
    setMsg("");
    if (parsed.bad) { setMsg(`Adresa „${parsed.bad}“ nie je platný e-mail.`); return; }
    if (parsed.list.length > 10) { setMsg("Najviac 10 adries na jedno pracovisko."); return; }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.time)) { setMsg("Čas zadajte v tvare HH:MM (napr. 06:30)."); return; }
    setBusy(true);
    try {
      const s = await dayMailApi.save(clinic, { recipients: parsed.list.join(", "), time: f.time, withNotes: f.withNotes });
      apply(s);
      setMsg(parsed.list.length ? `✓ Uložené — program dňa pôjde každé ráno o ${f.time} na ${parsed.list.length} ${parsed.list.length === 1 ? "adresu" : parsed.list.length < 5 ? "adresy" : "adries"}.` : "✓ Uložené — odosielanie je vypnuté.");
    } catch (e) { setMsg(e?.message || String(e)); } finally { setBusy(false); }
  };
  const test = async () => {
    setMsg(""); setBusy(true);
    try {
      const r = await dayMailApi.test(clinic);
      setMsg(r.demo ? "✓ Demo režim — skutočný e-mail sa neodosiela."
        : `✓ Skúšobný e-mail odoslaný na ${r.recipients} ${r.recipients === 1 ? "adresu" : r.recipients < 5 ? "adresy" : "adries"} (dnes ${r.patients} ${plural(r.patients)}). Skontrolujte doručenú poštu, aj priečinok Spam.`);
    } catch (e) { setMsg(e?.message || String(e)); } finally { setBusy(false); }
  };

  return (
    <div className={box} data-testid="day-mail" data-clinic={clinic}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        {title}
        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${on ? "bg-success-soft text-success" : "bg-soft text-muted"}`} data-testid="day-mail-state">{on ? `zapnuté · ${saved.time}` : "vypnuté"}</span>
      </div>
      <p className="text-sm text-muted">
        Každé ráno pošleme na tieto adresy zoznam pacientov objednaných na ten deň: čas, meno, dátum narodenia, telefón, vyšetrenie, lekár a stav{clinic === "usg" ? " vrátane platby" : ""}.
        V deň bez pacientov nepríde nič. Pacient pridaný alebo zrušený po odoslaní sa už v e-maile neprejaví.
      </p>
      {!state.mailReady && <Callout tone="warn">E-mailová brána nie je v databáze nastavená — e-maily teraz neodchádzajú.</Callout>}
      <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-start">
        <div>
          <label className={labelCls}>E-maily sestier <span className="font-normal text-muted">(viac adries oddeľte čiarkou; prázdne = vypnuté)</span>
            <input data-testid="day-mail-recipients" type="text" inputMode="email" autoComplete="off" spellCheck={false} placeholder="sestra1@nusch.sk, sestra2@nusch.sk"
              className={inputCls + (parsed.bad ? " border-danger" : "")} value={f.recipients} onChange={(e) => { setF((p) => ({ ...p, recipients: e.target.value })); setMsg(""); }} />
          </label>
          {parsed.bad && <p className="text-xs text-danger mt-1" role="alert">Adresa „{parsed.bad}“ nie je platný e-mail.</p>}
        </div>
        <div>
          <label className={labelCls}>Čas odoslania
            <input data-testid="day-mail-time" type="time" step={300} className={inputCls} value={f.time} onChange={(e) => { setF((p) => ({ ...p, time: e.target.value })); setMsg(""); }} />
          </label>
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
        <input type="checkbox" data-testid="day-mail-notes" className="mt-1 accent-brand" checked={f.withNotes} onChange={(e) => { setF((p) => ({ ...p, withNotes: e.target.checked })); setMsg(""); }} />
        <span>Pridať aj poznámku / dôvod návštevy{clinic === "ct" ? ", kto pacienta objednal a údaje o kontraste" : ""}
          <span className="block text-xs text-muted">Je to zdravotný údaj — zapnite to, len ak ho sestry v e-maile naozaj potrebujú.</span></span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Btn onClick={save} disabled={busy || !dirty} data-testid="day-mail-save">{busy ? "Ukladám…" : "Uložiť"}</Btn>
        <Btn variant="secondary" onClick={test} disabled={busy || dirty || !on} data-testid="day-mail-test" title={dirty ? "Najprv uložte zmeny" : !on ? "Najprv uložte aspoň jednu adresu" : "Pošle dnešný program hneď teraz"}>Poslať teraz na skúšku</Btn>
        {dirty && on && <span className="text-xs text-muted">Skúšku pošlete po uložení zmien.</span>}
      </div>
      {msg && <p className={`text-sm ${msg.startsWith("✓") ? "text-success" : "text-danger"} font-semibold`} role="status" data-testid="day-mail-msg">{msg}</p>}
      <p className="text-xs text-muted">
        Používajte pracovné adresy. {state.alertTo > 0 ? "Každú zmenu adries oznámime e-mailom na adresy pracoviska — poistka, keby ich zmenil niekto nepovolaný." : ""}
        {saved.updatedBy ? ` Naposledy uložil(a) ${saved.updatedBy}${saved.updatedAt ? `, ${fmtDay(saved.updatedAt)}` : ""}.` : ""}
      </p>
      {saved.last.length > 0 && (
        <div data-testid="day-mail-log">
          <p className="text-xs uppercase tracking-wide text-muted mb-1">Posledné odoslania</p>
          <ul className="text-sm space-y-0.5">
            {saved.last.map((l) => {
              const st = STATUS[l.status] || { text: l.status, cls: "text-muted" };
              return (
                <li key={l.day} className="flex flex-wrap gap-x-2">
                  <span className="font-mono">{fmtDay(l.day)}</span>
                  {l.status !== "empty" && <span>{fmtTime(l.sentAt)} · {l.patients} {plural(l.patients)} · {l.recipients} {l.recipients === 1 ? "príjemca" : "príjemcovia"}</span>}
                  <span className={st.cls}>{st.text}{l.status === "failed" && l.error ? ` — ${l.error}` : ""}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
