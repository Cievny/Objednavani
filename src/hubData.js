import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, selectAllRows } from "./supabaseClient.js";
import { classify } from "./triaz.js";
import { CONSULT_KEY } from "./konzultacieData.js";
import { CT_ORDERS_KEY, CT_WAITLIST_KEY, ANGIO_ORDERS_KEY } from "./podappkyData.js";

// Dáta pre úvodný prehľad správy a počty v navigácii (hub, v146).
// Ľahké dotazy cez RLS — každý vidí len to, na čo má právo (lekár svojich pacientov).
// Každý zdroj má vlastnú chybu: výpadok sa nikdy neukáže ako „0“ alebo „nič nečaká“.

const pad = (n) => String(n).padStart(2, "0");
export const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const loadJson = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
const hm = (t) => String(t || "").slice(0, 5);

const CLINICS = {
  usg: { orders: "orders", slots: "open_slots", cols: "price, paid, variable_symbol", demoOrders: "usgOrders_v1", demoSlots: "usgOpenSlots_v2" },
  angio: { orders: "angio_orders", slots: "angio_open_slots", cols: "", demoOrders: ANGIO_ORDERS_KEY, demoSlots: "angioOpenSlots_v1" },
  ct: { orders: "ct_orders", slots: "ct_open_slots", cols: "requested_by", demoOrders: CT_ORDERS_KEY, demoSlots: "ctOpenSlots_v1" },
};
export const CLINIC_KEYS = Object.keys(CLINICS);
const COLS = "id, patient_name, birth_date, phone, email, exam_label, slot_date, slot_time, duration_min, doctor, status, arrived_at, created_at, notify_patient";

const fromRow = (clinic) => (r) => ({
  clinic, id: r.id, name: r.patient_name || "", birthDate: r.birth_date || "", phone: r.phone || "", email: r.email || "", exam: r.exam_label || "",
  date: r.slot_date, time: hm(r.slot_time), durationMin: Number(r.duration_min) || (clinic === "usg" ? 10 : 15), doctor: r.doctor || "",
  status: r.status, arrived: Boolean(r.arrived_at), createdAt: r.created_at || "", notify: r.notify_patient !== false,
  price: r.price == null ? null : Number(r.price), paid: Boolean(r.paid), vs: r.variable_symbol || "", requestedBy: r.requested_by || "",
});
const fromDemo = (clinic) => (o) => ({
  clinic, id: o.id, name: o.patient?.name || o.patientName || "", birthDate: o.patient?.birthDate || o.birthDate || "", phone: o.patient?.phone || o.phone || "",
  email: o.patient?.email || o.email || "", exam: o.exam?.label || "", date: o.date, time: hm(o.time), durationMin: o.durationMin || (clinic === "usg" ? 10 : 15), doctor: o.doctor || "",
  status: o.status, arrived: Boolean(o.arrivedAt), createdAt: o.createdAt || "", notify: o.notifyPatient !== false,
  price: o.price == null ? null : Number(o.price), paid: Boolean(o.paid), vs: o.variableSymbol || "", requestedBy: o.requestedBy || "",
});

const must = (res) => { if (res.error) throw new Error(res.error.message || "chyba spojenia"); return res.data || []; };
const missing = (e) => e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202");

// aktívne objednávky (nové, potvrdené — aj minulé neuzavreté) + dnešné uzavreté
async function loadOrders(clinic, today) {
  const c = CLINICS[clinic];
  if (!supabase) return loadJson(c.demoOrders, []).map(fromDemo(clinic)).filter((o) => ["new", "confirmed"].includes(o.status) || (o.date === today && o.status !== "rejected"));
  const rows = must(await selectAllRows(() => supabase.from(c.orders).select([COLS, c.cols].filter(Boolean).join(", "), { count: "exact" })
    .or(`status.in.(new,confirmed),slot_date.eq.${today}`).order("slot_date").order("slot_time").order("id")));
  return rows.map(fromRow(clinic)).filter((o) => o.status !== "rejected");
}
// otvorené bunky od dneška: { "2027-01-04": ["08:00", …] }
async function loadSlots(clinic, today) {
  const c = CLINICS[clinic];
  const map = {};
  if (!supabase) {
    Object.entries(loadJson(c.demoSlots, {})).forEach(([d, l]) => { if (d >= today) map[d] = (l || []).map((x) => (typeof x === "string" ? x : x.time)); });
    return map;
  }
  must(await selectAllRows(() => supabase.from(c.slots).select("slot_date, slot_time", { count: "exact" }).gte("slot_date", today).order("slot_date").order("slot_time")))
    .forEach((r) => { (map[r.slot_date] = map[r.slot_date] || []).push(hm(r.slot_time)); });
  return map;
}
async function loadCallbacks() {
  if (!supabase) return loadJson("angioCallbacks_v1", []).filter((x) => x.status === "new").map((x) => ({ name: x.patientName, createdAt: x.createdAt }));
  return must(await supabase.from("angio_callbacks").select("patient_name, created_at").eq("status", "new").order("created_at")).map((r) => ({ name: r.patient_name, createdAt: r.created_at }));
}
async function loadWaitlist() {
  if (!supabase) return loadJson(CT_WAITLIST_KEY, []).map((x) => ({ name: x.patientName, createdAt: x.createdAt }));
  const res = await supabase.from("ct_waitlist").select("patient_name, created_at").order("created_at");
  if (missing(res.error)) return [];
  return must(res).map((r) => ({ name: r.patient_name, createdAt: r.created_at }));
}
async function loadConsults() {
  let rows;
  if (!supabase) rows = loadJson(CONSULT_KEY, []);
  else {
    const res = await supabase.from("consult_requests").select("id, created_at, birth_year, topic, answers, flags, note, status").in("status", ["new", "failed"]).order("created_at").limit(1000);
    if (missing(res.error)) return [];
    rows = must(res).map((r) => ({ ...r, createdAt: r.created_at, birthYear: r.birth_year }));
  }
  return rows.filter((r) => ["new", "failed"].includes(r.status)).map((r) => ({ status: r.status, createdAt: r.createdAt, triage: classify(r) }));
}
async function loadAdhoc() {
  if (!supabase) return loadJson("adhocPayments_v1", []).filter((p) => !p.paid).map((p) => ({ createdAt: p.createdAt }));
  return must(await supabase.from("adhoc_payments").select("created_at").eq("paid", false)).map((r) => ({ createdAt: r.created_at }));
}
async function loadStatus() {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("system_status");
  if (missing(error)) return { notInstalled: true };
  if (error) throw new Error(error.message);
  return data;
}

