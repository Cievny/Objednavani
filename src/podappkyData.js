import { useState, useEffect, useCallback, useMemo } from "react";
import { supabase, isSupabaseConfigured, patientDbError, uploadAttachment, normOrderId, slotsFromIso, selectAllRows, STATUS_FROM, STATUS_STALE } from "./supabaseClient.js";
import { defaultSettings, toISODate, loadJson, genSlots, normalizeDoctors } from "./booking.jsx";
import { normalizePhone, phoneProblem } from "./phone.js";

// predvyplnené CT typy vyšetrení (demo aj prvé naplnenie)
export const defaultCtPricelist = [
  { id: "ct_hlava", label: "CT hlavy / mozgu", instructions: "Osobitná príprava nie je potrebná. Prineste si žiadanku a predchádzajúce nálezy.", durationSlots: 3 },
  { id: "ct_hrudnik", label: "CT hrudníka", instructions: "Prineste si žiadanku a predchádzajúce snímky.", durationSlots: 3 },
  { id: "ct_brucho", label: "CT brucha a malej panvy", instructions: "Príďte nalačno (min. 4 hodiny nejedzte). Prineste si žiadanku.", durationSlots: 4 },
  { id: "ct_angio", label: "CT angiografia", instructions: "Príďte nalačno. Prineste žiadanku, nálezy a hodnotu kreatinínu.", durationSlots: 4 },
  { id: "ct_chrbtica", label: "CT chrbtice", instructions: "Osobitná príprava nie je potrebná. Prineste si žiadanku.", durationSlots: 3 },
];

// predvyplnené typy návštev Angiologickej ambulancie č. 1
// description = krátky jednoriadkový popis (pacient pri výbere),
// instructions = pokyny/príprava (idú do potvrdzovacieho e-mailu a pripomienky)
export const defaultAngioPricelist = [
  { id: "ang_prve", label: "Prvé angiologické vyšetrenie", description: "Komplexné vyšetrenie ciev pri nových ťažkostiach", instructions: "Prineste si žiadanku, zoznam liekov a predchádzajúce nálezy (USG, CT, MR).", durationSlots: 6 },
  { id: "ang_kontrola", label: "Kontrolné angiologické vyšetrenie", description: "Kontrola u pacientov v našej starostlivosti", instructions: "Prineste si zoznam liekov a nové nálezy od poslednej kontroly.", durationSlots: 3 },
  { id: "ang_usg_dk", label: "USG ciev dolných končatín", description: "Ultrazvuk tepien a žíl nôh", instructions: "Osobitná príprava nie je potrebná. Prineste si žiadanku.", durationSlots: 4 },
  { id: "ang_usg_krk", label: "USG krčných ciev", description: "Ultrazvuk krčných tepien", instructions: "Osobitná príprava nie je potrebná. Prineste si žiadanku.", durationSlots: 4 },
  { id: "ang_konzult", label: "Konzultácia", description: "Konzultácia nálezov a ďalšieho postupu", instructions: "Prineste si dokumentáciu, ktorú chcete prekonzultovať.", durationSlots: 3 },
].map((p) => ({ ...p, requiresReferral: true })).concat([
  // vstup zachrannohu.sk (#/angio1/zachrannohu) — bez žiadanky
  { id: "ang_vnwtrvq2", label: "ZACHRÁŇ NOHU – Rýchle zhodnotenie rany na dolnej končatine", description: "Rýchle zhodnotenie nehojacej sa rany, vredu alebo zmeny farby prsta či chodidla.", instructions: "Prineste si zoznam liekov a správy od lekára; ak máte, aj fotku rany.", about: "Kedy nečakať na termín a volať 155:\n- Náhla silná bolesť nohy, noha je bledá alebo chladná, necítite ju alebo ňou nevládzete hýbať.\n- Čierny prst alebo čierna časť chodidla.\n- Rana s horúčkou, zimnicou alebo rýchlo sa šíriacim začervenaním.\nPre koho je vyšetrenie:\n- Rana na nohe, ktorá sa nehojí viac ako 2 týždne.\n- Vred na nohe alebo zmena farby prsta či chodidla.\n- Bolesť nohy v pokoji, najmä v noci, ktorá sa zmierni po spustení nohy z postele.\n- Najmä ak máte cukrovku, fajčíte alebo ste už mali cievny zákrok.\nČo si priniesť:\n- Fotku rany z mobilu, ak máte, aj staršie, nech vidíme vývoj.\n- Zoznam všetkých liekov a správy od lekára.\n- Lieky nevysadzujte sami, o riedení krvi a liekoch na cukrovku rozhodneme spolu.\n- Povedzte nám o alergii na kontrastnú látku alebo jód.\nAko vyšetrenie prebieha:\n- Rozhovor, vyšetrenie nohy a hmatanie pulzov.\n- Meranie tlakov na nohe manžetou, pri cukrovke aj na prste.\n- Ultrazvuk ciev nôh.\n- Hneď na mieste sa dozviete ďalší postup: podrobnejšie zobrazenie ciev, zákrok alebo liečba rany. Vyšetrenie trvá približne 15 až 20 minút.\nPrečo neodkladať:\nPri nehojacej sa rane rozhoduje čas. Väčšine amputácií pri cukrovke predchádza vred, ktorý sa nehojí. Včasné ošetrenie ciev výrazne zvyšuje šancu, že sa rana zahojí a noha sa zachráni.\nPodľa odporúčaní ESC 2024, ACC/AHA 2024 a IWGDF/ESVS/SVS 2023.", durationSlots: 3, requiresReferral: false },
].concat([
  // vyšetrenia podľa tém z dotazníka konzultácií (angio-konzultacie-001.sql) — bez žiadanky
  { id: "ang_k_tepny", label: "Bolesť nôh pri chôdzi – vyšetrenie tepien dolných končatín", description: "Ultrazvuk tepien nôh a meranie tlakov pri bolesti nôh pri chôdzi alebo v pokoji.", instructions: "Prineste si zoznam liekov a doterajšie nálezy a správy od lekára. Pohodlné oblečenie, nohy budeme vyšetrovať až po slabiny." },
  { id: "ang_k_karotidy", label: "Zúženie krčných tepien (karotíd) – posúdenie liečby", description: "Ultrazvuk krčných tepien a rozhodnutie o sledovaní, liekoch alebo zákroku.", instructions: "Prineste si zoznam liekov, doterajšie nálezy (ultrazvuk, CT, MR) a správy od neurológa, ak ich máte." },
  { id: "ang_k_aneuryzma", label: "Vydutina (aneuryzma) aorty alebo tepny – posúdenie liečby", description: "Ultrazvuk vydutiny a rozhodnutie o sledovaní alebo zákroku.", instructions: "Prineste si zoznam liekov a doterajšie nálezy; CT alebo MR vyšetrenie aj na CD, ak ho máte. Na ultrazvuk brucha príďte nalačno (4 hodiny nejesť)." },
  { id: "ang_k_renalne", label: "Zúženie obličkových tepien – posúdenie liečby", description: "Ultrazvuk obličkových tepien pri ťažko liečiteľnom tlaku alebo zhoršovaní funkcie obličiek.", instructions: "Príďte nalačno (4 hodiny nejesť). Prineste si zoznam liekov, záznamy tlaku z domu, posledné výsledky krvi (kreatinín) a doterajšie nálezy." },
  { id: "ang_k_avm", label: "Cievna malformácia (AVM, žilová malformácia) – posúdenie liečby", description: "Ultrazvuk malformácie a plán ďalšej diagnostiky alebo liečby.", instructions: "Prineste si všetky doterajšie nálezy (ultrazvuk, MR, CT — aj na CD) a správy z liečby, ak ste už boli liečený/á." },
  { id: "ang_k_zily", label: "Stav po trombóze, dlhodobý opuch nohy – vyšetrenie žíl", description: "Ultrazvuk žíl nôh pri ťažkostiach po trombóze alebo pri dlhodobom opuchu.", instructions: "Prineste si zoznam liekov (aj na riedenie krvi — nevysadzujte ich) a správy o prekonanej trombóze." },
].map((p) => ({ ...p, durationSlots: 4, requiresReferral: false }))));

