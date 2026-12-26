import { useEffect, useRef, useState } from "react";
import { Btn, Callout } from "./ui.jsx";

// Spoločné prvky správy pre personál (audit vlna 11).

const isoNow = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const hhmm = (ts) => (ts ? new Date(ts).toLocaleTimeString("sk-SK", { hour: "2-digit", minute: "2-digit" }) : "");

// Dnešný dátum, ktorý sa po polnoci sám zmení (stránka býva otvorená cez noc).
// onRoll(starý, nový) umožní presunúť aj vybraný deň v kalendári.
export function useToday(onRoll) {
  const [today, setToday] = useState(isoNow);
  const cb = useRef(onRoll); cb.current = onRoll;
  useEffect(() => {
    const check = () => setToday((prev) => { const now = isoNow(); if (now !== prev) setTimeout(() => cb.current?.(prev, now), 0); return now; });
    const iv = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => { clearInterval(iv); window.removeEventListener("focus", check); };
  }, []);
  return today;
}

// Výpadok načítania nesmie vyzerať ako prázdny deň.
//  • ešte nič nie je načítané → namiesto obsahu „Načítavam“ alebo chyba s tlačidlom
//  • obnovenie zlyhalo → obsah ostáva, ale navrchu je červené upozornenie s časom posledných dát
export function LoadGate({ ready, loadError, loadedAt, onReload, children }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => { setBusy(true); try { await onReload?.(); } finally { setBusy(false); } };
  if (!ready) {
    return loadError ? (
      <Callout tone="danger" role="alert" className="py-6 px-4 space-y-3 text-center" data-testid="load-failed">
        <p className="font-semibold text-base">Objednávky sa nepodarilo načítať.</p>
        <p>Toto neznamená, že dnes nikto nie je objednaný — systém sa nevie spojiť s databázou. Skontrolujte internet a skúste to znova.</p>
        <Btn onClick={retry} disabled={busy} data-testid="load-retry">{busy ? "Skúšam…" : "Skúsiť znova"}</Btn>
        <p className="text-xs opacity-80">{loadError}</p>
      </Callout>
    ) : <p className="text-center text-muted py-10" role="status" data-testid="load-wait">Načítavam objednávky…</p>;
  }
  return (<>
    {loadError && (
      <Callout tone="danger" role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 font-semibold" data-testid="load-stale">
        <span className="grow">⚠ Dáta sa nepodarilo obnoviť{loadedAt ? ` — vidíte stav z ${hhmm(loadedAt)}` : ""}. Nové objednávky a zrušenia tu nemusia byť.</span>
        <Btn size="sm" onClick={retry} disabled={busy}>{busy ? "Skúšam…" : "Skúsiť znova"}</Btn>
      </Callout>
    )}
    {children}
  </>);
}

// tlač a export pri výpadku: vedome a s časom posledných dát
export const confirmStale = (loadError, loadedAt) => !loadError
  || window.confirm(`Dáta sa nepodarilo obnoviť${loadedAt ? `, posledné načítanie bolo o ${hhmm(loadedAt)}` : ""}. Program nemusí byť úplný.\n\nPokračovať aj tak?`);

// „1 pacient / 2 pacienti / 5 pacientov“
export const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

// Vyšetrenia z minulých dní, ktoré nikto neoznačil za vykonané — inak by potichu zmizli
// (nie sú v dnešnom programe ani v najbližších dňoch). rows: [{ id, date, time, name, exam, doctor }]
export function UnclosedPast({ rows, canManage, onStatus, onOpen }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  if (rows.length === 0) return null;
  const act = async (id, status) => { setBusy(id); setErr(""); try { await onStatus(id, status); } catch (e) { setErr(e?.message || String(e)); } finally { setBusy(""); } };
  const shown = all ? rows : rows.slice(0, 5);
  const day = (iso) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}.`;
  return (
    <section className="bg-white border border-warn/40 border-l-4 border-l-warn rounded-xl p-4 space-y-2" data-testid="unclosed-past">
      <h3 className="text-base font-semibold text-ink">Neuzavreté z minulých dní ({rows.length})</h3>
      <p className="text-xs text-muted">Termín už bol, ale nikto neoznačil, či pacient prišiel. Bez toho chýbajú v štatistike.</p>
      {err && <p className="text-sm text-danger font-semibold" role="alert">{err}</p>}
      <ul className="divide-y divide-line">
        {shown.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2" data-testid="unclosed-row">
            <span className="text-sm font-mono font-semibold text-ink w-28 shrink-0">{day(r.date)} {r.time}</span>
            <span className="flex-1 min-w-0 basis-44">
              {onOpen ? <button type="button" onClick={() => onOpen(r)} className="font-semibold text-sm text-left hover:underline">{r.name}</button> : <span className="font-semibold text-sm">{r.name}</span>}
              <span className="block text-xs text-muted truncate">{r.exam}{r.doctor ? ` · ${r.doctor}` : ""}</span>
            </span>
            {canManage && (
              <span className="flex gap-2 shrink-0">
                <Btn size="sm" disabled={busy === r.id} onClick={() => act(r.id, "done")}>Vykonané</Btn>
                <Btn size="sm" variant="secondary" disabled={busy === r.id} onClick={() => act(r.id, "noshow")}>Neprišiel</Btn>
              </span>
            )}
          </li>
        ))}
      </ul>
      {rows.length > 5 && <button type="button" onClick={() => setAll(!all)} className="text-sm font-semibold text-brand hover:underline">{all ? "Zobraziť menej" : `Zobraziť všetky (${rows.length})`}</button>}
    </section>
  );
}

// Rozpísaný formulár nastavení: kým v ňom nikto nič nezmenil, sleduje hodnoty z databázy;
// rozpísané zmeny obnovenie dát neprepíše. Po uložení zavolať clean().
export function useDraft(value) {
  const key = JSON.stringify(value);
  const [draft, setRaw] = useState(value);
  const [dirty, setDirty] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!dirty) setRaw(value); }, [key]);
  return [draft, (v) => { setDirty(true); setRaw(v); }, () => setDirty(false)];
}

// Záložka správy v adrese (#/usg/kalendar): dá sa na ňu odkázať z prehľadu a po obnovení
// stránky ostane otvorená. slugs = { kalendar: "calendar", … }; ďalšia časť adresy = arg
// (napr. #/usg/objednavky/USG-ABCD predvyplní hľadanie).
export function useTab(base, slugs, fallback = "overview") {
  const parse = () => {
    const h = window.location.hash || "";
    if (!base || !(h === base || h.startsWith(`${base}/`))) return { tab: fallback, arg: "", slug: "" };
    const [slug = "", ...rest] = h.slice(base.length).replace(/^\//, "").split("/");
    let arg = ""; try { arg = decodeURIComponent(rest.join("/")); } catch { arg = ""; }
    return { tab: slugs[slug] || fallback, arg, slug };
  };
  const [st, setSt] = useState(() => ({ ...parse(), n: 0 }));
  useEffect(() => {
    const on = () => { const h = window.location.hash || ""; if (base && (h === base || h.startsWith(`${base}/`))) setSt((p) => ({ ...parse(), n: p.n + 1 })); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);
  const setTab = (id) => {
    setSt((p) => ({ tab: id, arg: "", slug: "", n: p.n }));
    if (!base) return;
    const slug = Object.keys(slugs).find((k) => slugs[k] === id);
    try { window.history.replaceState(null, "", id === fallback || !slug ? base : `${base}/${slug}`); } catch { /* adresa sa nezmení, záložka áno */ }
  };
  return { tab: st.tab, arg: st.arg, slug: st.slug, visit: st.n, setTab };
}