// active = personál je prihlásený; full = otvorený je samotný prehľad (načíta aj voľné termíny a stav systému)
export function useHubData({ active, full, role }) {
  const [src, setSrc] = useState({}); // { usg: { data, error, at }, … }
  const [today, setToday] = useState(() => isoOf(new Date()));
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const reload = useCallback(async () => {
    if (!active || running.current) return;
    running.current = true; setBusy(true);
    const day = isoOf(new Date()); setToday(day);
    const staff = role === "superadmin" || role === "sestra";
    const jobs = {
      usg: () => loadOrders("usg", day), angio: () => loadOrders("angio", day), ct: () => loadOrders("ct", day),
      callbacks: loadCallbacks, consults: loadConsults,
      ...(staff ? { waitlist: loadWaitlist, adhoc: loadAdhoc } : {}),
      ...(full && staff ? { slots_usg: () => loadSlots("usg", day), slots_angio: () => loadSlots("angio", day), slots_ct: () => loadSlots("ct", day) } : {}),
      ...(full && role === "superadmin" ? { status: loadStatus } : {}),
    };
    await Promise.all(Object.entries(jobs).map(async ([k, fn]) => {
      try { const data = await fn(); setSrc((p) => ({ ...p, [k]: { data, error: "", at: Date.now() } })); }
      catch (e) { setSrc((p) => ({ ...p, [k]: { ...p[k], error: e?.message || "chyba spojenia" } })); }
    }));
    running.current = false; setBusy(false);
  }, [active, full, role]);

  useEffect(() => { if (!active) { setSrc({}); return; } reload(); }, [active, reload]);
  useEffect(() => {
    if (!active) return undefined;
    const iv = setInterval(() => { if (!document.hidden) reload(); }, 60000);
    const on = () => reload();
    window.addEventListener("focus", on); window.addEventListener("hashchange", on);
    return () => { clearInterval(iv); window.removeEventListener("focus", on); window.removeEventListener("hashchange", on); };
  }, [active, reload]);

  // hľadanie naprieč pracoviskami — vrátane minulých, vykonaných a zrušených (načíta sa až pri hľadaní)
  const all = useRef({ at: 0, rows: null });
  const loadAll = useCallback(async () => {
    if (all.current.rows && Date.now() - all.current.at < 120000) return all.current.rows;
    const lists = await Promise.all(CLINIC_KEYS.map(async (k) => {
      const c = CLINICS[k];
      if (!supabase) return loadJson(c.demoOrders, []).map(fromDemo(k));
      return must(await selectAllRows(() => supabase.from(c.orders).select([COLS, c.cols].filter(Boolean).join(", "), { count: "exact" }).order("slot_date", { ascending: false }).order("id"))).map(fromRow(k));
    }));
    all.current = { at: Date.now(), rows: lists.flat() };
    return all.current.rows;
  }, []);

  return { src, today, busy, reload, loadAll };
}

// Počty pre navigáciu — čo treba vybaviť; null = zatiaľ nevieme (nezobrazí sa nič)
export function hubCounts(src, today) {
  const n = (k, f) => (src[k]?.data ? src[k].data.filter(f).length : null);
  const plus = (...xs) => (xs.every((x) => x === null) ? null : xs.reduce((a, b) => a + (b || 0), 0));
  const fresh = (o) => o.status === "new" && o.date >= today;
  return {
    usg: n("usg", (o) => fresh(o) && (o.paid || !(o.price > 0))),
    angio: plus(n("angio", fresh), n("callbacks", () => true)),
    ct: plus(n("ct", fresh), n("waitlist", () => true)),
    consult: n("consults", () => true),
  };
}