// Spoločné pokyny angio (jeden pokyn na riadok) — rovnaký text ako seed v angio-004.sql
export const DEFAULT_ANGIO_NOTES = [
  "Príďte 10 minút vopred s kartičkou poistenca a dokladom totožnosti.",
  "Zmena alebo zrušenie termínu: online, najneskôr 24 hodín vopred (tlačidlo v e-maili). Telefón/SMS len v naozaj nutných prípadoch – ozveme sa späť.",
  "Položky „po dohovore\" objednávame až po dohode s nami.",
  "Vyšetrenia nalačno dávame prednostne na ráno.",
  "Lieky na riedenie krvi nikdy nevysadzujte sami – o postupe rozhodneme spolu.",
  "Čas termínu je orientačný – ako pracovisko najvyššieho typu musíme niekedy prednostne ošetriť akútneho pacienta. Ďakujeme za pochopenie.",
].join("\n");

// ============================================================
// Dátová vrstva pre pod-appky (oddelené od USG):
//   A) ad-hoc platby (adhoc_payments)
//   B) ambulancie bez poplatku — CT a Angiologická amb. č. 1
//      (jedna továreň useClinicData, dve konfigurácie)
// Nezasahuje do useBookingData ani do produkčných tabuliek.
// ============================================================

const ADHOC_KEY = "adhocPayments_v1";
export const CT_ORDERS_KEY = "ctOrders_v1";
export const CT_WAITLIST_KEY = "ctWaitlist_v1"; // demo: zásobník žiadostí o CT bez termínu
export const ANGIO_ORDERS_KEY = "angioOrders_v1";
const DEMO_INVOICES_KEY = "usgInvoices_v1"; // spoločná demo kniha faktúr
const NOT_LOADED = "Nastavenia sa ešte nenačítali — nič sa neuložilo. Obnovte stránku a skúste znova.";

const groupSlots = (rows) => {
  const map = {};
  (rows || []).forEach((r) => {
    (map[r.slot_date] = map[r.slot_date] || []).push({ time: (r.slot_time || "").slice(0, 5), doctor: r.doctor || "" });
  });
  Object.values(map).forEach((a) => a.sort((x, y) => x.time.localeCompare(y.time)));
  return map;
};

// spoločné načítanie nastavení (IBAN, príjemca) — pre QR
function useSharedSettings() {
  const [settings, setSettings] = useState(defaultSettings);
  useEffect(() => {
    if (!supabase) return;
    supabase.from("settings").select("key, value").then(({ data, error }) => {
      if (error || !data) return;
      const kv = Object.fromEntries(data.map((r) => [r.key, r.value]));
      // bez záložného IBAN-u (audit vlna 8): chýbajúci = QR sa nezobrazí
      setSettings((prev) => ({ ...prev, iban: kv.iban || "", beneficiary: kv.beneficiary || prev.beneficiary }));
    });
  }, []);
  return settings;
}

// Obnova každú minútu a pri návrate do okna (len pri databáze) — audit vlna 11
export function useAutoReload(reload, ms = 60000, on = true) {
  useEffect(() => {
    if (!supabase || !on) return;
    const iv = setInterval(() => { if (!document.hidden) reload(); }, ms);
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(iv); window.removeEventListener("focus", onFocus); };
  }, [reload, ms, on]);
}

// ---------- A) AD-HOC PLATBY ----------
export function useAdhocData() {
  const settings = useSharedSettings();
  const [payments, setPayments] = useState(() => (isSupabaseConfigured ? [] : loadJson(ADHOC_KEY, [])));
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [loadError, setLoadError] = useState("");

  const reload = useCallback(async () => {
    if (!supabase) { setPayments(loadJson(ADHOC_KEY, [])); return; }
    const { data, error } = await supabase.from("adhoc_payments").select("*").order("created_at", { ascending: false });
    setLoading(false); setLoadError(error ? error.message || "Platby sa nepodarilo načítať." : "");
    if (!error) setPayments((data || []).map((r) => ({
      id: r.id, itemName: r.item_name, amount: Number(r.amount), variableSymbol: r.variable_symbol,
      patientName: r.patient_name || "", email: r.email || "", paid: Boolean(r.paid),
      paidAt: r.paid_at || "", createdAt: r.created_at,
    })));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useAutoReload(reload); // banka páruje platby priebežne — stav sa obnovuje sám

  // vytvorí platbu, vráti { id, variableSymbol }
  const createPayment = async (itemName, amount, patientName, email) => {
    if (!supabase) {
      const id = "PAY-" + Math.random().toString(36).slice(2, 10).toUpperCase();
      const variableSymbol = String(Date.now()).slice(-10);
      const rec = { id, itemName, amount: Number(amount), variableSymbol, patientName, email, paid: false, createdAt: new Date().toISOString() };
      const list = [rec, ...loadJson(ADHOC_KEY, [])];
      localStorage.setItem(ADHOC_KEY, JSON.stringify(list));
      setPayments(list);
      return { id, variableSymbol };
    }
    const { data, error } = await supabase.rpc("create_adhoc_payment", {
      p_item_name: itemName, p_amount: Number(amount), p_patient_name: patientName || "", p_email: email || "",
    });
    if (error) throw new Error(error.message || "Platbu sa nepodarilo vytvoriť.");
    await reload();
    return { id: data.id, variableSymbol: data.variable_symbol };
  };

  // manuálne „platba prijatá" (test bez banky) — vystaví faktúru
  const markPaid = async (id, reason = "") => {
    if (!supabase) {
      const list = loadJson(ADHOC_KEY, []).map((p) => (p.id === id ? { ...p, paid: true, paidAt: new Date().toISOString() } : p));
      localStorage.setItem(ADHOC_KEY, JSON.stringify(list));
      const p = list.find((x) => x.id === id);
      if (p) {
        const inv = loadJson(DEMO_INVOICES_KEY, []);
        if (!inv.some((i) => i.orderId === id)) {
          const year = new Date().getFullYear();
          const seq = inv.filter((i) => i.year === year).length + 1;
          inv.push({ number: `${year}/${String(seq).padStart(4, "0")}`, year, seq, kind: "faktura", relatedNumber: "",
            orderId: id, patientName: p.patientName, patientEmail: p.email, itemDesc: p.itemName, amount: p.amount,
            issueDate: toISODate(new Date()), deliveryDate: toISODate(new Date()), paymentDate: toISODate(new Date()),
            paymentVs: p.variableSymbol, taxable: false, supplier: {} });
          localStorage.setItem(DEMO_INVOICES_KEY, JSON.stringify(inv));
        }
      }
      setPayments(list);
      return;
    }
    const { error } = await supabase.rpc("mark_adhoc_paid", { p_id: id, p_reason: reason });
    if (error) throw new Error(error.message || "Platbu sa nepodarilo potvrdiť.");
    await reload();
  };

  // opätovné poslanie výzvy na úhradu pacientovi
  const resendEmail = async (id) => {
    if (!supabase) return; // demo: e-maily sa neposielajú
    const { error } = await supabase.rpc("resend_adhoc_email", { p_id: id });
    if (error) throw new Error(error.message || "E-mail sa nepodarilo poslať.");
  };

  return { isSupabase: isSupabaseConfigured, settings, payments, loading, loadError, createPayment, markPaid, resendEmail, reload };
}

// ---------- B) AMBULANCIE BEZ POPLATKU — konfigurácie ----------
// Každá ambulancia má vlastné tabuľky, RPC, settings kľúč lekárov
// a demo localStorage kľúče; logika je spoločná (useClinicData).
const CT_CFG = {
  keys: { slots: "ctOpenSlots_v1", orders: CT_ORDERS_KEY, pricelist: "ctPricelist_v1", doctors: "ctDoctors_v1" },
  tables: { slots: "ct_open_slots", orders: "ct_orders", pricelist: "ct_pricelist" },
  rpc: { doctors: "public_ct_doctors", booked: "ct_get_booked_slots", create: "ct_create_order",
    reschedule: "ct_reschedule", lookup: "ct_lookup_order", cancel: "ct_cancel_order", closeFree: "ct_close_free_slots",
    staffCreate: "ct_staff_create_order" },
  doctorsKey: "ct_doctors",
  defaultPricelist: defaultCtPricelist,
};

const ANGIO_CFG = {
  keys: { slots: "angioOpenSlots_v1", orders: ANGIO_ORDERS_KEY, pricelist: "angioPricelist_v1", doctors: "angioDoctors_v1", notes: "angioNotes_v1", smsVerify: "angioSmsVerify_v1", callbacks: "angioCallbacks_v1", callbackSmsTo: "angioCallbackSmsTo_v1" },
  tables: { slots: "angio_open_slots", orders: "angio_orders", pricelist: "angio_pricelist", callbacks: "angio_callbacks" },
  rpc: { doctors: "public_angio_doctors", booked: "angio_get_booked_slots", create: "angio_create_order",
    reschedule: "angio_reschedule", lookup: "angio_lookup_order", cancel: "angio_cancel_order", closeFree: "angio_close_free_slots",
    sendOtp: "angio_send_otp", verifyOtp: "angio_verify_otp", patientReschedule: "angio_patient_reschedule",
    requestCallback: "angio_request_callback", staffCreate: "angio_staff_create_order" },
  callbackSmsKey: "angio_callback_sms_to", // mobil pracoviska pre SMS o žiadosti o spätné volanie (angio-013), číta len personál
  smsVerifyKey: "angio_sms_verify", // overenie telefónu SMS kódom (angio-005), 'on'/'off', verejne čitateľné
  doctorsKey: "angio_doctors",
  defaultPricelist: defaultAngioPricelist,
  extendedPricelist: true, // stĺpce angio_pricelist.description (angio-003) a requires_referral (angio-004)
  notesKey: "angio_common_notes", // spoločné pokyny v settings (angio-004), verejne čitateľné
  defaultNotes: DEFAULT_ANGIO_NOTES,
};

export function useCtData(isStaff) { return useClinicData(CT_CFG, isStaff); }

// ---------- CT zásobník (ct-zasobnik-001): žiadosti lekárov bez termínu ----------
// Personál ich vidí v správe CT a pridelí im termín; pridelením vznikne potvrdená
// objednávka a pacient dostane SMS / e-mail. ready = false: databáza ešte nemá
// ct-zasobnik-001.sql (zásobník sa v správe nezobrazí).
const waitRow = (r) => ({ id: r.id, createdAt: r.created_at, requestedBy: r.requested_by || "", examTypeId: r.exam_type_id, examLabel: r.exam_label || "",
  durationMin: r.duration_min || 15, patientName: r.patient_name, birthDate: r.birth_date || "", insurance: r.insurance || "", phone: r.phone || "",
  email: r.email || "", reason: r.reason || "", clinical: r.clinical || {}, attachments: Array.isArray(r.attachments) ? r.attachments : [],
  notifyPatient: r.notify_patient !== false, prefer: r.prefer || "" });
const toMinutes = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };

export function useCtWaitlist(isStaff, onChanged) {
  const [list, setList] = useState([]);
  const [ready, setReady] = useState(!isSupabaseConfigured);
  const [loadError, setLoadError] = useState("");
  const reload = useCallback(async () => {
    if (!supabase) { setList(loadJson(CT_WAITLIST_KEY, []).slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))); setReady(true); return; }
    if (!isStaff) return;
    const { data, error } = await supabase.from("ct_waitlist").select("*").order("created_at", { ascending: true });
    if (error) {
      // tabuľka ešte neexistuje (skript nebol spustený) → zásobník v správe skryť; iná chyba → ukázať
      const missing = error.code === "42P01" || error.code === "PGRST205" || (/ct_waitlist/.test(error.message || "") && /not exist|schema cache/i.test(error.message || ""));
      setReady(!missing); setLoadError(missing ? "" : error.message || "Zásobník sa nepodarilo načítať."); if (missing) setList([]);
      return;
    }
    setReady(true); setLoadError(""); setList((data || []).map(waitRow));
  }, [isStaff]);
  useEffect(() => { reload(); }, [reload]);
  useAutoReload(reload, 60000, isStaff); // nové žiadosti lekárov pribúdajú aj počas otvorenej stránky

  // prideliť termín → potvrdená objednávka (pacient dostane SMS / e-mail)
  const assign = async (id, date, time) => {
    if (!supabase) {
      const wl = loadJson(CT_WAITLIST_KEY, []);
      const w = wl.find((x) => x.id === id);
      if (!w) throw new Error("Žiadosť už v zásobníku nie je — termín jej medzičasom pridelil niekto iný alebo bola odstránená.");
      const orders = loadJson(CT_ORDERS_KEY, []);
      const a = toMinutes(time), b = a + (w.durationMin || 15);
      if (orders.some((o) => o.status !== "rejected" && o.date === date && toMinutes(o.time) < b && toMinutes(o.time) + (o.durationMin || 15) > a)) {
        throw new Error("V tomto čase je už objednaný iný pacient. Vyberte iný čas.");
      }
      const cell = (loadJson("ctOpenSlots_v1", {})[date] || []).find((c) => c.time === time);
      orders.push({ id: w.id, examTypeId: w.examTypeId, exam: { typeId: w.examTypeId, label: w.examLabel }, patientName: w.patientName, birthDate: w.birthDate,
        insurance: w.insurance, phone: w.phone, email: w.email, reason: w.reason, date, time, doctor: cell?.doctor || "", status: "confirmed", statusNote: "",
        durationMin: w.durationMin || 15, attachments: w.attachments || [], createdAt: w.createdAt, requestedBy: w.requestedBy, clinical: w.clinical,
        notifyPatient: w.notifyPatient !== false, createdBy: "demo", rcHash: w.rcHash || "" });
      localStorage.setItem(CT_ORDERS_KEY, JSON.stringify(orders));
      localStorage.setItem(CT_WAITLIST_KEY, JSON.stringify(wl.filter((x) => x.id !== id)));
    } else {
      const { error } = await supabase.rpc("ct_waitlist_assign", { p_id: id, p_slot_date: date, p_slot_time: time });
      if (error) { const e = new Error(error.message); if (error.code === "23P01" || /objednaný iný pacient/i.test(error.message || "")) e.code = "SLOT_TAKEN"; throw e; }
    }
    await reload(); await onChanged?.();
  };
  // odstrániť žiadosť (pacient o nej nevedel — nič sa mu neposiela)
  const remove = async (id) => {
    if (!supabase) localStorage.setItem(CT_WAITLIST_KEY, JSON.stringify(loadJson(CT_WAITLIST_KEY, []).filter((x) => x.id !== id)));
    else { const { error } = await supabase.rpc("ct_waitlist_remove", { p_id: id }); if (error) throw new Error(error.message); }
    await reload();
  };
  return { list, ready, loadError, reload, assign, remove };
}
export function useAngioData(isStaff) { return useClinicData(ANGIO_CFG, isStaff); }

// ---------- spoločná dátová vrstva ambulancie (plná vetva ako USG) ----------
function useClinicData(cfg, isStaff) {
  const K = cfg.keys, T = cfg.tables, R = cfg.rpc;
  const [openSlots, setOpenSlots] = useState(() => (isSupabaseConfigured ? {} : loadJson(K.slots, {})));
  const [orders, setOrders] = useState(() => (isSupabaseConfigured ? [] : loadJson(K.orders, [])));
  const [occupiedRemote, setOccupiedRemote] = useState([]);
  const [pricelist, setPricelist] = useState(() => (isSupabaseConfigured ? cfg.defaultPricelist : loadJson(K.pricelist, cfg.defaultPricelist)));
  const [doctors, setDoctors] = useState(() => (isSupabaseConfigured ? [] : normalizeDoctors(loadJson(K.doctors, []))));
  // spoločné pokyny pre pacientov (len ambulancie s cfg.notesKey)
  const loadNotesDemo = () => { const v = localStorage.getItem(K.notes || ""); return v == null ? (cfg.defaultNotes || "") : v; };
  const [notes, setNotes] = useState(() => (!cfg.notesKey ? "" : isSupabaseConfigured ? "" : loadNotesDemo()));
  // overenie telefónu SMS kódom — demo: localStorage 'on'/'off' (predvolene vypnuté)
  const loadSmsVerifyDemo = () => localStorage.getItem(K.smsVerify || "") === "on";
  const [smsVerify, setSmsVerify] = useState(() => (!cfg.smsVerifyKey || isSupabaseConfigured ? false : loadSmsVerifyDemo()));
  // žiadosti „Zavolajte mi späť" (angio-013) — len personál; demo: localStorage
  const [callbacks, setCallbacks] = useState(() => (!T.callbacks || isSupabaseConfigured || !isStaff ? [] : loadJson(K.callbacks, [])));
  const [callbackSmsTo, setCallbackSmsTo] = useState(() => (!cfg.callbackSmsKey || isSupabaseConfigured ? "" : localStorage.getItem(K.callbackSmsTo) || ""));
  // loading = prvé načítanie z databázy ešte beží (pacient nevidí predvolený cenník,
  // personál neukladá nastavenia nad nenačítanými dátami); loadError = posledná chyba načítania
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [loadError, setLoadError] = useState("");
  const [loadedAt, setLoadedAt] = useState(0); // čas posledného úspešného načítania
  // čo sa z databázy naozaj načítalo aspoň raz — bez toho sa nesmie ukladať ani zatvárať (audit vlna 11)
  const [loaded, setLoaded] = useState({ pricelist: !isSupabaseConfigured, doctors: !isSupabaseConfigured, notes: !isSupabaseConfigured, orders: !isSupabaseConfigured });
  const markLoaded = (k) => setLoaded((l) => (l[k] ? l : { ...l, [k]: true }));

  const reloadInner = useCallback(async () => {
    if (!supabase) {
      setOpenSlots(loadJson(K.slots, {})); setOrders(loadJson(K.orders, []));
      setPricelist(loadJson(K.pricelist, cfg.defaultPricelist));
      setDoctors(normalizeDoctors(loadJson(K.doctors, [])));
      if (cfg.notesKey) setNotes(loadNotesDemo());
      if (cfg.smsVerifyKey) setSmsVerify(loadSmsVerifyDemo());
      if (T.callbacks && isStaff) { setCallbacks(loadJson(K.callbacks, [])); setCallbackSmsTo(localStorage.getItem(K.callbackSmsTo) || ""); }
      return;
    }
    if (cfg.notesKey || cfg.smsVerifyKey) {
      // kľúče sú vo verejnom whiteliste settings (angio-004/005) — číta aj pacient bez prihlásenia
      const keys = [cfg.notesKey, cfg.smsVerifyKey].filter(Boolean);
      const { data, error } = await supabase.from("settings").select("key, value").in("key", keys);
      if (!error) {
        const m = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
        if (cfg.notesKey) setNotes(!(cfg.notesKey in m) ? (cfg.defaultNotes || "") : (m[cfg.notesKey] || ""));
        if (cfg.smsVerifyKey) setSmsVerify(m[cfg.smsVerifyKey] === "on");
        markLoaded("notes");
      }
    }
    const [slotsRes, priceRes] = await Promise.all([
      selectAllRows(() => supabase.from(T.slots).select("slot_date, slot_time, doctor", { count: "exact" }).gte("slot_date", slotsFromIso()).order("slot_date").order("slot_time")),
      supabase.from(T.pricelist).select("*").eq("active", true).order("sort_order"),
    ]);
    if (!slotsRes.error) setOpenSlots(groupSlots(slotsRes.data));
    if (!priceRes.error) markLoaded("pricelist");
    if (!priceRes.error && priceRes.data.length > 0) setPricelist(priceRes.data.map((r) => ({
      id: r.id, label: r.label, description: r.description || "", about: r.about || "", instructions: r.instructions || "",
      requiresReferral: r.requires_referral !== false, // CT stĺpec nemá → vždy true
      durationSlots: Math.max(1, Number(r.duration_slots) || 3),
    })));
    // lekári: personál z settings (aj s e-mailmi), pacient cez public RPC bez e-mailov
    if (isStaff) {
      const { data, error } = await supabase.from("settings").select("value").eq("key", cfg.doctorsKey).maybeSingle();
      if (!error) {
        let list = []; try { list = JSON.parse(data?.value || "[]"); } catch { list = []; }
        setDoctors(normalizeDoctors(list)); markLoaded("doctors");
      }
    } else {
      const { data } = await supabase.rpc(R.doctors);
      setDoctors(normalizeDoctors(Array.isArray(data) ? data : []));
    }
    if (isStaff) {
      const { data, error } = await selectAllRows(() => supabase.from(T.orders).select("*", { count: "exact" }).order("slot_date").order("slot_time").order("id"));
      // výpadok nesmie vyzerať ako prázdny deň — ostáva posledný zoznam a hlási sa chyba
      if (error) throw new Error(error.message || "Nepodarilo sa načítať objednávky.");
      setOrders((data || []).map((r) => ({
        id: r.id, patientName: r.patient_name, birthDate: r.birth_date || "", insurance: r.insurance || "",
        phone: r.phone || "", email: r.email || "", reason: r.reason || "",
        exam: { typeId: r.exam_type_id || "", label: r.exam_label || "" },
        date: r.slot_date, time: (r.slot_time || "").slice(0, 5), doctor: r.doctor || "", status: r.status,
        statusNote: r.status_note || "", durationMin: r.duration_min == null ? 15 : Number(r.duration_min),
        rejectedAt: r.rejected_at || "",
        arrivedAt: r.arrived_at || "",
        createdAt: r.created_at || "",
        createdBy: r.created_by || "", // rucne-001: kto objednávku zadal ručne (prázdne = pacient online)
        notifyPatient: r.notify_patient !== false,
        requestedBy: r.requested_by || "", // ct-lekari-001: žiadosť lekára NÚSCH (meno, klapka)
        clinical: r.clinical && typeof r.clinical === "object" ? r.clinical : {},
        attachments: Array.isArray(r.attachments) ? r.attachments : [],
      })));
      markLoaded("orders");
      if (T.callbacks) {
        const [cbRes, smsRes] = await Promise.all([
          supabase.from(T.callbacks).select("*").order("created_at", { ascending: false }),
          cfg.callbackSmsKey ? supabase.from("settings").select("value").eq("key", cfg.callbackSmsKey).maybeSingle() : Promise.resolve({ data: null }),
        ]);
        if (!cbRes.error) setCallbacks((cbRes.data || []).map((r) => ({
          id: r.id, patientName: r.patient_name, phone: r.phone_raw || r.phone, phoneNorm: r.phone, pref: r.pref || "",
          source: r.source || "", status: r.status, statusNote: r.status_note || "", createdAt: r.created_at || "", updatedAt: r.updated_at || "",
        })));
        if (smsRes && !smsRes.error) setCallbackSmsTo(smsRes.data?.value || "");
        if (cbRes.error) throw new Error(cbRes.error.message || "Nepodarilo sa načítať spätné volania.");
      }
    } else {
      const { data, error } = await selectAllRows(() => supabase.rpc(R.booked, {}, { count: "exact" }).order("slot_date").order("slot_time"));
      if (!error) setOccupiedRemote((data || []).map((r) => ({ date: r.slot_date, time: (r.slot_time || "").slice(0, 5) })));
    }
    if (slotsRes.error) throw new Error(slotsRes.error.message || "Nepodarilo sa načítať termíny.");
  }, [isStaff, cfg]);
  const reload = useCallback(async () => {
    try { await reloadInner(); setLoadError(""); setLoadedAt(Date.now()); }
    catch (e) { setLoadError(e?.message || "Nepodarilo sa načítať dáta."); }
    finally { setLoading(false); }
  }, [reloadInner]);
  useEffect(() => { reload(); }, [reload]);

  // Aktuálnosť dát (audit UX 1): personál má realtime kanál (objednávky, termíny,
  // spätné volania) s krátkym debounce + poistku každú minútu; pacient obnovuje
  // každých 30 s a pri návrate do okna, aby nevidel už obsadené termíny.
  useEffect(() => {
    if (!supabase) return;
    const onFocus = () => reload();
    if (isStaff) {
      let timer = null;
      const bump = () => { clearTimeout(timer); timer = setTimeout(reload, 400); };
      let ch = supabase.channel(`${T.orders}-staff`)
        .on("postgres_changes", { event: "*", schema: "public", table: T.orders }, bump)
        .on("postgres_changes", { event: "*", schema: "public", table: T.slots }, bump);
      if (T.callbacks) ch = ch.on("postgres_changes", { event: "*", schema: "public", table: T.callbacks }, bump);
      ch.subscribe();
      const iv = setInterval(reload, 60000);
      window.addEventListener("focus", onFocus);
      return () => { clearTimeout(timer); supabase.removeChannel(ch); clearInterval(iv); window.removeEventListener("focus", onFocus); };
    }
    const iv = setInterval(reload, 30000);
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(iv); window.removeEventListener("focus", onFocus); };
  }, [isStaff, reload, T.orders, T.slots, T.callbacks]);

  // obsadené 5-min bunky (rozvinuté podľa trvania) — pre pacientsky kalendár
  const expandCells = (o) => {
    const [h, m] = (o.time || "00:00").split(":").map(Number);
    const n = Math.max(1, Math.round((o.durationMin || 15) / 5));
    return Array.from({ length: n }, (_, i) => {
      const t = h * 60 + m + i * 5;
      return { date: o.date, time: `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}` };
    });
  };
  const occupied = useMemo(() => (isSupabaseConfigured && !isStaff
    ? occupiedRemote
    : orders.filter((o) => o.status !== "rejected").flatMap(expandCells)), [isStaff, occupiedRemote, orders]);

  // personál otvorí termíny (5-min mriežka ako USG)
  const openWindow = async ({ dateFrom, dateTo, timeFrom, timeTo, doctor = "", skipWeekends = true }) => {
    if (!dateFrom || !dateTo || dateFrom > dateTo) throw new Error("Zadajte platný rozsah dní — „deň do“ nesmie byť pred „deň od“.");
    const align5 = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      if (Number.isNaN(h) || Number.isNaN(m)) return t;
      const tot = Math.round((h * 60 + m) / 5) * 5;
      return `${String(Math.floor(tot / 60)).padStart(2, "0")}:${String(tot % 60).padStart(2, "0")}`;
    };
    const times = genSlots(align5(timeFrom), align5(timeTo), 5);
    if (times.length === 0) throw new Error("Zadajte platné časové okno — „čas do“ musí byť neskôr ako „čas od“.");
    const days = [];
    const todayIso = toISODate(new Date());
    const d = new Date(`${dateFrom}T12:00:00`); const end = new Date(`${dateTo}T12:00:00`);
    while (d <= end) { const dow = d.getDay(); const iso = toISODate(d); if (iso >= todayIso && (!skipWeekends || (dow !== 0 && dow !== 6))) days.push(iso); d.setDate(d.getDate() + 1); }
    if (dateTo < todayIso) throw new Error("Minulé dni nemožno otvoriť.");
    if (days.length === 0) throw new Error("V rozsahu nie je žiadny deň na otvorenie (soboty a nedele sa preskakujú).");
    if (days.length > 92) throw new Error("Naraz možno otvoriť najviac 92 dní — skontrolujte dátumy.");
    if (!supabase) {
      const next = { ...loadJson(K.slots, {}) };
      days.forEach((iso) => {
        const byTime = new Map((next[iso] || []).map((s) => [s.time, s]));
        times.forEach((t) => { if (!byTime.has(t)) byTime.set(t, { time: t, doctor }); });
        next[iso] = [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
      });
      localStorage.setItem(K.slots, JSON.stringify(next)); setOpenSlots(next); return;
    }
    const rows = [];
    days.forEach((iso) => times.forEach((t) => rows.push({ slot_date: iso, slot_time: t, doctor })));
    const { error } = await supabase.from(T.slots).upsert(rows, { onConflict: "slot_date,slot_time", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    await reload();
  };

  const closeSlot = async (date, time) => {
    if (!supabase) {
      const next = { ...loadJson(K.slots, {}) };
      next[date] = (next[date] || []).filter((s) => s.time !== time);
      localStorage.setItem(K.slots, JSON.stringify(next)); setOpenSlots(next); return;
    }
    // cez server: bunku, ktorú si medzitým objednal pacient, nezavrie
    const { error } = await supabase.rpc(R.closeFree, { p_date: date, p_times: [time] });
    if (error) throw new Error(error.message);
    await reload();
  };

  // zavrieť viac voľných buniek naraz (blok / celý deň / rozsah)
  const closeSlots = async (date, times) => {
    const list = [...new Set(times || [])];
    if (list.length === 0) return;
    if (!supabase) {
      const next = { ...loadJson(K.slots, {}) };
      const rm = new Set(list);
      next[date] = (next[date] || []).filter((s) => !rm.has(s.time));
      localStorage.setItem(K.slots, JSON.stringify(next)); setOpenSlots(next); return;
    }
    // server maže len bunky, ktoré nepokrýva aktívna objednávka (angio-015) — aj keď je
    // stav v prehliadači neaktuálny, pacientovi sa termín nezavrie pod rukami
    const { error } = await supabase.rpc(R.closeFree, { p_date: date, p_times: list });
    if (error) throw new Error(error.message);
    await reload();
  };

  const readAsDataUrl = (file) => new Promise((resolve, reject) => {
    const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(new Error("Súbor sa nepodarilo načítať.")); r.readAsDataURL(file);
  });

  const createOrder = async (order, files = []) => {
    if (!supabase) {
      if (cfg.smsVerifyKey && loadSmsVerifyDemo() && !isStaff && order.verifyToken !== "demo-token") {
        throw new Error("Telefónne číslo nie je overené. Nechajte si poslať SMS kód a zadajte ho.");
      }
      const item = (loadJson(K.pricelist, cfg.defaultPricelist)).find((p) => p.id === order.examTypeId);
      const attachments = [];
      for (const f of files) {
        if (f.size > 5 * 1024 * 1024) throw new Error(`Súbor ${f.name}: v demo režime je maximum 5 MB.`);
        attachments.push({ name: f.name, dataUrl: await readAsDataUrl(f) });
      }
      const rec = { ...order, status: "new", exam: { typeId: order.examTypeId, label: item?.label || "" },
        durationMin: (item?.durationSlots || 3) * 5, attachments, createdAt: new Date().toISOString() };
      const list = [...loadJson(K.orders, []), rec];
      localStorage.setItem(K.orders, JSON.stringify(list)); setOrders(list); return order.id;
    }
    // nahratie príloh do spoločného storage bucketu 'prilohy' (cesta = <ID objednávky>/)
    const attachments = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const safe = f.name.replace(/[^\w.\-]+/g, "_").slice(-80);
      const path = `${order.id}/${i}-${safe}`;
      await uploadAttachment(path, f);
      attachments.push({ name: f.name, path });
    }
    const { error } = await supabase.rpc(R.create, {
      p_id: order.id, p_exam_type_id: order.examTypeId, p_patient_name: order.patientName, p_birth_date: order.birthDate || null,
      p_insurance: order.insurance || "", p_phone: order.phone, p_email: order.email || "",
      p_reason: order.reason || "", p_slot_date: order.date, p_slot_time: order.time, p_attachments: attachments,
      // p_verify_token existuje až po angio-005 — posiela sa len keď je overovanie zapnuté
      ...(cfg.smsVerifyKey && smsVerify ? { p_verify_token: order.verifyToken || null } : {}),
    });
    if (error) {
      const taken = error.code === "23505" || error.code === "23P01" || /obsaden/i.test(error.message || "");
      if (taken) { await reload(); const e = new Error("Vybraný termín bol medzičasom obsadený. Vyberte iný."); e.code = "SLOT_TAKEN"; throw e; }
      throw patientDbError(error);
    }
    await reload();
    return order.id;
  };

  // ručné pridanie pacienta personálom (rucne-001): bez SMS overenia a žiadanky, hneď potvrdené
  const createStaffOrder = async (o) => {
    if (!supabase) {
      const item = (loadJson(K.pricelist, cfg.defaultPricelist)).find((p) => p.id === o.examTypeId);
      const durationMin = Math.max(1, item?.durationSlots || 3) * 5;
      const cells = expandCells({ date: o.date, time: o.time, durationMin }).map((c) => c.time);
      const list = loadJson(K.orders, []);
      const clash = list.some((x) => x.status !== "rejected" && x.date === o.date && expandCells(x).some((c) => cells.includes(c.time)));
      if (clash) throw new Error("V tomto čase je už objednaný iný pacient. Vyberte iný čas.");
      const cellDoctor = (loadJson(K.slots, {})[o.date] || []).find((c) => c.time === o.time)?.doctor || "";
      const id = `${T.orders === "ct_orders" ? "CT" : "ANG"}-${Math.random().toString(36).slice(2, 12).toUpperCase()}`;
      const rec = { id, patientName: o.patientName, birthDate: o.birthDate, insurance: o.insurance || "", phone: o.phone, email: o.email || "",
        reason: o.reason || "", examTypeId: o.examTypeId, exam: { typeId: o.examTypeId, label: item?.label || "" }, date: o.date, time: o.time,
        doctor: o.doctor || cellDoctor, status: "confirmed", statusNote: "", durationMin, attachments: [], createdAt: new Date().toISOString(),
        createdBy: "personál (demo)", notifyPatient: o.notify !== false };
      const next = [...list, rec];
      localStorage.setItem(K.orders, JSON.stringify(next)); setOrders(next); return id;
    }
    const { data, error } = await supabase.rpc(R.staffCreate, {
      p_exam_type_id: o.examTypeId, p_patient_name: o.patientName, p_birth_date: o.birthDate || null, p_insurance: o.insurance || "",
      p_phone: o.phone, p_email: o.email || "", p_reason: o.reason || "", p_slot_date: o.date, p_slot_time: o.time,
      p_doctor: o.doctor || "", p_notify: o.notify !== false,
    });
    if (error) {
      if (error.code === "PGRST202") throw new Error("Ručné pridávanie ešte nie je zapnuté v databáze (spustite supabase/rucne-001.sql).");
      throw new Error(error.message);
    }
    await reload();
    return data;
  };

  const openAttachment = async (att) => {
    if (att?.dataUrl) { const a = document.createElement("a"); a.href = att.dataUrl; a.download = att.name || "priloha"; a.click(); return; }
    if (att?.path && supabase) {
      const { data, error } = await supabase.storage.from("prilohy").createSignedUrl(att.path, 300);
      if (error) throw new Error(error.message);
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    }
  };

  const setStatus = async (id, status, statusNote = "") => {
    if (!supabase) {
      const list = loadJson(K.orders, []).map((o) => (o.id === id
        ? { ...o, status, statusNote, rejectedAt: status === "rejected" ? new Date().toISOString() : "" } : o));
      localStorage.setItem(K.orders, JSON.stringify(list)); setOrders(list); return;
    }
    const { data, error } = await supabase.from(T.orders).update({ status, status_note: statusNote })
      .eq("id", id).in("status", STATUS_FROM[status] || []).select("id");
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) { await reload(); throw new Error(STATUS_STALE); }
    await reload();
  };

  // Úprava údajov pacienta v objednávke (v144) — meno, dátum narodenia, telefón, e-mail,
  // poisťovňa; poznámka len pri ručne zadanej objednávke (f.reason). Pacientovi sa nič neposiela.
  const updatePatient = async (id, f) => {
    if (!supabase) {
      const list = loadJson(K.orders, []).map((o) => (o.id === id ? {
        ...o, patientName: f.name, birthDate: f.birthDate || "", phone: f.phone, email: f.email, insurance: f.insurance || "",
        ...("reason" in f ? { reason: f.reason } : {}),
      } : o));
      localStorage.setItem(K.orders, JSON.stringify(list)); setOrders(list); return;
    }
    const patch = { patient_name: f.name, birth_date: f.birthDate || null, phone: f.phone, email: f.email || "", insurance: f.insurance || "" };
    if ("reason" in f) patch.reason = f.reason || "";
    const { data, error } = await supabase.from(T.orders).update(patch).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) throw new Error("Údaje sa nepodarilo uložiť — objednávka už neexistuje alebo k nej nemáte prístup.");
    await reload();
  };

  const reschedule = async (id, date, time) => {
    if (!supabase) {
      const list = loadJson(K.orders, []).map((o) => (o.id === id ? { ...o, date, time, statusNote: "Presunuté pracoviskom" } : o));
      localStorage.setItem(K.orders, JSON.stringify(list)); setOrders(list); return;
    }
    const { error } = await supabase.rpc(R.reschedule, { p_id: id, p_slot_date: date, p_slot_time: time });
    if (error) throw new Error(error.message);
    await reload();
  };

  const savePricelist = async (list) => {
    if (list.length === 0) throw new Error("Zoznam vyšetrení nemôže byť prázdny.");
    if (!loaded.pricelist) throw new Error(NOT_LOADED);
    if (!supabase) { localStorage.setItem(K.pricelist, JSON.stringify(list)); setPricelist(list); return; }
    const rows = list.map((it, i) => ({ id: it.id, label: it.label, instructions: it.instructions || "",
      ...(cfg.extendedPricelist ? { description: it.description || "", about: it.about || "", requires_referral: it.requiresReferral !== false } : {}),
      duration_slots: Math.max(1, it.durationSlots || 3), active: true, sort_order: i }));
    const { error } = await supabase.from(T.pricelist).upsert(rows, { onConflict: "id" });
    if (error) throw new Error(error.message);
    if (rows.length > 0) {
      const ids = rows.map((r) => `"${String(r.id).replace(/"/g, "")}"`).join(",");
      const { error: e2 } = await supabase.from(T.pricelist).update({ active: false }).not("id", "in", `(${ids})`);
      if (e2) throw new Error(e2.message);
    }
    await reload();
  };

  const saveDoctors = async (list) => {
    if (!loaded.doctors) throw new Error(NOT_LOADED);
    if (!supabase) { localStorage.setItem(K.doctors, JSON.stringify(list)); setDoctors(normalizeDoctors(list)); return; }
    const { error } = await supabase.from("settings").upsert([{ key: cfg.doctorsKey, value: JSON.stringify(list || []) }], { onConflict: "key" });
    if (error) throw new Error(error.message);
    await reload();
  };

  const saveNotes = async (text) => {
    if (!cfg.notesKey) return;
    if (!loaded.notes) throw new Error(NOT_LOADED);
    const value = String(text || "");
    if (!supabase) { localStorage.setItem(K.notes, value); setNotes(value); return; }
    const { error } = await supabase.from("settings").upsert([{ key: cfg.notesKey, value }], { onConflict: "key" });
    if (error) throw new Error(error.message);
    await reload();
  };

  const saveSmsVerify = async (on) => {
    if (!cfg.smsVerifyKey) return;
    if (!loaded.notes) throw new Error(NOT_LOADED);
    const value = on ? "on" : "off";
    if (!supabase) { localStorage.setItem(K.smsVerify, value); setSmsVerify(on); return; }
    const { error } = await supabase.from("settings").upsert([{ key: cfg.smsVerifyKey, value }], { onConflict: "key" });
    if (error) throw new Error(error.message);
    await reload();
  };

  // OTP: demo režim používa pevný kód 123456 a token "demo-token"
  const sendOtp = async (phone) => {
    if (!supabase) { sessionStorage.setItem("angioDemoOtp", "123456"); return { demoCode: "123456" }; }
    const { error } = await supabase.rpc(R.sendOtp, { p_phone: phone });
    if (error) throw patientDbError(error);
    return {};
  };
  const verifyOtp = async (phone, code) => {
    if (!supabase) {
      if (String(code || "").trim() === sessionStorage.getItem("angioDemoOtp")) return { ok: true, token: "demo-token" };
      return { ok: false, error: "Nesprávny kód. Skúste znova." };
    }
    const { data, error } = await supabase.rpc(R.verifyOtp, { p_phone: phone, p_code: code });
    if (error) throw patientDbError(error);
    return data && typeof data === "object" ? data : { ok: false, error: "Overenie zlyhalo." };
  };

  const lookupOrder = async (id, phone) => {
    const digits = (phone || "").replace(/\D/g, "");
    if (!id || digits.length < 9) return null;
    if (!supabase) {
      const o = orders.find((x) => x.id.toUpperCase() === id.toUpperCase() && x.phone.replace(/\D/g, "").slice(-9) === digits.slice(-9));
      return o || null;
    }
    const { data, error } = await supabase.rpc(R.lookup, { p_id: normOrderId(id), p_phone: phone });
    if (error) throw patientDbError(error);
    return data ? { id: data.id, status: data.status, date: data.slot_date, time: (data.slot_time || "").slice(0, 5), doctor: data.doctor || "",
      exam: { typeId: data.exam_type_id || "", label: data.exam_label || "" }, durationMin: Number(data.duration_min) || 15 } : null;
  };

  // zmena termínu pacientom (číslo objednávky + telefón) — angio-007; potvrdená → nová
  const patientReschedule = async (id, phone, date, time) => {
    const digits = (phone || "").replace(/\D/g, "").slice(-9);
    if (!supabase) {
      const list = loadJson(K.orders, []);
      const i = list.findIndex((x) => x.id.toUpperCase() === String(id).toUpperCase() && x.phone.replace(/\D/g, "").slice(-9) === digits);
      if (i < 0) throw new Error("Objednávku sme nenašli. Skontrolujte číslo a telefón.");
      if (!["new", "confirmed"].includes(list[i].status)) throw new Error("Túto objednávku už nie je možné meniť.");
      if (new Date(`${list[i].date}T${list[i].time}:00`) - Date.now() < 24 * 3600 * 1000) throw new Error("Termín možno online zmeniť najneskôr 24 hodín vopred. V naozaj nutnom prípade nám napíšte SMS na 0949 000 677 (uveďte číslo objednávky) – ozveme sa vám späť.");
      list[i] = { ...list[i], date, time, status: "new", statusNote: `Termín zmenil pacient (pôvodne ${list[i].date} ${list[i].time})` };
      localStorage.setItem(K.orders, JSON.stringify(list)); setOrders(list); return;
    }
    const { error } = await supabase.rpc(R.patientReschedule, { p_id: normOrderId(id), p_phone: phone, p_slot_date: date, p_slot_time: time });
    if (error) throw patientDbError(error);
    await reload();
  };

  const cancelOrder = async (id, phone) => {
    if (!supabase) { await setStatus(id, "rejected", "Zrušené pacientom"); return; }
    const { data, error } = await supabase.rpc(R.cancel, { p_id: normOrderId(id), p_phone: phone });
    if (error) throw patientDbError(error);
    await reload();
    return data !== false; // false = databáza nič nezrušila (objednávka medzičasom zmenila stav)
  };

  // „Zavolajte mi späť": pacient (bez prihlásenia) → RPC; demo: localStorage
  const requestCallback = async ({ name, phone, pref = "", source = "angio1" }) => {
    if (!supabase) {
      const nm = String(name || "").trim().replace(/\s+/g, " "), ph = String(phone || "").trim();
      if (nm.length < 3) throw new Error("Zadajte prosím meno a priezvisko.");
      if (phoneProblem(ph)) throw new Error(phoneProblem(ph));
      const list = loadJson(K.callbacks, []);
      const id = "ZV-" + Math.random().toString(16).slice(2, 10).toUpperCase();
      list.unshift({ id, patientName: nm, phone: ph, phoneNorm: normalizePhone(ph).replace(/\D/g, ""), pref, source, status: "new", statusNote: "", createdAt: new Date().toISOString(), updatedAt: "" });
      localStorage.setItem(K.callbacks, JSON.stringify(list));
      return { ok: true, id };
    }
    const { data, error } = await supabase.rpc(R.requestCallback, { p_name: name, p_phone: phone, p_pref: pref, p_source: source });
    if (error) throw new Error(error.message);
    return data || { ok: true };
  };
  const setCallbackStatus = async (id, status, statusNote = "") => {
    if (!supabase) {
      const list = loadJson(K.callbacks, []).map((c) => (c.id === id ? { ...c, status, statusNote, updatedAt: new Date().toISOString() } : c));
      localStorage.setItem(K.callbacks, JSON.stringify(list)); setCallbacks(list); return;
    }
    const { data, error } = await supabase.from(T.callbacks).update({ status, status_note: statusNote }).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) { await reload(); throw new Error("Žiadosť už neexistuje alebo k nej nemáte prístup."); }
    await reload();
  };
  const saveCallbackSmsTo = async (value) => {
    const v = String(value || "").trim();
    if (!supabase) { localStorage.setItem(K.callbackSmsTo, v); setCallbackSmsTo(v); return; }
    const { error } = await supabase.from("settings").upsert([{ key: cfg.callbackSmsKey, value: v }], { onConflict: "key" });
    if (error) throw new Error(error.message);
    await reload();
  };
  const newCallbackCount = callbacks.filter((c) => c.status === "new").length;

  const pendingCount = orders.filter((o) => o.status === "new" && o.date >= toISODate(new Date())).length; // minulé sú medzi neuzavretými

  return {
    isSupabase: isSupabaseConfigured, loading, loaded, loadError, loadedAt, openSlots, orders, occupied, pricelist, doctors, notes, smsVerify, pendingCount,
    openWindow, closeSlot, closeSlots, createOrder, createStaffOrder, setStatus, reschedule, updatePatient, savePricelist, saveDoctors, saveNotes,
    saveSmsVerify, sendOtp, verifyOtp, patientReschedule,
    // spätné volania len pre ambulancie s tabuľkou (angio); CT/USG dostanú null
    callbacks, newCallbackCount, callbackSmsTo,
    requestCallback: T.callbacks ? requestCallback : null,
    setCallbackStatus: T.callbacks ? setCallbackStatus : null,
    saveCallbackSmsTo: T.callbacks && cfg.callbackSmsKey ? saveCallbackSmsTo : null,
    lookupOrder, cancelOrder, openAttachment, reload,
  };
}
