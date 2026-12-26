import { useState, useEffect, useMemo, useRef } from "react";
import { useMsg, showToast } from "./toast.jsx";
import { STATUS_TONES, inputCls as sharedInputCls } from "./ui.jsx";
import { paymentReady, paymentStatus, PAYMENT_PENDING_TEXT } from "./iban.js";
import { guardFor, ensureHumanPass, prewarmHumanPass, honeypotProps } from "./botguard.js";
import { encode, PaymentOptions, CurrencyCode } from "bysquare/pay";
import QRCode from "qrcode";
import { StaffAddOrder } from "./staffAdd.jsx";
import { printDayProgram, exportDayProgram, DayProgramActions } from "./printProgram.jsx";
import { saveFile } from "./download.js";
import { PatientEdit, PatientEditButton } from "./patientEdit.jsx";
import { DayMailSettings } from "./dayMail.jsx";
import { DelaySms } from "./delaySms.jsx";
import { LoadGate, UnclosedPast, confirmStale, plural, useTab, useToday } from "./staffUi.jsx";
import { matchesQuery } from "./search.js";
import { normalizePhone, phoneProblem } from "./phone.js";
import { MAX_FILES, MAX_FILE_MB, addFiles, UrgentNote, useWizardBack, useLeaveWarning, findLostOrder } from "./patientForm.jsx";
import { BigHero, ServiceTiles, IconProbe, IconStethoscope, IconChat, IconFoot, NEW_LOOK } from "./hero.jsx";

// --- 1. KONFIGURÁCIA ---

const USG_ORDERS_KEY = "usgOrders_v1";
const USG_OPEN_SLOTS_KEY = "usgOpenSlots_v2";
const USG_SETTINGS_KEY = "usgSettings_v1";
const USG_PRICELIST_KEY = "usgPricelist_v2";

// Cenník platených USG vyšetrení v rámci doplnkových ordinačných hodín (NÚSCH, a.s., platnosť od 01.03.2026)
// priceSelf = samoplatca cena s DPH, priceReferral = doplatok + žiadanka cena s DPH (null = so žiadankou nedostupné)
// Štandardná príprava na vyšetrenie — predloha, ktorú si pracovisko môže
// upraviť v Nastaveniach (cenník → stĺpec inštrukcie). Vkladá sa do
// potvrdzovacieho e-mailu pacientovi.
const PREP_FASTING = "Príďte nalačno (min. 6 hodín nejedzte). Deň vopred vynechajte nadúvajúce jedlá (strukoviny, kapustu, čerstvé pečivo) a sýtené nápoje. Ranné lieky zapite malým množstvom vody. 2 hodiny pred vyšetrením vypite cca 0,5 l neperlivej vody. Pred vyšetrením nefajčite a nežujte žuvačku.";
const PREP_BLADDER = "Hodinu pred vyšetrením vypite 0,5–0,7 l tekutín a nemočte — vyšetrenie vyžaduje naplnený močový mechúr.";
const PREP_NONE_NECK = "Osobitná príprava nie je potrebná. Zvoľte si voľný odev okolo krku (rozopínateľný golier), šperky z krku nechajte doma.";
const PREP_NONE_LIMBS = "Osobitná príprava nie je potrebná. Zvoľte si pohodlný odev, ktorý sa dá ľahko vyzliecť z vyšetrovaných končatín.";
const PREP_DOCS = "Prineste si všetku dostupnú zdravotnú dokumentáciu, CD/USB so snímkami z predchádzajúcich vyšetrení a aktuálny zoznam užívaných liekov.";

export const standardInstructions = {
  abdomen: PREP_FASTING,
  kidneys: PREP_BLADDER,
  pelvis: PREP_BLADDER,
  soft: "Osobitná príprava nie je potrebná.",
  thyroid: PREP_NONE_NECK,
  neck: PREP_NONE_NECK,
  carotid: PREP_NONE_NECK,
  upper1: PREP_NONE_LIMBS,
  upper2: PREP_NONE_LIMBS,
  lower1: PREP_NONE_LIMBS,
  lower2: PREP_NONE_LIMBS,
  renal: PREP_FASTING,
  aorta: PREP_FASTING,
  tos: PREP_NONE_LIMBS,
  complete_vessels: PREP_NONE_LIMBS,
  compressions: PREP_FASTING + " " + PREP_DOCS,
  consultation: PREP_DOCS,
};

const defaultPricelist = [
  // cievne vyšetrenia navrchu — poradie si pracovisko mení v Nastaveniach
  { id: "carotid", label: "Dopplerova ultrasonografia extrakraniálnych mozgových tepien (karotíd a vertebrálnych artérií)", priceSelf: 50, priceReferral: 30 },
  { id: "lower1", label: "Dopplerova ultrasonografia žíl alebo tepien dolných končatín (jedna končatina)", priceSelf: 40, priceReferral: 30 },
  { id: "lower2", label: "Dopplerova ultrasonografia žíl alebo tepien dolných končatín (obe končatiny)", priceSelf: 50, priceReferral: 30 },
  { id: "upper1", label: "Dopplerova ultrasonografia žíl alebo tepien horných končatín (jedna končatina)", priceSelf: 40, priceReferral: 30 },
  { id: "upper2", label: "Dopplerova ultrasonografia žíl alebo tepien horných končatín (obe končatiny)", priceSelf: 50, priceReferral: 30 },
  { id: "tos", label: "Dopplerova ultrasonografia na vylúčenie TOS (žilový alebo tepnový typ)", priceSelf: 100, priceReferral: 30 },
  { id: "renal", label: "USG brucha s vyšetrením renálnych artérií", priceSelf: 60, priceReferral: 30 },
  { id: "aorta", label: "USG brucha s vyšetrením brušnej aorty", priceSelf: 50, priceReferral: 30 },
  { id: "complete_vessels", label: "Kompletné sonografické vyšetrenie ciev (tepny a žily krku, dolných končatín a brušnej aorty)", priceSelf: 100, priceReferral: null },
  { id: "compressions", label: "Kompletné sonografické vyšetrenie abdominálnych cievnych kompresií + konzultácia", priceSelf: 350, priceReferral: null },
  { id: "abdomen", label: "USG brucha a brušnej dutiny", priceSelf: 45, priceReferral: 30 },
  { id: "kidneys", label: "USG obličiek a močového mechúra", priceSelf: 40, priceReferral: 30 },
  { id: "pelvis", label: "USG orgánov malej panvy", priceSelf: 40, priceReferral: 30 },
  { id: "soft", label: "USG mäkkých tkanív", priceSelf: 40, priceReferral: 30 },
  { id: "thyroid", label: "USG štítnej žľazy", priceSelf: 40, priceReferral: 30 },
  { id: "neck", label: "USG orgánov krku (štítna žľaza, slinné žľazy, lymfatické uzliny)", priceSelf: 50, priceReferral: 30 },
  { id: "consultation", label: "USG vyšetrenie a komplexná rádiologická konzultácia prinesených materiálov", priceSelf: 90, priceReferral: null },
];
// čerstvé inštalácie a demo majú štandardnú prípravu predvyplnenú
defaultPricelist.forEach((p) => { p.instructions = standardInstructions[p.id] || ""; p.durationSlots = Math.max(2, p.durationSlots || 2); });

function normalizePricelist(list) {
  if (Array.isArray(list) && list.length > 0 && list.every((i) => i && typeof i.priceSelf === "number")) {
    return list;
  }
  return defaultPricelist;
}

export const insuranceOptions = [
  { id: "25", label: "25 - VšZP" },
  { id: "24", label: "24 - Dôvera" },
  { id: "27", label: "27 - Union" },
  { id: "other", label: "Iná / bez poistenia" },
];

// Farby stavov sú spoločné pre USG, angio aj CT (src/ui.jsx STATUS_TONES):
// nová = jantárová, potvrdená = modrá, vykonaná = zelená, zrušená = červená, neprišiel = sivá.
const usgStatuses = {
  new: { label: "Nová", badge: STATUS_TONES.new.chip, border: STATUS_TONES.new.accent },
  confirmed: { label: "Potvrdená", badge: STATUS_TONES.confirmed.chip, border: STATUS_TONES.confirmed.accent },
  rejected: { label: "Zrušená", badge: STATUS_TONES.rejected.chip, border: STATUS_TONES.rejected.accent },
  done: { label: "Vykonaná", badge: STATUS_TONES.done.chip, border: STATUS_TONES.done.accent },
  noshow: { label: "Neprišiel", badge: STATUS_TONES.noshow.chip, border: STATUS_TONES.noshow.accent },
};

// Jednotný farebný jazyk stavu objednávky v kalendári a prehľade:
// jantárová = nezaplatená, svetlomodrá = zaplatená (čaká na potvrdenie),
// plná modrá = potvrdená a zaplatená, sivá = vybavená (vykonaná/neprišiel).
export function orderTone(order) {
  const unpaid = !order.paid && order.price > 0;
  if (order.status === "done" || order.status === "noshow") {
    return { cls: "bg-soft border-line text-muted", accent: "border-l-line", label: "vybavená" };
  }
  if (unpaid) {
    return { cls: "bg-warn-soft border-warn/30 text-warn", accent: "border-l-warn", label: "nezaplatená" };
  }
  if (order.status === "new") {
    return { cls: "bg-brand-soft border-brand text-brand", accent: "border-l-brand", label: "zaplatená — čaká na potvrdenie" };
  }
  return { cls: "bg-brand border-brand-dark text-white", accent: "border-l-brand", label: "potvrdená a zaplatená" };
}

const defaultSettings = {
  // IBAN sa z aplikácie nenastavuje (audit vlna 8): zdroj je payment_identity
  // v databáze; bez platného a pripnutého IBAN-u sa QR pacientovi nezobrazí
  iban: "",
  beneficiary: "NÚSCH, a.s.",
  doctors: [], // mená lekárov priraditeľných k termínom
  // doplatkové termíny (so žiadankou) sa ponúkajú až od tohto času;
  // prázdne = bez obmedzenia
  referralFrom: "",
  // overenie telefónu SMS kódom pri objednaní (usg-otp-001)
  smsVerify: false,
  // fakturačné údaje dodávateľa — kým nie sú vyplnené, faktúry sa nevystavujú
  invoiceName: "",
  invoiceAddress: "",
  invoiceIco: "",
  invoiceDic: "",
  invoiceOr: "",
  invoicePzs: "",
};

export function generateWindowSlots(fromTime, toTime, stepMinutes) {
  const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const from = toMin(fromTime);
  const to = toMin(toTime);
  const step = Number(stepMinutes);
  const slots = [];
  if (!step || step < 5 || from >= to) return slots;
  for (let m = from; m + step <= to; m += step) {
    slots.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  return slots;
}

// --- 2. POMOCNÉ FUNKCIE ---

function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateHuman(isoDate) {
  if (!isoDate) return "";
  const s = new Date(`${isoDate}T12:00:00`).toLocaleDateString("sk-SK", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  return s.charAt(0).toUpperCase() + s.slice(1); // „Pondelok 20. októbra 2026" — mesiace po slovensky malým
}

function formatDateShort(isoDate) {
  return new Date(`${isoDate}T12:00:00`).toLocaleDateString("sk-SK", {
    weekday: "short", day: "numeric", month: "numeric",
  });
}

function formatPrice(price) {
  return `${price.toFixed(2).replace(".", ",")} €`;
}

function loadJson(key, fallback) {
  try {
    const stored = localStorage.getItem(key);
    if (stored) return JSON.parse(stored);
  } catch (e) {
    console.error(`Nepodarilo sa načítať ${key}`, e);
  }
  return fallback;
}

function isSlotOccupying(order) {
  return order.status !== "rejected";
}

// Základná bunka rozvrhu v minútach. Trvanie vyšetrenia v cenníku
// je násobkom tejto hodnoty a obsadenosť sa počíta po týchto bunkách.
export const BASE_SLOT_MIN = 5;

// Telefón do jednotného tvaru +421… — pacienti zadávajú číslo aj bez
// úvodnej nuly či predvoľby; SMS brána potrebuje medzinárodný formát.
// Dátum narodenia: pacient píše číslice (DD.MM.RRRR), bodky sa dopĺňajú samy.
// Natívny <input type="date"> otvára kalendár od dnešného dňa — pre rok narodenia
// 1950 je to desiatky klikov. onChange dostane ISO (RRRR-MM-DD), pri neúplnom
// alebo neplatnom dátume "" (existujúce kontroly „Zadajte dátum narodenia" platia).
export function BirthDateInput({ value, onChange, className = "", ...rest }) {
  const isoToText = (iso) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
  const [text, setText] = useState(() => isoToText(value));
  const [hint, setHint] = useState("");
  const emitted = useRef(value || "");
  // zmena zvonku (reset formulára, predvyplnenie) → prevziať; vlastné zmeny ignorovať
  useEffect(() => { if ((value || "") !== emitted.current) { emitted.current = value || ""; setText(isoToText(value)); setHint(""); } }, [value]);
  const emit = (iso) => { emitted.current = iso; onChange(iso); };
  const handle = (e) => {
    const raw = e.target.value;
    let d;
    if (/[.,/\- ]/.test(raw)) {
      // písané s oddeľovačmi (5.5.1958) → deň a mesiac doplniť nulou, keď je časť ukončená oddeľovačom
      const parts = raw.split(/[.,/\- ]+/);
      const closed = (i) => i < parts.length - 1;
      const two = (v, i) => { const n = (v || "").replace(/\D/g, ""); return n.length === 1 && closed(i) ? "0" + n : n; };
      d = (two(parts[0], 0) + two(parts[1], 1) + parts.slice(2).join("").replace(/\D/g, "")).slice(0, 8);
    } else d = raw.replace(/\D/g, "").slice(0, 8);
    const t = d.slice(0, 2) + (d.length > 2 ? "." + d.slice(2, 4) : "") + (d.length > 4 ? "." + d.slice(4, 8) : "");
    setText(t);
    if (d.length < 8) { setHint(""); if (emitted.current) emit(""); return; }
    const day = +d.slice(0, 2), mon = +d.slice(2, 4), yr = +d.slice(4, 8);
    const dt = new Date(Date.UTC(yr, mon - 1, day));
    const ok = yr >= 1900 && mon >= 1 && mon <= 12 && day >= 1 && dt.getUTCDate() === day && dt.getUTCMonth() === mon - 1 && dt.getTime() <= Date.now();
    if (!ok) { setHint("Skontrolujte dátum — zadajte deň.mesiac.rok, napr. 15.05.1958."); if (emitted.current) emit(""); return; }
    setHint("");
    emit(`${yr}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  };
  return (
    <>
      <input type="text" inputMode="numeric" autoComplete="off" placeholder="DD.MM.RRRR" maxLength={10} value={text} onChange={handle}
        onBlur={() => { const n = text.replace(/\D/g, "").length; if (n > 0 && n < 8) setHint("Zadajte celý dátum v tvare DD.MM.RRRR (rok štyrmi číslicami), napr. 15.05.1958."); }}
        className={className} aria-describedby={hint ? "birth-hint" : undefined} data-testid="birth-date" {...rest} />
      {hint && <p id="birth-hint" className="text-xs text-danger mt-1">{hint}</p>}
    </>
  );
}

export { normalizePhone } from "./phone.js";

// Ponuka ZAČIATKOV pre pacienta: z voľných súvislých úsekov (rovnaký
// lekár, žiadna bunka obsadená) sa ponúkajú časy natesno od začiatku
// úseku (start, start+D, start+2D…) a z celého dňa len NAJSKORŠIE 3.
// Takto sa okná zapĺňajú od začiatku a nevznikajú diery. Používa nová
// objednávka aj zmena termínu pacientom.
export const OFFERED_PER_DAY = 3;

// Bunka do CSV: uvodzovky + ochrana proti CSV/formula injection —
// hodnotu začínajúcu = + - @ (aj po medzere/taboch) predznačíme
// apostrofom, aby ju Excel/LibreOffice nevyhodnotil ako vzorec.
export function csvCell(v) {
  let s = String(v ?? "");
  if (/^[\s]*[=+\-@]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

// Náhodné číslo objednávky — 13 znakov base32 (~65 bitov entropie), aby
// cudzie objednávky nešlo uhádnuť/enumerovať (predtým to bol Date.now()).
export function newOrderId() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; // Crockford-like base32, bez 0/1/O/I
  const bytes = new Uint8Array(13);
  (window.crypto || window.msCrypto).getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += alphabet[bytes[i] % 32];
  return `USG-${s}`;
}
// minTime: doplatkové termíny (so žiadankou) sa ponúkajú až od času
// nastaveného pracoviskom (doplnkové ordinačné hodiny); prázdne = bez obmedzenia
export function computeOfferedSlots({ openSlots, takenSet, doctors, examTypeId, durationMin, iso, minTime = "", limit = OFFERED_PER_DAY }) {
  const open = (openSlots[iso] || []).slice().sort((a, b) => a.time.localeCompare(b.time));
  const durMin = Math.max(10, durationMin || 10);

  const runs = [];
  open.forEach((cell) => {
    if (takenSet.has(cell.time)) return;
    if (examTypeId && !doctorDoesExam(doctors, cell.doctor, examTypeId)) return;
    const last = runs[runs.length - 1];
    if (last && last.doctor === cell.doctor && addMinutes(last.start, last.len * BASE_SLOT_MIN) === cell.time) {
      last.len += 1;
    } else {
      runs.push({ start: cell.time, doctor: cell.doctor, len: 1 });
    }
  });

  const candidates = [];
  runs.forEach((run) => {
    // Beh orežeme na minTime (doplnkové hodiny / dnešný čas) EŠTE PRED
    // packingom — inak by sa mriežka kotvila na začiatok behu a čas
    // presne od minTime (napr. 14:00) by sa nikdy neponúkol.
    let startOffset = 0;
    if (minTime && run.start < minTime) {
      while (startOffset < run.len && addMinutes(run.start, startOffset * BASE_SLOT_MIN) < minTime) startOffset += 1;
    }
    const base = addMinutes(run.start, startOffset * BASE_SLOT_MIN);
    const runMin = (run.len - startOffset) * BASE_SLOT_MIN;
    for (let offset = 0; offset + durMin <= runMin; offset += durMin) {
      candidates.push({ time: addMinutes(base, offset), doctor: run.doctor });
    }
  });
  candidates.sort((a, b) => a.time.localeCompare(b.time));
  return candidates.slice(0, limit);
}

// Najskorší objednateľný čas pre daný deň: pri dnešku len budúce časy
// (aby sa neponúkali termíny, ktoré už uplynuli), inak žiadne obmedzenie.
// Kombinuje sa s referral_from (doplnkové hodiny) — berie sa neskorší z nich.
// Pacient sa online objedná najskôr na nasledujúci deň (v108). Personál
// v správe môže objednať aj na dnes — tam sa tieto pomôcky nepoužívajú.
export const PATIENT_LEAD_NOTE = "Online sa dá objednať najskôr na nasledujúci deň.";
export function firstPatientIso() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function earliestTimeFor(iso, referralFrom = "") {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const todayCut = iso === todayIso
    ? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
    : "";
  return [referralFrom || "", todayCut].sort().pop() || "";
}

// posun času "HH:MM" o dané minúty
export function addMinutes(t, mins) {
  const [h, m] = (t || "00:00").split(":").map(Number);
  const total = h * 60 + m + mins;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// 10-min bunky, ktoré objednávka obsadzuje (podľa trvania vyšetrenia)
export function orderCellTimes(order) {
  const n = Math.max(1, Math.round((order.durationMin || 10) / BASE_SLOT_MIN));
  return Array.from({ length: n }, (_, i) => addMinutes(order.time, i * BASE_SLOT_MIN));
}

// Lekár = { name, email, location, examTypeIds }. examTypeIds prázdne = robí
// všetky vyšetrenia; location = ambulancia/miesto, kam má pacient prísť.
// Staršie dáta (obyčajné mená) sa znormalizujú.
export function normalizeDoctors(list) {
  return (Array.isArray(list) ? list : [])
    .map((d) => (typeof d === "string"
      ? { name: d.trim(), email: "", location: "", examTypeIds: [] }
      : { name: (d.name || "").trim(), email: (d.email || "").trim(), location: (d.location || "").trim(), examTypeIds: Array.isArray(d.examTypeIds) ? d.examTypeIds : [] }))
    .filter((d) => d.name);
}

// Ambulancia daného lekára (prázdny reťazec, ak nie je vyplnená)
export function doctorLocation(doctors, doctorName) {
  if (!doctorName) return "";
  const d = normalizeDoctors(doctors).find((x) => x.name === doctorName);
  return d ? d.location : "";
}

// Robí daný lekár (podľa mena) toto vyšetrenie? Neznámy lekár / prázdny zoznam = áno.
export function doctorDoesExam(doctors, doctorName, examTypeId) {
  if (!doctorName) return true;
  const d = normalizeDoctors(doctors).find((x) => x.name === doctorName);
  if (!d || d.examTypeIds.length === 0) return true;
  return d.examTypeIds.includes(examTypeId);
}

// Kontrola slovenského/českého rodného čísla: formát, mesiac (+20/+50/+70),
// platný dátum a deliteľnosť 11 (10-miestne; s historickou výnimkou do r. 1985).
export function validateBirthNumber(input) {
  const clean = String(input).replace(/[\s/]/g, "");
  if (!/^\d{9,10}$/.test(clean)) return "Rodné číslo zadajte v tvare RRMMDD/XXXX.";
  const yy = parseInt(clean.slice(0, 2), 10);
  let mm = parseInt(clean.slice(2, 4), 10);
  const dd = parseInt(clean.slice(4, 6), 10);
  if (mm > 70) mm -= 70;
  else if (mm > 50) mm -= 50;
  else if (mm > 20) mm -= 20;
  if (mm < 1 || mm > 12) return "Rodné číslo má neplatný mesiac.";
  if (clean.length === 9) {
    if (yy > 53) return "9-miestne rodné číslo môžu mať len osoby narodené do roku 1953.";
  } else {
    const first9 = parseInt(clean.slice(0, 9), 10);
    const check = parseInt(clean[9], 10);
    const wholeOk = Number(clean) % 11 === 0;
    const legacyOk = first9 % 11 === 10 && check === 0;
    if (!wholeOk && !legacyOk) return "Rodné číslo nie je platné (nesedí kontrolný súčet).";
  }
  const year = clean.length === 9 ? 1900 + yy : yy + (yy < 54 ? 2000 : 1900);
  const date = new Date(year, mm - 1, dd);
  if (date.getFullYear() !== year || date.getMonth() !== mm - 1 || date.getDate() !== dd) {
    return "Rodné číslo obsahuje neplatný dátum narodenia.";
  }
  if (date > new Date()) return "Rodné číslo obsahuje dátum v budúcnosti.";
  return null;
}

// --- 3. QR PLATBA (PAY by square) ---

const PaymentQr = ({ order, settings, note }) => {
  const [dataUrl, setDataUrl] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setDataUrl(null);
    setError("");
    try {
      const qrString = encode({
        payments: [{
          type: PaymentOptions.PaymentOrder,
          amount: order.price,
          currencyCode: CurrencyCode.EUR,
          variableSymbol: order.variableSymbol,
          // note umožňuje znovupoužiť QR aj mimo USG (napr. ad-hoc platba)
          paymentNote: note || `USG ${order.patient.name} ${order.date} ${order.time}`,
          beneficiary: { name: settings.beneficiary },
          bankAccounts: [{ iban: settings.iban.replace(/\s/g, "") }],
        }],
      });
      QRCode.toDataURL(qrString, { width: 260, margin: 2 })
        .then((url) => { if (alive) setDataUrl(url); })
        .catch((e) => { if (alive) setError(String(e)); });
    } catch (e) {
      setError(String(e));
    }
    return () => { alive = false; };
  }, [order, settings]);

  if (error) {
    return (
      <div className="bg-danger-soft border border-danger/40 p-4 rounded-lg text-sm text-danger">
        QR kód sa nepodarilo vygenerovať — skontrolujte IBAN v nastaveniach správy. ({error})
      </div>
    );
  }

  return (
    <div className="bg-white border border-line rounded-lg p-3 inline-block ">
      {dataUrl
        ? <img src={dataUrl} alt="QR platba" width={260} height={260} />
        : <div className="w-[260px] h-[260px] flex items-center justify-center text-muted">Generujem QR…</div>}
    </div>
  );
};

// --- 4. PACIENTSKY SPRIEVODCA (štýl Bookio) ---

// Úvod USG objednávania (v105): delený hero – svetlý panel s nadpisom a výzvou,
// vpravo fotografia bez prekryvu; pod ním tri krátke body namiesto ťažkých kariet.
const USG_POINTS = [
  ["Skúsení odborníci", "Vyšetrenie vykonávajú lekári s dlhoročnou praxou v cievnej diagnostike na moderných ultrazvukových prístrojoch."],
  ["Tradícia a špecializácia", "NÚSCH je špičkové slovenské pracovisko pre srdce a cievy — diagnostike cievnych ochorení sa venujeme desaťročia."],
  ["Starostlivosť, ktorá nekončí nálezom", "Pri pozitívnom náleze priamo nadväzuje ďalšia diagnostika a liečba u našich špecialistov — všetko pod jednou strechou."],
];
// v138: výrazný úvod (tmavomodrý blok, veľký nadpis, fotka v oblúku) + dlaždice služieb NÚSCH
const SERVICE_TILES = [
  { title: "Ultrazvuk ciev", sub: "termín si vyberiete online, platba QR kódom", tone: "rose", Icon: IconProbe, target: "objednanie", testId: "tile-usg" },
  { title: "Angiologická ambulancia", sub: "vyšetrenie bez poplatku", tone: "sun", Icon: IconStethoscope, href: "#/angio1", testId: "tile-angio" },
  { title: "Poraďte sa s lekárom", sub: "krátky dotazník, odpíše vám lekár", tone: "mint", Icon: IconChat, href: "#/konzultacia", testId: "tile-konzultacia" },
  { title: "Zachráň nohu", sub: "rana, vred alebo zmena farby na nohe", tone: "sky", Icon: IconFoot, href: "#/angio1/zachrannohu", testId: "tile-zachrannohu" },
];
// upozornenie na skúšobnú prevádzku — v oboch vzhľadoch
const TrialNotice = () => (
  <p className="bg-warn-soft border border-warn/30 text-warn rounded-lg px-4 py-2 text-sm">
    <b>Skúšobná prevádzka:</b> objednávkový systém zatiaľ testujeme. Vytvorené objednávky nie sú záväzné a pracovisko vás môže kontaktovať s upresnením.
  </p>
);
// nový vzhľad (v138) len na beta, ostrá ostáva na v105 — pozri NEW_LOOK v src/hero.jsx
const UsgHero = () => (NEW_LOOK ? <UsgHeroNew /> : <UsgHeroV105 />);
const UsgHeroNew = () => (
  <div className="mb-6 space-y-3 md:space-y-4">
    <TrialNotice />
    <BigHero
      eyebrow="Národný ústav srdcových a cievnych chorôb"
      word="Zdravé cievy"
      title="Ultrazvuk ciev tam, kde cievam rozumejú najlepšie"
      chips={[["calendar", "termín si vyberiete sami"], ["qr", "platba QR kódom"], ["heart", "lekári NÚSCH"]]}
      text="Objednajte sa online na sonografické vyšetrenie ciev priamo v NÚSCH — bez čakania v rade."
      cta={{ label: "Vybrať termín", target: "objednanie", testId: "usg-hero-cta" }}
      note="Pri pozitívnom náleze nadväzuje ďalšia diagnostika a liečba u našich špecialistov — pod jednou strechou."
      photo={{ src: "hero-usg-krk.webp", alt: "Ultrazvukové vyšetrenie krčných tepien", position: "38% 50%" }}
    />
    <ServiceTiles items={SERVICE_TILES} />
    <div className="grid md:grid-cols-3 gap-4 md:gap-6 px-1 md:px-2 pt-3">
      {USG_POINTS.map(([title, text]) => (
        <div key={title} className="border-t-2 border-brand/40 pt-3">
          <p className="font-semibold text-brand-dark text-base md:text-lg leading-snug">{title}</p>
          <p className="text-sm md:text-base text-muted mt-1 leading-relaxed">{text}</p>
        </div>
      ))}
    </div>
  </div>
);

// pôvodný úvod (v105) — na ostrej, kým sa nový vzhľad nezapne
const UsgHeroV105 = () => (
  <div className="mb-4 space-y-4">
    <TrialNotice />
    <section className="rounded-xl border border-line overflow-hidden grid md:grid-cols-[3fr_2fr] bg-brand-soft" aria-label="Úvod">
      <div className="p-6 md:p-10 flex flex-col justify-center md:min-h-[360px]">
        <p className="text-xs md:text-xs font-semibold tracking-wide text-muted uppercase">Národný ústav srdcových a cievnych chorôb, a.s.</p>
        <h1 className="text-3xl md:text-4xl leading-tight text-brand-dark mt-3">Cievne USG vyšetrenie tam, kde cievam rozumejú najlepšie</h1>
        <p className="text-ink text-base md:text-lg mt-4 max-w-xl">
          Objednajte sa online na sonografické vyšetrenie ciev priamo v NÚSCH. Termín si vyberiete sami, bez čakania v rade; platí sa vopred QR kódom.
        </p>
        <ul className="flex flex-wrap gap-2 mt-4" aria-label="Základné informácie">
          {["termín si vyberiete sami", "potvrdenie e-mailom", "platba QR kódom"].map((c) => (
            <li key={c} className="text-xs md:text-sm font-medium bg-white border border-line text-brand-dark rounded-full px-3 py-1">{c}</li>
          ))}
        </ul>
        <div className="mt-6">
          <a href="#objednanie" onClick={(e) => { const el = document.getElementById("objednanie"); if (el) { e.preventDefault(); el.scrollIntoView({ behavior: "smooth", block: "start" }); el.focus({ preventScroll: true }); } }}
            className="inline-block bg-brand hover:bg-brand-dark text-white font-semibold text-base px-6 py-3 rounded-lg transition-colors" data-testid="usg-hero-cta">
            Vybrať vyšetrenie a termín ›
          </a>
        </div>
      </div>
      <div className="relative min-h-[260px] md:min-h-[360px]">
        <img src="hero-usg-krk.webp" alt="Ultrazvukové vyšetrenie krčných tepien" className="absolute inset-0 h-full w-full object-cover object-[50%_35%]" />
      </div>
    </section>
    <div className="grid md:grid-cols-3 gap-4 md:gap-6 px-1 md:px-2 py-2">
      {USG_POINTS.map(([title, text]) => (
        <div key={title} className="border-t-2 border-brand/40 pt-3">
          <p className="font-semibold text-brand-dark text-base md:text-lg leading-snug">{title}</p>
          <p className="text-sm md:text-base text-muted mt-1 leading-relaxed">{text}</p>
        </div>
      ))}
    </div>
  </div>
);

const wizardSteps = ["Vyšetrenie", "Termín", "Vaše údaje", "Platba"];

const StepIndicator = ({ current }) => (
  <div className="flex items-center justify-between mb-6">
    {wizardSteps.map((label, i) => {
      const stepNum = i + 1;
      const done = stepNum < current;
      const active = stepNum === current;
      return (
        <div key={label} className="flex items-center flex-1 last:flex-none">
          <div className="flex flex-col items-center">
            <div className={`w-9 h-9 rounded-full flex items-center justify-center font-semibold text-sm transition-colors ${
              done ? "bg-brand-dark text-white" : active ? "bg-brand text-white" : "bg-soft text-muted border border-line"
            }`}>
              {done ? "✓" : stepNum}
            </div>
            <span className={`text-xs mt-1 font-semibold whitespace-nowrap ${active ? "text-brand" : done ? "text-brand-dark" : "text-muted"}`}>
              {label}
            </span>
          </div>
          {i < wizardSteps.length - 1 && (
            <div className={`flex-1 h-0.5 mx-2 mb-4 ${stepNum < current ? "bg-brand" : "bg-line"}`} />
          )}
        </div>
      );
    })}
  </div>
);

// isAvailable = deň má termíny (modré zvýraznenie); isSelectable (voliteľné)
// = deň sa dá kliknúť aj bez termínov (správa: otvorenie termínov klikom
// na deň). Bez isSelectable sú klikateľné len dostupné dni (pacient).
const MonthCalendar = ({ monthDate, onMonthChange, isAvailable, selected, onSelect, isSelectable }) => {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // pondelok = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayIso = toISODate(new Date());
  const rawMonth = firstDay.toLocaleDateString("sk-SK", { month: "long", year: "numeric" });
  const monthLabel = rawMonth.charAt(0).toUpperCase() + rawMonth.slice(1);

  const cells = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <button type="button" aria-label="Predchádzajúci mesiac" onClick={() => onMonthChange(-1)} className="w-9 h-9 rounded-full hover:bg-soft text-muted font-semibold text-lg transition-colors">‹</button>
        <span className="font-semibold text-ink">{monthLabel}</span>
        <button type="button" aria-label="Nasledujúci mesiac" onClick={() => onMonthChange(1)} className="w-9 h-9 rounded-full hover:bg-soft text-muted font-semibold text-lg transition-colors">›</button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-muted mb-1">
        {["Po", "Ut", "St", "Št", "Pi", "So", "Ne"].map((d) => (<span key={d} className="py-1">{d}</span>))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, i) => {
          if (day === null) return <span key={`empty-${i}`} />;
          const iso = toISODate(new Date(year, month, day));
          const available = isAvailable(iso);
          const selectable = isSelectable ? isSelectable(iso) : available;
          const isSelected = selected === iso;
          const isToday = iso === todayIso;
          return (
            <button
              key={iso}
              type="button"
              title={iso}
              disabled={!selectable}
              onClick={() => onSelect(iso)}
              className={`aspect-square rounded-full text-sm font-semibold transition-colors ${
                isSelected ? "bg-brand text-white"
                : available ? "bg-brand-soft text-brand hover:bg-brand-soft"
                : selectable ? "text-ink hover:bg-soft"
                : "text-line cursor-default"
              } ${isToday && !isSelected ? "ring-1 ring-brand" : ""}`}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const OFFLINE_RETRY = "Spojenie vypadlo a nevieme overiť, či objednávka prešla. Skontrolujte internet a ťuknite znova na odoslanie — ak už objednávka vznikla, druhú nevytvoríme.";
const emptyForm = {
  hasReferral: "", // "yes" = so žiadankou (doplatok), "no" = samoplatca (plná cena)
  examTypeId: "",
  reason: "",
  referrerName: "",
  referrerFacility: "",
  patientName: "",
  birthDate: "",
  insurance: "25",
  phone: "",
  email: "",
  date: "",
  time: "",
};

const PatientView = ({ occupied, openSlots, settings, pricelist, onSubmit, onLookup, onSendOtp, onVerifyOtp }) => {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState(emptyForm);
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [createdOrder, setCreatedOrder] = useState(null);

  const [fieldErr, setFieldErr] = useState({}); // chyba priamo pri poli: { id poľa: text }
  const [slotLost, setSlotLost] = useState(false); // vybraný čas medzitým obsadil niekto iný
  const [fileMsg, setFileMsg] = useState("");
  const [preparing, setPreparing] = useState(false); // zmenšuje sa fotka
  const handleFilePick = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    if (picked.length === 0) return;
    setFileMsg(""); setError(""); setPreparing(true);
    try { const r = await addFiles(files, picked); setFiles(r.files); setFileMsg(r.message); } finally { setPreparing(false); }
  };
  const removeFile = (index) => setFiles((prev) => prev.filter((_, i) => i !== index));

  const isReferral = form.hasReferral === "yes";
  const examChoices = isReferral ? pricelist.filter((t) => t.priceReferral != null) : pricelist;
  const examType = examChoices.find((t) => t.id === form.examTypeId) || null;
  const priceFor = (t) => (isReferral ? t.priceReferral : t.priceSelf);

  const setField = (field, value) => setForm((f) => ({ ...f, [field]: value }));
  const chooseReferral = (value) => setForm((f) => ({ ...f, hasReferral: value, examTypeId: "" }));

  const takenByDate = useMemo(() => {
    const map = new Map();
    occupied.forEach(({ date, time }) => {
      if (!map.has(date)) map.set(date, new Set());
      map.get(date).add(time);
    });
    return map;
  }, [occupied]);

  const freeSlotsFor = (isoDate) => computeOfferedSlots({
    openSlots,
    takenSet: takenByDate.get(isoDate) || new Set(),
    doctors: settings.doctors,
    examTypeId: examType?.id || null,
    durationMin: (examType?.durationSlots || 2) * BASE_SLOT_MIN,
    iso: isoDate,
    minTime: earliestTimeFor(isoDate, isReferral ? (settings.referralFrom || "") : ""),
  });

  const minIso = firstPatientIso();
  const isDayAvailable = (iso) => iso >= minIso && freeSlotsFor(iso).length > 0;

  const firstAvailableIso = useMemo(() => {
    const d = new Date(); d.setDate(d.getDate() + 1);
    for (let i = 0; i < 180; i++) {
      const iso = toISODate(d);
      if (isDayAvailable(iso)) return iso;
      d.setDate(d.getDate() + 1);
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSlots, takenByDate, isReferral, settings.referralFrom, examType?.id]);

  const [monthDate, setMonthDate] = useState(() => {
    const base = firstAvailableIso ? new Date(`${firstAvailableIso}T12:00:00`) : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const shiftMonth = (delta) => setMonthDate((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));

  const goNext = () => {
    setError(""); setSlotLost(false);
    if (step === 1) {
      if (!form.hasReferral) return setError("Vyberte, či máte žiadanku od lekára.");
      if (!examType) return setError("Vyberte typ vyšetrenia.");
    }
    if (step === 2) {
      if (!form.date || !form.time) return setError("Vyberte si deň a čas.");
      if (!freeSlotsFor(form.date).some((slot) => slot.time === form.time)) {
        setField("time", "");
        return setError("Vybraný termín už nie je dostupný. Vyberte iný.");
      }
    }
    setStep((s) => s + 1);
  };
  const goBack = () => { setError(""); setSlotLost(false); setStep((s) => Math.max(1, s - 1)); };
  useWizardBack(step, setStep, step === 4);
  useLeaveWarning(step === 3 && Boolean(form.patientName || form.birthDate || form.phone || form.email || form.reason || files.length));
  const loseSlot = (m) => { setSlotLost(true); setError(m); setField("time", ""); setStep(2); };

  // overenie telefónu SMS kódom (ak je zapnuté v Nastaveniach platby)
  const smsVerify = Boolean(settings?.smsVerify && onSendOtp && onVerifyOtp);
  const [otp, setOtp] = useState({ stage: "idle", phone: "", code: "", msg: "", busy: false, demoCode: "" });
  const phoneDigits = (p) => (p || "").replace(/\D/g, "");
  const phoneVerified = otp.stage === "verified" && phoneDigits(otp.phone) === phoneDigits(form.phone);
  const [hp, setHp] = useState(""); // skryté pole proti botom
  const formStarted = useRef(0);
  useEffect(() => { if (step === 3) { if (!formStarted.current) formStarted.current = Date.now(); if (smsVerify) prewarmHumanPass(); } }, [step, smsVerify]);
  const sendOtp = async () => {
    const bad = phoneProblem(form.phone);
    if (bad) { setFieldErr({ "usg-phone": bad }); document.getElementById("usg-phone")?.focus(); return; }
    setError(""); setOtp((o) => ({ ...o, busy: true, msg: "" }));
    try {
      guardFor({ hp, startedAt: formStarted.current });
      await ensureHumanPass();
      const r = await onSendOtp(normalizePhone(form.phone));
      setOtp({ stage: "sent", phone: form.phone, code: "", msg: "", busy: false, demoCode: r?.demoCode || "" });
    } catch (err) { setOtp((o) => ({ ...o, busy: false, msg: err?.message || String(err) })); }
  };
  const verifyOtp = async () => {
    setOtp((o) => ({ ...o, busy: true, msg: "" }));
    try {
      const r = await onVerifyOtp(normalizePhone(otp.phone), otp.code);
      if (r?.ok) { setOtp((o) => ({ ...o, stage: "verified", msg: "", busy: false })); setError(""); }
      else setOtp((o) => ({ ...o, msg: r?.error || "Nesprávny kód.", busy: false }));
    } catch (err) { setOtp((o) => ({ ...o, busy: false, msg: err?.message || String(err) })); }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    const chosenSlot = freeSlotsFor(form.date).find((slot) => slot.time === form.time);
    const badPhone = phoneProblem(form.phone);
    const stop = (text, fieldId) => { setFieldErr({ [fieldId]: text }); document.getElementById(fieldId)?.focus(); };
    setFieldErr({});
    if (!form.birthDate) return stop("Zadajte dátum narodenia v tvare DD.MM.RRRR.", "usg-birth");
    if (badPhone) return stop(badPhone, "usg-phone");
    if (smsVerify && !phoneVerified) {
      return setError("Overte prosím telefónne číslo SMS kódom (tlačidlo pod telefónom).");
    }
    if (preparing) return setError("Fotka sa ešte pripravuje — chvíľu počkajte a skúste to znova.");
    if (isReferral && files.length === 0) {
      return setError("Pri objednávke so žiadankou priložte žiadanku (výmenný lístok) — na mobile ju môžete odfotiť.");
    }
    // minulý pokus skončil výpadkom: ak objednávka predsa vznikla, druhú už nevytvárame
    if (pendingRef.current) {
      setBusy(true);
      const lost = await findLostOrder(onLookup, pendingRef.current);
      setBusy(false);
      if (lost === undefined) return setError(OFFLINE_RETRY);
      if (lost) return showRecovered();
      pendingRef.current = null;
    }
    if (!chosenSlot) return loseSlot("Vybraný termín medzitým obsadil niekto iný. Vyberte si, prosím, iný čas — vyplnené údaje ostali uložené.");
    // číslo objednávky platí pre jeden pokus o odoslanie; po chybe sa vygeneruje nové (v catch),
    // inak by opakované nahratie príloh pod tým istým číslom úložisko odmietlo („already exists")
    if (!orderIdRef.current) orderIdRef.current = newOrderId();
    const order = {
      id: orderIdRef.current,
      variableSymbol: String(Date.now()).slice(-10),
      durationMin: (examType?.durationSlots || 2) * BASE_SLOT_MIN,
      createdAt: new Date().toISOString(),
      status: "new",
      statusNote: "",
      hasReferral: isReferral,
      doctor: chosenSlot.doctor || "",
      paid: false,
      exam: {
        typeId: examType.id,
        label: examType.label,
        reason: form.reason.trim(),
        referrerName: isReferral ? form.referrerName.trim() : "",
        referrerFacility: isReferral ? form.referrerFacility.trim() : "",
      },
      price: priceFor(examType),
      patient: {
        name: form.patientName.trim(),
        birthDate: form.birthDate,
        insurance: form.insurance,
        phone: normalizePhone(form.phone),
        email: form.email.trim(),
      },
      date: form.date,
      time: form.time,
    };
    setBusy(true);
    try {
      const serverVs = await onSubmit(order, files);
      if (serverVs) order.variableSymbol = serverVs; // server pridelí unikátny VS pre QR
      setCreatedOrder(order);
      setStep(4);
      setFiles([]);
    } catch (err) {
      const m = err?.message || "Objednávku sa nepodarilo odoslať. Skúste to znova.";
      orderIdRef.current = ""; // ďalší pokus pod novým číslom (prílohy z tohto pokusu zmaže nočné upratovanie)
      if (err?.tech) {
        // spojenie vypadlo po odoslaní — objednávka mohla vzniknúť; overíme to skôr, než dovolíme ďalší pokus
        pendingRef.current = { id: order.id, phone: order.patient.phone, order };
        const lost = await findLostOrder(onLookup, pendingRef.current);
        if (lost) return showRecovered();
        if (lost === null) { pendingRef.current = null; setError(m); } else setError(OFFLINE_RETRY);
        return;
      }
      setError(m);
      if (err?.code === "SLOT_TAKEN" || /obsaden/i.test(m)) loseSlot(`${m} Vyplnené údaje ostali uložené.`);
      else if (/overen/i.test(m)) setOtp({ stage: "idle", phone: "", code: "", msg: "", busy: false, demoCode: "" }); // overenie vypršalo → nový kód
    } finally {
      setBusy(false);
    }
  };

  const orderIdRef = useRef("");
  const pendingRef = useRef(null); // pokus, pri ktorom sa nevrátila odpoveď servera
  // objednávka vznikla, len sa stratila odpoveď: variabilný symbol pridelil server a pozná ho len e-mail
  const showRecovered = () => {
    const o = pendingRef.current.order;
    pendingRef.current = null;
    setCreatedOrder({ ...o, variableSymbol: "", recovered: true }); setError(""); setFiles([]); setStep(4);
  };
  const resetWizard = () => {
    pendingRef.current = null; setSlotLost(false); setFileMsg("");
    setCreatedOrder(null); setForm(emptyForm); setStep(1); setError(""); setFiles([]);
    setOtp({ stage: "idle", phone: "", code: "", token: "", msg: "", busy: false, demoCode: "" });
    orderIdRef.current = "";
  };
  // pri vstupe na krok 2 ukázať mesiac prvého voľného dňa (pre zvolené vyšetrenie)
  useEffect(() => {
    if (step === 2 && firstAvailableIso) { const d = new Date(`${firstAvailableIso}T12:00:00`); setMonthDate(new Date(d.getFullYear(), d.getMonth(), 1)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, firstAvailableIso]);
  // po zmene kroku posunúť pohľad na začiatok sprievodcu (na mobile inak ostane uprostred)
  useEffect(() => {
    if (step === 1) return;
    const el = document.getElementById("objednanie");
    if (el) { const r = el.getBoundingClientRect(); if (r.top < 0 || r.top > 160) el.scrollIntoView({ behavior: "smooth", block: "start" }); }
  }, [step]);

  const inputCls = sharedInputCls;
  const labelCls = "block text-sm font-semibold text-ink mb-1";
  // menej ako 48 h do termínu: storno podmienky platia hneď, pacient to musí vedieť pred odoslaním
  const shortNotice = Boolean(form.date && form.time) && new Date(`${form.date}T${form.time}:00`) - Date.now() < 48 * 3600 * 1000;

  return (
    <div id="objednanie" tabIndex={-1} className="bg-white rounded-xl border border-line p-5 md:p-8 text-ink scroll-mt-4 outline-none">
      <StepIndicator current={step} />
      {step === 1 && <UrgentNote className="mb-5" />}
      {error && slotLost && <div role="alert" data-testid="slot-lost" className="bg-danger-soft border border-danger/40 text-danger p-3 rounded-lg font-semibold mb-4">{error}</div>}

      {/* KROK 1 — VYŠETRENIE */}
      {step === 1 && (
        <div className="space-y-5">
          <div>
            <h3 className="text-lg font-semibold text-brand mb-1">Máte žiadanku od lekára?</h3>
            <p className="text-sm text-muted mb-3">
              Ide o platené vyšetrenia v rámci doplnkových ordinačných hodín. So žiadankou (výmenným lístkom)
              platíte len doplatok, bez žiadanky plnú cenu podľa cenníka.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={() => chooseReferral("yes")}
                className={`flex-1 p-4 rounded-lg border-2 text-left transition-colors ${
                  form.hasReferral === "yes" ? "border-brand bg-brand-soft" : "border-line hover:border-brand/50"
                }`}
              >
                <span className="font-semibold text-ink">Áno, mám žiadanku</span>
                <span className="block text-xs text-muted mt-1">
                  platí sa doplatok podľa cenníka
                  {settings.referralFrom ? ` · termíny od ${settings.referralFrom} h` : ""}
                </span>
              </button>
              <button
                type="button"
                onClick={() => chooseReferral("no")}
                className={`flex-1 p-4 rounded-lg border-2 text-left transition-colors ${
                  form.hasReferral === "no" ? "border-brand bg-brand-soft" : "border-line hover:border-brand/50"
                }`}
              >
                <span className="font-semibold text-ink">Nie, nemám žiadanku</span>
                <span className="block text-xs text-muted mt-1">samoplatca — plná cena podľa cenníka</span>
              </button>
            </div>
          </div>

          {form.hasReferral && (
            <div>
              <h3 className="text-lg font-semibold text-brand mb-3">Vyberte vyšetrenie</h3>
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {examChoices.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setField("examTypeId", t.id)}
                    className={`w-full flex items-center justify-between gap-3 p-4 rounded-lg border-2 text-left transition-colors ${
                      form.examTypeId === t.id ? "border-brand bg-brand-soft" : "border-line hover:border-brand/50"
                    }`}
                  >
                    <span>
                      <span className="font-semibold text-ink text-sm">{t.label}</span>
                      <span className="block text-xs text-muted mt-0.5">{(t.durationSlots || 2) * BASE_SLOT_MIN} min</span>
                    </span>
                    <span className="text-brand font-semibold whitespace-nowrap">{formatPrice(priceFor(t))}</span>
                  </button>
                ))}
              </div>
              {isReferral && (
                <p className="text-xs text-muted mt-2">
                  Niektoré vyšetrenia sú dostupné len ako samoplatcovské — v tomto zozname sa nezobrazujú.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* KROK 2 — TERMÍN */}
      {step === 2 && (
        <div>
          <h3 className="text-lg font-semibold text-brand mb-1">Vyberte termín</h3>
          <p className="text-sm text-muted mb-4">
            {examType?.label} · <span className="font-semibold text-brand">{examType && formatPrice(priceFor(examType))}</span>
          </p>
          {firstAvailableIso === null ? (
            <p className="text-muted bg-soft border border-line p-4 rounded-lg">
              Momentálne nie sú otvorené žiadne termíny na objednávanie. Skúste to prosím neskôr.
            </p>
          ) : (
            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <MonthCalendar
                  monthDate={monthDate}
                  onMonthChange={shiftMonth}
                  isAvailable={isDayAvailable}
                  selected={form.date}
                  onSelect={(iso) => { setField("date", iso); setField("time", ""); }}
                />
                <p data-testid="lead-note" className="text-xs text-muted mt-2">{PATIENT_LEAD_NOTE}</p>
              </div>
              <div>
                {form.date ? (
                  <>
                    <p className="font-semibold text-ink mb-2">{formatDateHuman(form.date)}</p>
                    <p className="text-xs text-muted mb-2">
                      Vyšetrenie trvá približne {(examType?.durationSlots || 2) * BASE_SLOT_MIN} minút.
                      Ponúkame najbližšie voľné časy dňa — po obsadení sa automaticky uvoľnia ďalšie.
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {freeSlotsFor(form.date).map((slot) => (
                        <button
                          key={slot.time}
                          type="button"
                          onClick={() => setField("time", slot.time)}
                          className={`py-2 px-2 rounded-lg text-sm font-semibold border-2 transition-colors ${
                            form.time === slot.time
                              ? "border-brand bg-brand text-white"
                              : "border-line text-brand hover:border-brand"
                          }`}
                        >
                          {slot.time}
                          {slot.doctor && <span className="block text-xs font-normal opacity-80 truncate">{slot.doctor}</span>}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-muted text-sm mt-8 text-center">← Vyberte deň v kalendári.<br />Modré dni majú voľné termíny.</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* KROK 3 — ÚDAJE */}
      {step === 3 && (
        <form id="patient-details-form" onSubmit={handleSubmit} className="space-y-4 relative">
          <input {...honeypotProps} value={hp} onChange={(e) => setHp(e.target.value)} />
          <h3 className="text-lg font-semibold text-brand">Vaše údaje</h3>
          <div className="bg-brand-soft border border-line rounded-lg p-3 text-sm text-ink">
            <strong>{examType?.label}</strong> — {formatDateHuman(form.date)} o {form.time} ·{" "}
            <span className="font-semibold text-brand">{examType && formatPrice(priceFor(examType))}</span>
            {isReferral && " (doplatok so žiadankou)"}
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="usg-name">Meno a priezvisko *</label>
              <input id="usg-name" required autoComplete="name" value={form.patientName} onChange={(e) => setField("patientName", e.target.value)} className={inputCls} placeholder="Ján Novák" />
            </div>
            <div>
              <label className={labelCls} htmlFor="usg-birth">Dátum narodenia *</label>
              <BirthDateInput id="usg-birth" required value={form.birthDate} onChange={(v) => { setField("birthDate", v); setFieldErr({}); }} className={inputCls} />
              {fieldErr["usg-birth"] && <p className="text-sm text-danger font-semibold mt-1" role="alert">{fieldErr["usg-birth"]}</p>}
              <p className="text-xs text-muted mt-1">Rodné číslo od vás nepýtame — doplní sa až pri vyšetrení alebo zo žiadanky.</p>
            </div>
            <div>
              <label className={labelCls} htmlFor="usg-insurance">Zdravotná poisťovňa</label>
              <select id="usg-insurance" value={form.insurance} onChange={(e) => setField("insurance", e.target.value)} className={inputCls}>
                {insuranceOptions.map((o) => (<option key={o.id} value={o.id}>{o.label}</option>))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="usg-phone">Telefón *</label>
              <input id="usg-phone" required type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => { setField("phone", e.target.value); setFieldErr({}); }} className={inputCls} placeholder="0949 123 456" />
              {fieldErr["usg-phone"] && <p className="text-sm text-danger font-semibold mt-1" role="alert" data-testid="phone-err">{fieldErr["usg-phone"]}</p>}
              {smsVerify && (
                <div data-testid="otp-box" className="mt-2 text-sm">
                  {phoneVerified ? (
                    <p className="text-success font-semibold">✓ Číslo overené</p>
                  ) : otp.stage === "sent" && phoneDigits(otp.phone) === phoneDigits(form.phone) ? (
                    <div className="space-y-2">
                      <p className="text-muted">Kód sme poslali SMS na <b>{otp.phone}</b>. Platí 10 minút.{otp.demoCode ? ` (demo: kód ${otp.demoCode})` : ""}</p>
                      <div className="flex gap-2">
                        <input className={inputCls} inputMode="numeric" autoComplete="one-time-code" aria-label="Kód zo SMS" maxLength={6} placeholder="6-miestny kód" value={otp.code}
                          onChange={(ev) => setOtp((o) => ({ ...o, code: ev.target.value.replace(/\D/g, "").slice(0, 6), msg: "" }))} />
                        <button type="button" onClick={verifyOtp} disabled={otp.busy || otp.code.length !== 6}
                          className="bg-brand disabled:opacity-50 text-white text-sm font-semibold px-4 py-2 rounded-lg shrink-0">Overiť kód</button>
                      </div>
                      <button type="button" onClick={sendOtp} disabled={otp.busy} className="text-sm text-brand hover:underline py-2">Poslať kód znova</button>
                    </div>
                  ) : (
                    <button type="button" onClick={sendOtp} disabled={otp.busy}
                      className="bg-brand-soft hover:bg-line disabled:opacity-50 text-brand text-sm font-semibold px-4 py-2 rounded-lg">
                      {otp.busy ? "Posielam…" : "Poslať overovací SMS kód"}
                    </button>
                  )}
                  {otp.msg && <p className="text-sm text-danger mt-1" role="alert">{otp.msg}</p>}
                </div>
              )}
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="usg-email">E-mail *</label>
              <input id="usg-email" type="email" required autoComplete="email" value={form.email} onChange={(e) => setField("email", e.target.value)} className={inputCls} placeholder="jan.novak@…" />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="usg-reason">Dôvod vyšetrenia / ťažkosti *</label>
              <textarea id="usg-reason" required rows={3} value={form.reason} onChange={(e) => setField("reason", e.target.value)} className={inputCls} placeholder="Popíšte svoje ťažkosti alebo dôvod, pre ktorý žiadate vyšetrenie…" />
            </div>
          </div>
          <div className={isReferral && files.length === 0 ? "border border-warn/30 bg-warn-soft rounded-lg p-3" : ""}>
            <label className={labelCls} htmlFor="usg-files">
              {isReferral ? "Žiadanka (výmenný lístok) — odfoťte alebo nahrajte *" : "Prílohy — žiadanka, lekárske správy (voliteľné)"}
            </label>
            <input
              id="usg-files"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              multiple
              onChange={handleFilePick}
              className="w-full text-sm text-muted file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-brand-soft file:text-brand file:font-semibold hover:file:bg-brand-soft file:cursor-pointer"
            />
            <p className="text-xs text-muted mt-1">
              {isReferral
                ? `Pri objednávke so žiadankou je príloha povinná — na mobile ju môžete rovno odfotiť. Najviac ${MAX_FILES} súbory; veľkú fotku zmenšíme za vás, PDF do ${MAX_FILE_MB} MB.`
                : `Najviac ${MAX_FILES} súbory; veľkú fotku zmenšíme za vás, PDF do ${MAX_FILE_MB} MB. Prílohy vidí len personál pracoviska.`}
            </p>
            {preparing && <p className="text-sm text-muted mt-1" role="status">Pripravujem fotku…</p>}
            {fileMsg && <p className="text-sm text-danger font-semibold mt-1" role="alert" data-testid="file-msg">{fileMsg}</p>}
            {files.length > 0 && (
              <ul className="mt-2 space-y-1">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center justify-between text-sm bg-soft border border-line rounded-lg px-3 py-1.5">
                    <span className="truncate">📎 {f.name} <span className="text-muted text-xs">({Math.max(1, Math.round(f.size / 1024))} kB)</span></span>
                    <button type="button" aria-label="Odstrániť prílohu" onClick={() => removeFile(i)} className="text-danger hover:bg-danger-soft rounded-lg font-semibold ml-2 w-10 h-10 shrink-0">✕</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {isReferral && (
            <div className="border border-success/40 bg-success-soft rounded-lg p-3 space-y-3">
              <p className="text-success font-semibold text-sm">Údaje zo žiadanky:</p>
              <div className="grid md:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls} htmlFor="usg-referrer">Odporúčajúci lekár *</label>
                  <input id="usg-referrer" required value={form.referrerName} onChange={(e) => setField("referrerName", e.target.value)} className={inputCls} placeholder="MUDr. …" />
                </div>
                <div>
                  <label className={labelCls} htmlFor="usg-facility">Ambulancia / pracovisko</label>
                  <input id="usg-facility" value={form.referrerFacility} onChange={(e) => setField("referrerFacility", e.target.value)} className={inputCls} placeholder="Ambulancia všeobecného lekára, …" />
                </div>
              </div>
              <p className="text-xs text-muted">Originál žiadanky si prineste so sebou na vyšetrenie.</p>
            </div>
          )}
          {shortNotice && (
            <p className="text-sm text-warn bg-warn-soft border border-warn/30 p-3 rounded-lg" data-testid="short-notice">
              <strong>Termín je o menej ako 48 hodín.</strong> Online sa už nebude dať zrušiť ani zmeniť a pri zrušení alebo ak neprídete, sa zaplatená suma nevracia
              (<a href="#/podmienky" target="_blank" rel="noreferrer" className="font-semibold underline">podmienky</a>). Zaplaťte, prosím, hneď po odoslaní.
            </p>
          )}
          <label className="flex items-start gap-3 text-sm text-muted cursor-pointer">
            <input type="checkbox" required className="mt-0.5 w-5 h-5 shrink-0 accent-brand" />
            <span>
              Oboznámil/a som sa s{" "}
              <a href="#/podmienky" target="_blank" rel="noreferrer" className="text-brand font-semibold hover:underline">Podmienkami online objednávania</a>
              {" "}a s{" "}
              <a href="#/osobne-udaje" target="_blank" rel="noreferrer" className="text-brand font-semibold hover:underline">Informáciami o spracúvaní osobných údajov</a>. *
            </span>
          </label>
        </form>
      )}

      {/* KROK 4 — PLATBA */}
      {step === 4 && createdOrder && (
        <div className="space-y-4 text-center">
          <div className="bg-success-soft border border-success/40 p-5 rounded-lg space-y-1">
            <div className="w-12 h-12 mx-auto rounded-full bg-success text-white flex items-center justify-center text-2xl font-semibold">✓</div>
            <h3 className="text-xl font-semibold text-success">Rezervácia odoslaná</h3>
            <p className="text-ink">
              <strong>{createdOrder.exam.label}</strong><br />
              {formatDateHuman(createdOrder.date)} o {createdOrder.time}
              {createdOrder.doctor && <><br /><span className="text-sm text-muted">Vyšetruje: {createdOrder.doctor}</span></>}
              {doctorLocation(settings.doctors, createdOrder.doctor) && (
                <><br /><span className="text-sm font-semibold text-brand">Miesto: {doctorLocation(settings.doctors, createdOrder.doctor)}</span></>
              )}
            </p>
            <p className="text-xs text-muted">Číslo objednávky: <strong>{createdOrder.id}</strong></p>
          </div>

          <div className="border border-line rounded-lg p-5 space-y-3">
            <h3 className="text-lg font-semibold text-brand">
              {createdOrder.hasReferral ? "Platba doplatku (so žiadankou)" : "Platba za vyšetrenie (samoplatca)"}
            </h3>
            <p className="text-3xl font-semibold text-brand">{formatPrice(createdOrder.price)}</p>
            {createdOrder.recovered ? (
              <div className="bg-warn-soft border border-warn/30 rounded-lg p-3 text-left text-sm text-ink" data-testid="payment-by-mail">
                Spojenie na chvíľu vypadlo, ale <strong>objednávku sme prijali — neodosielajte ju znova</strong>. Údaje na platbu (IBAN, sumu a variabilný symbol)
                nájdete v e-maile, ktorý sme vám poslali na <strong>{createdOrder.patient.email}</strong>.
              </div>
            ) : paymentReady(settings) ? (
              <>
                <p className="text-sm text-muted">Naskenujte QR kód v aplikácii vašej banky (PAY by square):</p>
                <PaymentQr order={createdOrder} settings={settings} />
                <div className="bg-soft border border-line rounded-lg p-3 text-left text-sm space-y-1 max-w-md mx-auto text-ink" data-testid="payment-details">
                  <p><strong>IBAN:</strong> {settings.iban}</p>
                  <p><strong>Príjemca:</strong> {settings.beneficiary}</p>
                  <p><strong>Variabilný symbol:</strong> {createdOrder.variableSymbol}</p>
                  <p><strong>Suma:</strong> {formatPrice(createdOrder.price)}</p>
                  <p className="text-xs text-muted pt-1">Platbu posielajte výlučne na IBAN uvedený tu a v potvrdzovacom e-maile — pracovisko platobné údaje nikdy nemení telefonicky ani SMS.</p>
                </div>
              </>
            ) : (
              <div className="bg-soft border border-line rounded-lg p-3 text-left text-sm space-y-1 max-w-md mx-auto text-ink" data-testid="payment-pending">
                <p><strong>{PAYMENT_PENDING_TEXT}</strong></p>
                <p><strong>Variabilný symbol:</strong> {createdOrder.variableSymbol}</p>
                <p><strong>Suma:</strong> {formatPrice(createdOrder.price)}</p>
              </div>
            )}
            {createdOrder.hasReferral && (
              <p className="text-sm text-warn bg-warn-soft border border-warn/30 p-3 rounded-lg">
                <strong>Nezabudnite si na vyšetrenie priniesť žiadanku (výmenný lístok)</strong> — bez nej platí plná samoplatcovská cena.
              </p>
            )}
            <p className="text-sm text-warn bg-warn-soft border border-warn/30 p-3 rounded-lg">
              Termín je rezervovaný a bude <strong>potvrdený po prijatí platby</strong>. Platobné údaje máte aj v e-maile. Ak platba nepríde do 3 pracovných dní (najneskôr 24 hodín pred termínom), rezervácia môže byť zrušená.
            </p>
          </div>

          <button
            onClick={() => {
              const d = createdOrder.date.replace(/-/g, "");
              const [h, m] = createdOrder.time.split(":").map(Number);
              const pad = (n) => String(n).padStart(2, "0");
              // RFC 5545: v TEXT hodnotách treba escapovať \ ; , a nové riadky
              const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
              const endMin = Math.min(h * 60 + m + (createdOrder.durationMin || 10), 23 * 60 + 59);
              const loc = `NÚSCH, a.s., Pod Krásnou hôrkou 1, Bratislava${doctorLocation(settings.doctors, createdOrder.doctor) ? ` — ${doctorLocation(settings.doctors, createdOrder.doctor)}` : ""}`;
              const ics = [
                "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//NUSCH//USG//SK", "BEGIN:VEVENT",
                `UID:${createdOrder.id}@nusch`, `DTSTART;TZID=Europe/Bratislava:${d}T${pad(h)}${pad(m)}00`,
                `DTEND;TZID=Europe/Bratislava:${d}T${pad(Math.floor(endMin / 60))}${pad(endMin % 60)}00`,
                `SUMMARY:${esc(`USG vyšetrenie — NÚSCH (${createdOrder.exam.label})`)}`,
                `LOCATION:${esc(loc)}`,
                `DESCRIPTION:${esc(`Objednávka ${createdOrder.id}${createdOrder.doctor ? `\nLekár: ${createdOrder.doctor}` : ""}`)}`,
                "END:VEVENT", "END:VCALENDAR",
              ].join("\r\n");
              const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "usg-termin.ics";
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1500);
            }}
            className="w-full bg-white border-2 border-brand text-brand hover:bg-brand-soft font-semibold py-3 px-6 rounded-lg text-lg transition duration-200"
          >
            Pridať do kalendára
          </button>
          <button onClick={resetWizard} className="w-full bg-brand hover:bg-brand-dark text-white font-semibold py-3 px-6 rounded-lg text-lg  transition duration-200">
            Nová objednávka
          </button>
        </div>
      )}

      {error && !slotLost && <div role="alert" className="bg-danger-soft border border-danger/40 text-danger p-3 rounded-lg font-semibold mt-4">{error}</div>}

      {/* NAVIGÁCIA */}
      {step < 4 && (
        <div className="flex justify-between items-center mt-6 pt-4 border-t border-line">
          {step > 1 ? (
            <button type="button" onClick={goBack} className="text-muted hover:text-ink font-semibold px-4 py-3 transition-colors">
              ‹ Späť
            </button>
          ) : <span />}
          {step < 3 && (
            <button type="button" onClick={goNext} className="bg-brand hover:bg-brand-dark text-white font-semibold py-3 px-8 rounded-lg  transition duration-200">
              Pokračovať ›
            </button>
          )}
          {step === 3 && (
            <button type="submit" form="patient-details-form" disabled={busy} className="bg-brand hover:bg-brand-dark disabled:opacity-50 text-white font-semibold py-3 px-8 rounded-lg  transition duration-200">
              {busy ? "Odosielam…" : "Odoslať a prejsť na platbu ›"}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// --- 5. SPRÁVA (pohľad sonografického pracoviska) ---

function formatBirth(patient) {
  if (patient.birthNumber) return patient.birthNumber;
  if (patient.birthDate) return "nar. " + new Date(patient.birthDate + "T12:00:00").toLocaleDateString("sk-SK");
  return "";
}

// rýchly filter so súčtom — používa záložka Objednávky
const FilterChip = ({ active, onClick, label }) => (
  <button
    type="button"
    onClick={onClick}
    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${active ? "bg-brand text-white" : "bg-soft text-ink hover:bg-line"}`}
  >
    {label}
  </button>
);

const PaidBadge = ({ order }) => {
  if (order.price == null || order.price <= 0) return null;
  return order.paid
    ? <span className="bg-success text-white text-xs font-semibold px-2 py-1 rounded-lg">ZAPLATENÉ</span>
    : <span className="bg-warn text-white text-xs font-semibold px-2 py-1 rounded-lg">NEZAPLATENÉ</span>;
};

// Pacient potvrdil príchod cez QR check-in (#/som-tu) — zobrazí sa
// len pri aktívnych objednávkach; po vybavení/zrušení už nie je podstatný.
export const ArrivedBadge = ({ order }) => {
  // len dnešné aktívne objednávky — príznak z minulých dní nemá v zozname čo robiť (audit UX 1)
  if (!order.arrivedAt || (order.status !== "new" && order.status !== "confirmed") || order.date !== toISODate(new Date())) return null;
  let t = "";
  try { t = new Date(order.arrivedAt).toLocaleTimeString("sk-SK", { hour: "2-digit", minute: "2-digit" }); } catch { t = ""; }
  return <span className="bg-success-soft text-success border border-success/40 text-xs font-semibold px-2 py-1 rounded-lg whitespace-nowrap">🪑 V ČAKÁRNI{t && ` od ${t}`}</span>;
};

// Klikateľné dôvody zrušenia — vyberá pracovisko pri rušení objednávky.
// Dôvod sa uloží do poznámky a pacient ho vidí pri overení objednávky.
const cancelReasons = [
  "Na žiadosť pacienta",
  "Platba neprišla",
  "Prekážka na strane pracoviska",
  "Duplicitná objednávka",
  "Testovacia objednávka",
];

// Riadok dnešného programu / čakárne. Meno má na telefóne vždy vlastný riadok
// (predtým sa pri 390 px skrátilo na pár písmen), štítky a tlačidlá sa zalomia pod neho.
const TodayRow = ({ order: o, onOpen, tone = "bg-page", muted = false, children }) => (
  <div data-testid="today-row" className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 border border-line border-l-4 ${orderTone(o).accent} rounded-lg px-3 sm:px-4 py-2 ${tone}`}>
    <span className={`font-mono font-semibold text-lg w-14 shrink-0 ${muted ? "text-muted" : "text-brand"}`}>{o.time}</span>
    <button type="button" onClick={() => onOpen(o)} title="Otvoriť objednávku" className="flex-1 min-w-0 basis-48 text-left group">
      <span className="block font-semibold break-words group-hover:underline">{o.patient.name}</span>
      <span className="block text-xs text-muted truncate">{[formatBirth(o.patient), o.exam.label, o.doctor].filter(Boolean).join(" · ")}</span>
    </button>
    <span className="flex flex-wrap items-center gap-1.5">{children}</span>
  </div>
);
const ReferralFiles = ({ order, onOpen }) => (Array.isArray(order.attachments) ? order.attachments : []).map((a, i) => (
  <button key={i} type="button" onClick={() => onOpen(a)} title={a.name} className="bg-brand-soft hover:bg-line text-brand text-xs font-semibold px-2 py-1 rounded-lg transition-colors">📎 žiadanka</button>
));
const StatusBadge = ({ order }) => <span className={`${usgStatuses[order.status].badge} text-xs font-semibold px-2 py-1 rounded-lg shrink-0`}>{usgStatuses[order.status].label}</span>;

const UsgOrderCard = ({ order, onSetStatus, onSetPaid, onReschedule, freeSlotsFor, onOpenAttachment, doctors = [], onChangeDoctor, onUpdatePatient }) => {
  const status = usgStatuses[order.status];
  const [editOpen, setEditOpen] = useState(false); // úprava údajov pacienta (v144)
  const [resched, setResched] = useState(false);
  const [reschedDate, setReschedDate] = useState(order.date);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelText, setCancelText] = useState("");
  const [docOpen, setDocOpen] = useState(false);
  const [docChoice, setDocChoice] = useState("");
  const [paidOpen, setPaidOpen] = useState(false);
  const [paidReason, setPaidReason] = useState("");
  // na výber len lekári, ktorí dané vyšetrenie robia (okrem aktuálneho)
  const docOptions = normalizeDoctors(doctors).filter((d) => d.name !== order.doctor && doctorDoesExam(doctors, d.name, order.exam.typeId));
  const canAct = order.status === "new" || order.status === "confirmed";
  const reschedSlots = resched && freeSlotsFor ? freeSlotsFor(reschedDate, order.durationMin || 10, order.id, order.exam?.typeId || null) : [];
  const doCancel = (reason) => {
    onSetStatus(order.id, "rejected", reason || "Zrušené pracoviskom");
    setCancelOpen(false);
    setCancelText("");
  };

  return (
    <div className={`bg-page border border-line rounded-lg p-4 border-l-4 ${status.border} space-y-2`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-lg">{order.patient.name}</span>
          <span className="text-muted text-sm ml-2">{formatBirth(order.patient)}</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-xs font-semibold px-2 py-1 rounded-lg ${order.hasReferral ? "bg-success-soft text-success" : order.price === 0 ? "bg-soft text-muted" : "bg-brand-soft text-brand"}`}>
            {order.hasReferral ? "ŽIADANKA" : order.price === 0 ? "BEZ PLATBY" : "SAMOPLATCA"}
          </span>
          <PaidBadge order={order} />
          <ArrivedBadge order={order} />
          {order.status === "rejected" && order.paid && order.price > 0 && (
            <span className="bg-danger text-white text-xs font-semibold px-2 py-1 rounded-lg">VRÁTIŤ PLATBU</span>
          )}
          <span className={`${status.badge} text-xs font-semibold px-2 py-1 rounded-lg`}>{status.label}</span>
        </div>
      </div>
      <p className="text-sm">
        <strong className="text-brand">{order.exam.label}</strong> — {formatDateHuman(order.date)} o {order.time}
        {order.price != null && order.price > 0 && (
          <span className="text-brand font-semibold ml-2">
            {formatPrice(order.price)}{order.hasReferral ? " (doplatok)" : ""}
          </span>
        )}
      </p>
      {order.doctor && <p className="text-sm text-brand">Lekár: {order.doctor}</p>}
      <p className="text-sm text-ink italic">{order.exam.reason}</p>
      {order.hasReferral && order.exam.referrerName && (
        <p className="text-xs text-muted">
          Žiadanka od: {order.exam.referrerName}{order.exam.referrerFacility && `, ${order.exam.referrerFacility}`}
        </p>
      )}
      <p className="text-xs text-muted">
        Tel. {order.patient.phone}{order.patient.email && ` · ${order.patient.email}`}
        {order.variableSymbol && ` · VS ${order.variableSymbol}`} · objednávka {order.id}
        {order.createdBy && ` · zadal(a) ručne ${order.createdBy}`}
      </p>
      {order.notifyPatient === false && <p className="text-xs text-warn font-semibold">Notifikácie vypnuté — pacient nedostáva SMS ani e-maily.</p>}
      {order.statusNote && <p className="text-xs text-warn">Poznámka: {order.statusNote}</p>}
      {canAct && onUpdatePatient && !editOpen && <div><PatientEditButton onClick={() => setEditOpen(true)} /></div>}
      {editOpen && (
        <PatientEdit
          value={{ name: order.patient.name, birthDate: order.patient.birthDate, phone: order.patient.phone, email: order.patient.email, insurance: order.patient.insurance, reason: order.exam.reason }}
          canEditReason={Boolean(order.createdBy)}
          onSave={(f) => onUpdatePatient(order.id, f)} onClose={() => setEditOpen(false)} />
      )}
      {Array.isArray(order.attachments) && order.attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {order.attachments.map((a, i) => (
            <button
              key={i}
              onClick={() => onOpenAttachment && onOpenAttachment(a)}
              className="bg-brand-soft hover:bg-line text-brand text-xs font-semibold px-2 py-1 rounded-lg transition-colors"
            >
              📎 {a.name}
            </button>
          ))}
        </div>
      )}

      {paidOpen && (
        <div className="bg-success-soft border border-success/40 rounded-lg p-3 space-y-2" data-testid="paid-reason-box">
          <p className="text-sm font-semibold text-success">Ručné označenie platby — uveďte dôvod (zapíše sa do auditu a pošle kópia superadminovi)</p>
          <input
            value={paidReason}
            onChange={(e) => setPaidReason(e.target.value)}
            placeholder="napr. hotovosť pri okienku, doklad č. 123 (min. 10 znakov)"
            className="w-full p-2 bg-white border border-muted rounded-lg text-sm"
            data-testid="paid-reason"
            autoFocus
          />
          <div className="flex gap-2">
            <button
              disabled={paidReason.trim().length < 10}
              onClick={() => { onSetPaid(order.id, true, paidReason.trim()); setPaidOpen(false); setPaidReason(""); }}
              className="bg-success hover:bg-success/90 disabled:opacity-50 text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors"
              data-testid="paid-confirm"
            >
              Potvrdiť platbu
            </button>
            <button onClick={() => { setPaidOpen(false); setPaidReason(""); }} className="bg-soft hover:bg-line text-ink text-sm font-semibold px-3 py-2 rounded-lg transition-colors">Zrušiť</button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        {!order.paid && order.price > 0 && canAct && !paidOpen && onSetPaid && (
          <button onClick={() => setPaidOpen(true)} className="bg-success hover:bg-success/90 text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors" data-testid="paid-open">
            💰 Platba prijatá
          </button>
        )}
        {order.status === "new" && (
          <button onClick={() => onSetStatus(order.id, "confirmed")} className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors">
            Potvrdiť termín
          </button>
        )}
        {order.status === "confirmed" && (
          <>
            <button onClick={() => onSetStatus(order.id, "done")} className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors">Vykonané</button>
            <button onClick={() => onSetStatus(order.id, "noshow")} className="bg-muted hover:bg-muted text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors">Neprišiel</button>
          </>
        )}
        {(order.status === "done" || order.status === "noshow") && (
          <button onClick={() => { if (window.confirm("Vrátiť objednávku medzi aktívne? Pacientovi môže prísť znova správa o potvrdení termínu.")) onSetStatus(order.id, "confirmed"); }} title="Keď ste objednávku uzavreli omylom" data-testid="undo-settled"
            className="bg-soft hover:bg-line text-ink text-sm font-semibold px-3 py-2 rounded-lg transition-colors">Vrátiť medzi aktívne</button>
        )}
        {canAct && onReschedule && (
          <button onClick={() => { setResched(!resched); setReschedDate(order.date); }} className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors">
            {resched ? "Zavrieť presun" : "Presunúť"}
          </button>
        )}
        {canAct && onChangeDoctor && docOptions.length > 0 && (
          <button onClick={() => { setDocOpen(!docOpen); setDocChoice(""); }} className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-2 rounded-lg transition-colors">
            {docOpen ? "Zavrieť zmenu lekára" : "Zmeniť lekára"}
          </button>
        )}
        {canAct && (
          <button
            onClick={() => setCancelOpen((v) => !v)}
            className="bg-danger hover:bg-danger/90 text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors"
          >
            {cancelOpen ? "Zavrieť rušenie" : "Zrušiť"}
          </button>
        )}
        {order.status === "rejected" && (
          <button
            onClick={() => {
              // po zrušení zaplatenej objednávky sa vystavil dobropis — obnovenie ho nezruší
              if (order.paid && order.price > 0 && !window.confirm(`Objednávka bola zaplatená (${formatPrice(order.price)}) a pri zrušení sa na ňu vystavil dobropis.\n\nPo obnovení ostane označená ako zaplatená, ale dobropis platí ďalej — platbu a doklady treba doriešiť ručne.\n\nObnoviť objednávku?`)) return;
              onSetStatus(order.id, "new", "Obnovené z koša");
            }}
            className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors"
          >
            Obnoviť z koša
          </button>
        )}
      </div>
      {docOpen && canAct && (
        <div className="bg-soft rounded-lg p-3 space-y-2 border border-brand/40">
          <p className="text-sm font-semibold text-brand">Zmeniť lekára (napr. pri PN) — termín a čas sa nemenia:</p>
          <div className="flex flex-wrap gap-2">
            <select
              value={docChoice}
              onChange={(e) => setDocChoice(e.target.value)}
              className="flex-1 min-w-48 p-2 bg-white border border-muted rounded-lg text-ink text-sm"
            >
              <option value="">— vyberte nového lekára —</option>
              {docOptions.map((d) => (<option key={d.name} value={d.name}>{d.name}{d.location ? ` (${d.location})` : ""}</option>))}
            </select>
            <button
              disabled={!docChoice}
              onClick={() => { onChangeDoctor(order.id, docChoice); setDocOpen(false); }}
              className="bg-brand hover:bg-brand-dark disabled:opacity-50 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors shrink-0"
            >
              Potvrdiť zmenu
            </button>
          </div>
          <p className="text-xs text-muted">Pacient dostane e-mail a SMS s novým lekárom a miestom vyšetrenia — s uistením, že kvalita vyšetrenia sa nemení.</p>
        </div>
      )}
      {cancelOpen && canAct && (
        <div className="bg-soft rounded-lg p-3 space-y-2 border border-danger/40">
          <p className="text-sm font-semibold text-danger">Dôvod zrušenia (uvidí ho aj pacient pri overení objednávky):</p>
          <div className="flex flex-wrap gap-2">
            {cancelReasons.map((r) => (
              <button
                key={r}
                onClick={() => doCancel(r)}
                className="bg-white hover:bg-danger-soft border border-danger/40 text-danger text-xs font-semibold px-3 py-2 rounded-lg transition-colors"
              >
                {r}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={cancelText}
              onChange={(e) => setCancelText(e.target.value)}
              placeholder="Vlastný dôvod…"
              className="flex-1 p-2 bg-white border border-muted rounded-lg text-ink text-sm"
            />
            <button
              onClick={() => doCancel(cancelText.trim())}
              className="bg-danger hover:bg-danger/90 text-white text-xs font-semibold px-3 py-2 rounded-lg transition-colors shrink-0"
            >
              Zrušiť objednávku
            </button>
          </div>
          <p className="text-xs text-muted">Zrušená objednávka ide do koša — 7 dní sa dá obnoviť.</p>
        </div>
      )}
      {order.status === "rejected" && (
        <p className="text-xs text-warn">
          V koši — definitívne sa vymaže {order.rejectedAt
            ? new Date(new Date(order.rejectedAt).getTime() + 7 * 86400000).toLocaleDateString("sk-SK")
            : "7 dní po zrušení"}. Ak je pôvodný termín medzičasom obsadený, obnovenie vypíše chybu.
        </p>
      )}

      {resched && (
        <div className="bg-soft rounded-lg p-3 space-y-2 border border-brand/40">
          <p className="text-sm font-semibold text-brand">Presunúť na iný termín:</p>
          <input
            type="date"
            value={reschedDate}
            min={toISODate(new Date())}
            onChange={(e) => setReschedDate(e.target.value)}
            className="p-2 bg-white border border-muted rounded-lg text-ink text-sm"
          />
          {reschedSlots.length === 0
            ? <p className="text-xs text-muted">V tento deň nie sú voľné otvorené termíny.</p>
            : (
              <div className="flex flex-wrap gap-2">
                {reschedSlots.map((slot) => (
                  <button
                    key={slot.time}
                    onClick={() => {
                      if (!window.confirm(`Presunúť: ${order.patient.name}\n${formatDateHuman(order.date)} o ${order.time} → ${formatDateHuman(reschedDate)} o ${slot.time}${order.notifyPatient === false ? "\n\nPacient má vypnuté správy — nový termín mu oznámte." : "\n\nPacient dostane správu o novom termíne."}`)) return;
                      onReschedule(order.id, reschedDate, slot.time); setResched(false);
                    }}
                    className="bg-brand hover:bg-brand-dark text-white text-xs font-semibold px-3 py-2 rounded-lg transition-colors"
                  >
                    {slot.time}{slot.doctor ? ` · ${slot.doctor}` : ""}
                  </button>
                ))}
              </div>
            )}
        </div>
      )}
    </div>
  );
};

const PricelistEditor = ({ pricelist, onSave }) => {
  const toDrafts = (list) => list.map((r) => ({
    ...r,
    priceSelf: String(r.priceSelf),
    priceReferral: r.priceReferral == null ? "" : String(r.priceReferral),
    instructions: r.instructions || "",
    durationSlots: Math.max(2, r.durationSlots || 2),
  }));
  const [rows, setRows] = useState(() => toDrafts(pricelist));
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const pricelistKey = JSON.stringify(pricelist);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(toDrafts(pricelist)); }, [pricelistKey]);

  const updateRow = (index, field, value) => {
    setSaved(false);
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
  };
  const removeRow = (index) => {
    setSaved(false);
    setRows((prev) => prev.filter((_, i) => i !== index));
  };
  const addRow = () => {
    setSaved(false);
    setRows((prev) => [...prev, { id: `item-${Date.now()}`, label: "", priceSelf: "", priceReferral: "", instructions: "", durationSlots: 2 }]);
  };

  const parsePrice = (value) => {
    const num = parseFloat(String(value).replace(",", "."));
    return isNaN(num) || num < 0 ? null : num;
  };

  const handleSave = async () => {
    setSaveError(""); setSaved(false);
    // riadok bez názvu a cien je nový, nepoužitý; všetko ostatné musí byť úplné — predtým
    // vymazaná cena vyšetrenie potichu vyradila z ponuky (audit vlna 11)
    const used = rows.filter((r) => r.label.trim() || String(r.priceSelf).trim() || pricelist.some((p) => p.id === r.id));
    const bad = used.find((r) => !r.label.trim() || parsePrice(r.priceSelf) == null || (r.priceReferral.trim() !== "" && parsePrice(r.priceReferral) == null));
    if (bad) { setSaveError(`Cenník nie je uložený: ${bad.label.trim() ? `„${bad.label.trim()}“ nemá platnú cenu` : "jedno vyšetrenie nemá názov"}. Doplňte ju, alebo riadok odstráňte krížikom.`.replace("Doplňte ju", bad.label.trim() ? "Doplňte ju" : "Doplňte ho")); return; }
    const gone = pricelist.filter((p) => !used.some((r) => r.id === p.id));
    if (gone.length > 0 && !window.confirm(`Z ponuky pre pacientov zmizne:\n\n${gone.map((g) => `• ${g.label}`).join("\n")}\n\nUložiť cenník?`)) return;
    const cleaned = used
      .map((r) => ({
        id: r.id,
        label: r.label.trim(),
        priceSelf: parsePrice(r.priceSelf),
        priceReferral: r.priceReferral.trim() === "" ? null : parsePrice(r.priceReferral),
        instructions: (r.instructions || "").trim(),
        durationSlots: Math.max(2, Number(r.durationSlots) || 2),
      }));
    try {
      await onSave(cleaned);
      setRows(toDrafts(cleaned));
      setSaved(true);
    } catch (e) {
      setSaved(false);
      setSaveError(`Cenník sa nepodarilo uložiť: ${e?.message || e}. Zmeny NIE sú uložené — skúste to znova.`);
    }
  };

  return (
    <div className="bg-page border border-line p-4 rounded-lg space-y-3">
      <h3 className="text-lg font-semibold text-brand">Cenník vyšetrení</h3>
      <p className="text-sm text-muted">
        Prvá cena = samoplatca (bez žiadanky), druhá = doplatok so žiadankou. Ak doplatok necháte prázdny,
        vyšetrenie sa so žiadankou nebude ponúkať (len samoplatca). Do poľa <strong>Inštrukcie</strong> napíšte,
        kam má pacient prísť a ako sa pripraviť — text sa vloží do potvrdzovacieho e-mailu daného vyšetrenia.
      </p>
      <div className="hidden sm:flex gap-2 text-xs text-muted font-semibold pr-12 pl-8">
        <span className="flex-1">Názov vyšetrenia (šípkami meníte poradie v ponuke)</span>
        <span className="w-24">Trvanie</span>
        <span className="w-24 text-right">Samoplatca</span>
        <span className="w-24 text-right">Doplatok</span>
      </div>
      <div className="space-y-2">
        {rows.map((row, i) => (
          <div key={row.id} className="bg-white border border-line rounded-lg p-2 space-y-2">
            <div className="flex flex-wrap gap-2 items-center">
              <div className="flex flex-col gap-0.5">
                <button type="button" aria-label="Posunúť vyššie" onClick={() => { setSaved(false); setRows((prev) => { if (i === 0) return prev; const n = [...prev]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; }); }} disabled={i === 0} className="px-1.5 py-1 rounded-lg bg-brand-soft hover:bg-line text-brand disabled:opacity-50 text-xs leading-4" title="Posunúť vyššie">↑</button>
                <button type="button" aria-label="Posunúť nižšie" onClick={() => { setSaved(false); setRows((prev) => { if (i === prev.length - 1) return prev; const n = [...prev]; [n[i], n[i + 1]] = [n[i + 1], n[i]]; return n; }); }} disabled={i === rows.length - 1} className="px-1.5 py-1 rounded-lg bg-brand-soft hover:bg-line text-brand disabled:opacity-50 text-xs leading-4" title="Posunúť nižšie">↓</button>
              </div>
              <input
                value={row.label}
                onChange={(e) => updateRow(i, "label", e.target.value)}
                className="flex-1 min-w-[9rem] p-2 bg-white border border-muted rounded-lg text-ink text-sm"
                placeholder="Názov vyšetrenia"
              />
              <select
                value={row.durationSlots}
                onChange={(e) => updateRow(i, "durationSlots", Number(e.target.value))}
                className="w-24 p-2 bg-white border border-muted rounded-lg text-ink text-sm"
                title="Trvanie vyšetrenia (násobok 5-min slotu)"
              >
                {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => <option key={n} value={n}>{n * BASE_SLOT_MIN} min</option>)}
              </select>
              <input
                value={row.priceSelf}
                onChange={(e) => updateRow(i, "priceSelf", e.target.value)}
                className="w-20 sm:w-24 p-2 bg-white border border-muted rounded-lg text-ink text-sm text-right"
                placeholder="Cena €"
                inputMode="decimal"
              />
              <input
                value={row.priceReferral}
                onChange={(e) => updateRow(i, "priceReferral", e.target.value)}
                className="w-20 sm:w-24 p-2 bg-white border border-muted rounded-lg text-ink text-sm text-right"
                placeholder="—"
                inputMode="decimal"
              />
              <button type="button" onClick={() => removeRow(i)} className="bg-danger hover:bg-danger/90 text-white px-3 py-2 rounded-lg text-sm transition-colors" title="Odstrániť položku">✕</button>
            </div>
            <textarea
              value={row.instructions}
              onChange={(e) => updateRow(i, "instructions", e.target.value)}
              rows={2}
              className="w-full p-2 bg-white border border-muted rounded-lg text-ink text-sm"
              placeholder="Inštrukcie do e-mailu — napr. „Príďte na 2. poschodie, blok B, amb. č. 214. Buďte nalačno aspoň 6 hodín.“"
            />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={addRow} className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-2 rounded-lg transition-colors">
          + Pridať položku
        </button>
        <button
          type="button"
          onClick={() => setRows((prev) => prev.map((r) => (
            (r.instructions || "").trim() === "" && standardInstructions[r.id]
              ? { ...r, instructions: standardInstructions[r.id] }
              : r
          )))}
          className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-2 rounded-lg transition-colors"
          title="Doplní štandardnú prípravu len do prázdnych polí — vlastné texty neprepíše"
        >
          Predvyplniť štandardnú prípravu
        </button>
        <button type="button" onClick={handleSave} className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors">
          Uložiť cenník
        </button>
        {saved && <span className="text-success text-sm self-center">✓ Uložené</span>}
        {saveError && <span className="text-danger text-sm font-semibold self-center" role="alert" data-testid="pricelist-save-error">{saveError}</span>}
      </div>
    </div>
  );
};

const StatTile = ({ label, value, accent, onClick, id }) => {
  const body = (<>
    <span className={`block text-2xl font-semibold ${accent || "text-ink"}`}>{value}</span>
    <span className="block text-xs text-muted">{label}{onClick ? " ›" : ""}</span>
  </>);
  const cls = "bg-page border border-line rounded-lg p-3 text-center";
  return onClick
    ? <button type="button" onClick={onClick} data-testid={id ? `stat-${id}` : undefined} className={`${cls} hover:border-brand transition-colors`}>{body}</button>
    : <div className={cls} data-testid={id ? `stat-${id}` : undefined}>{body}</div>;
};


// Správa používateľov a rolí — len pre superadmina. Kontá sa
// zakladajú pozvánkou v Supabase; tu sa im prideľuje rola.
const roleLabels = { superadmin: "Superadmin", sestra: "Sestra", lekar: "Lekár", "": "— bez roly (bez prístupu)" };

const UsersTab = ({ onListStaff, onSetStaffRole, onRemoveStaffRole, doctors }) => {
  const [rows, setRows] = useState(null);
  const [msg, setMsg] = useMsg();
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    try {
      const data = await onListStaff();
      setRows(data);
    } catch (e) {
      setMsg(e?.message || String(e));
      setRows([]);
    }
  };
  useEffect(() => { refresh(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const apply = async (fn, okMsg) => {
    setBusy(true);
    setMsg("");
    try {
      await fn();
      setMsg("✓ " + okMsg);
      await refresh();
    } catch (e) {
      setMsg(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  if (rows === null) {
    return (
      <div className="space-y-2">
        <h3 className="text-lg font-semibold">Používatelia a roly</h3>
        <p className="text-muted">Načítavam…</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">Používatelia a roly</h3>
      <p className="text-xs text-muted">
        Nové konto najprv pozvite v Supabase (Authentication → Users → Invite user) — po prvom prihlásení sa objaví
        v tomto zozname a tu mu priradíte rolu. Bez roly sa do správy nedostane. Superadmin vidí všetko; sestra
        objednávky, termíny a poradie cenníka; lekár len svoje objednávky a svoju štatistiku.
        Rolu <b>superadmin</b> nemožno prideliť ani odobrať z aplikácie — len v SQL editore Supabase (GO-LIVE.md).
        Každý používateľ si pri prvom prihlásení nastaví dvojfaktorové overenie (MFA).
      </p>
      {rows.length === 0 && !msg && <p className="text-muted">Žiadne kontá.</p>}
      <div className="space-y-2">
        {rows.map((u) => (
          <div key={u.email} className="bg-white border border-line rounded-lg p-3 flex flex-wrap items-center gap-2">
            <span className="flex-1 min-w-[180px] text-sm font-semibold truncate">{u.email}</span>
            {u.mfa
              ? <span className="text-xs font-semibold text-success bg-success-soft border border-success/40 rounded-lg px-2 py-1" title="Dvojfaktorové overenie je aktívne">MFA ✓</span>
              : <span className="text-xs font-semibold text-warn bg-warn-soft border border-warn/30 rounded-lg px-2 py-1" title="Používateľ si ešte nenastavil autentifikátor — urobí to pri najbližšom prihlásení">bez MFA</span>}
            {u.role === "superadmin" && <span className="text-xs text-muted" title="Rola superadmin sa spravuje len v SQL editore Supabase">(len cez SQL editor)</span>}
            <select
              value={u.role}
              disabled={busy || u.role === "superadmin"}
              onChange={(e) => {
                const role = e.target.value;
                if (!role) { apply(() => onRemoveStaffRole(u.email), `Rola odobratá: ${u.email}`); return; }
                if (role === "lekar") {
                  setRows((prev) => prev.map((r) => (r.email === u.email ? { ...r, role, pendingDoctor: true } : r)));
                  return;
                }
                apply(() => onSetStaffRole(u.email, role), `Rola uložená: ${u.email} → ${roleLabels[role]}`);
              }}
              className="p-2 bg-white border border-muted rounded-lg text-ink text-sm"
            >
              {(u.role === "superadmin" ? ["superadmin"] : ["", "sestra", "lekar"]).map((r) => <option key={r} value={r}>{roleLabels[r]}</option>)}
            </select>
            {(u.role === "lekar" || u.pendingDoctor) && (
              <select
                value={u.doctorName || ""}
                disabled={busy}
                onChange={(e) => {
                  const name = e.target.value;
                  if (name) apply(() => onSetStaffRole(u.email, "lekar", name), `${u.email} → Lekár (${name})`);
                }}
                className="p-2 bg-white border border-muted rounded-lg text-ink text-sm"
                title="Ktorý lekár z Nastavení je toto konto"
              >
                <option value="">— vyberte lekára —</option>
                {doctors.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
              </select>
            )}
          </div>
        ))}
      </div>
      {msg && <p className={`text-sm font-semibold ${msg.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</p>}
    </div>
  );
};

// Ručné overenie platieb z Prehľadu: spustí párovanie s Fio bankou
// a ukáže stav všetkých aktívnych objednávok. Automat beží aj sám
// každú minútu — toto je kontrola „teraz hneď".
const PaymentsCheck = ({ onCheckPayments }) => {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setRows(await onCheckPayments());
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-page border border-line rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold text-brand">Platby</h3>
        <button
          onClick={run}
          disabled={busy}
          className="bg-brand hover:bg-brand-dark disabled:opacity-50 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
        >
          {busy ? "Overujem…" : "Overiť platby"}
        </button>
        <span className="text-xs text-muted">Párovanie s bankou beží automaticky každú minútu — tlačidlo je okamžitá kontrola (trvá ~10 sekúnd, kým banka odpovie).</span>
      </div>
      {error && <p className="text-sm text-danger font-semibold">{error}</p>}
      {rows !== null && (
        rows.length === 0 ? (
          <p className="text-sm text-muted">Žiadne aktívne objednávky.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted border-b border-line">
                  <th className="py-1.5 pr-3">Termín</th>
                  <th className="py-1.5 pr-3">Pacient</th>
                  <th className="py-1.5 pr-3">Cena</th>
                  <th className="py-1.5 pr-3">Stav</th>
                  <th className="py-1.5">Platba</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-soft">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{r.when}</td>
                    <td className="py-1.5 pr-3">{r.patient}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{r.price.toFixed(2).replace(".", ",")} €</td>
                    <td className="py-1.5 pr-3">
                      {r.paid
                        ? <span className="font-semibold text-success">Zaplatené</span>
                        : <span className="font-semibold text-warn">Čaká</span>}
                    </td>
                    <td className="py-1.5 text-xs text-ink">{r.payment}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
};

// Mesačná štatistika na odmeny — počíta VYKONANÉ a ZAPLATENÉ vyšetrenia.
// Lekárovi databáza (RLS) vráti len jeho riadky, superadminovi všetko.
const StatsTab = ({ onGetMonthlyStats, pricelist }) => {
  const [month, setMonth] = useState(() => toISODate(new Date()).slice(0, 7));
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setRows(null);
    setError("");
    const from = `${month}-01`;
    const [y, m] = month.split("-").map(Number);
    const to = toISODate(new Date(y, m, 0));
    Promise.resolve(onGetMonthlyStats(from, to))
      .then((r) => { if (alive) setRows(r); })
      .catch((e) => { if (alive) setError(e?.message || String(e)); });
    return () => { alive = false; };
  }, [month, onGetMonthlyStats]);

  const labelFor = (id) => pricelist.find((p) => p.id === id)?.label || id;
  const byDoctor = new Map();
  (rows || []).forEach((r) => {
    const key = r.doctor || "(bez lekára)";
    if (!byDoctor.has(key)) byDoctor.set(key, { count: 0, eur: 0, exams: [] });
    const d = byDoctor.get(key);
    d.count += r.count;
    d.eur += r.eur;
    d.exams.push(r);
  });
  const total = (rows || []).reduce((a, r) => ({ count: a.count + r.count, eur: a.eur + r.eur }), { count: 0, eur: 0 });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-lg font-semibold">Štatistika vyšetrení</h3>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="p-2 bg-white border border-muted rounded-lg text-ink text-sm"
        />
      </div>
      <p className="text-xs text-muted">Počítajú sa vyšetrenia so stavom Vykonané, ktoré boli zaplatené. Súčty ostávajú dostupné aj po výmaze objednávok (anonymná štatistika bez údajov pacientov).</p>
      {error && <p className="text-sm text-danger font-semibold">{error}</p>}
      {rows === null && !error ? (
        <p className="text-muted">Načítavam…</p>
      ) : byDoctor.size === 0 ? (
        <p className="text-muted">Za zvolený mesiac zatiaľ nie sú žiadne vykonané a zaplatené vyšetrenia.</p>
      ) : (
        <div className="space-y-3">
          {[...byDoctor.entries()].sort((a, b) => b[1].eur - a[1].eur).map(([doc, d]) => (
            <div key={doc} className="bg-white border border-line rounded-lg p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold">{doc}</span>
                <span className="text-sm">
                  <b>{d.count}</b> vyšetrení · <b className="text-success">{d.eur.toFixed(2).replace(".", ",")} €</b>
                </span>
              </div>
              <details className="mt-1 text-xs text-ink">
                <summary className="cursor-pointer select-none">Rozpis podľa vyšetrení</summary>
                <ul className="mt-1 space-y-0.5">
                  {d.exams.map((r) => (
                    <li key={r.examTypeId}>{labelFor(r.examTypeId)}: {r.count}× · {r.eur.toFixed(2).replace(".", ",")} €</li>
                  ))}
                </ul>
              </details>
            </div>
          ))}
          {byDoctor.size > 1 && (
            <p className="text-right text-sm font-semibold border-t border-line pt-2">
              Spolu: {total.count} vyšetrení · <span className="text-success">{total.eur.toFixed(2).replace(".", ",")} €</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
};

// Editor LEN poradia cenníka (pre sestru) — ceny a texty needituje
const PricelistOrderEditor = ({ pricelist, onSaveOrder }) => {
  const [rows, setRows] = useState(pricelist);
  const [msg, setMsg] = useMsg();
  const priceKey = pricelist.map((p) => p.id).join("|");
  useEffect(() => { setRows(pricelist); }, [priceKey]);

  const move = (i, delta) => setRows((prev) => {
    const j = i + delta;
    if (j < 0 || j >= prev.length) return prev;
    const next = [...prev];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  const save = async () => {
    setMsg("");
    try {
      await onSaveOrder(rows);
      setMsg("✓ Poradie uložené.");
    } catch (e) {
      setMsg(e?.message || String(e));
    }
  };

  return (
    <div className="space-y-3">
      <h3 className="text-lg font-semibold">Poradie vyšetrení v ponuke</h3>
      <p className="text-xs text-muted">Šípkami zmeňte poradie, v akom pacient vidí vyšetrenia. Ceny a texty môže meniť len správca.</p>
      <div className="space-y-1">
        {rows.map((r, i) => (
          <div key={r.id} className="flex items-center gap-2 bg-white border border-line rounded-lg px-3 py-1.5 text-sm">
            <span className="w-6 text-right text-muted">{i + 1}.</span>
            <span className="flex-1 truncate">{r.label}</span>
            <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="px-2 py-0.5 rounded-lg bg-brand-soft hover:bg-line text-brand disabled:opacity-50" title="Posunúť vyššie">↑</button>
            <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} className="px-2 py-0.5 rounded-lg bg-brand-soft hover:bg-line text-brand disabled:opacity-50" title="Posunúť nižšie">↓</button>
          </div>
        ))}
      </div>
      <button type="button" onClick={save} className="bg-brand hover:bg-brand-dark text-white font-semibold px-4 py-2 rounded-lg text-sm transition-colors">
        Uložiť poradie
      </button>
      {msg && <p className={`text-sm font-semibold ${msg.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</p>}
    </div>
  );
};

// suma na doklade — aj záporná (dobropis)
const fmtEur = (n) => `${(Number(n) || 0).toFixed(2).replace(".", ",")} €`;

// Tlačový náhľad faktúry (A4) — presne podľa vzoru v internom poučení.
// Používa fakturačné údaje uložené NA faktúre (platné v čase vystavenia).
const invoicePrintHtml = (inv) => {
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const d = (iso) => (iso ? iso.split("-").reverse().join(".") : "—");
  const title = inv.kind === "dobropis" ? `DOBROPIS č. ${inv.number}` : `FAKTÚRA č. ${inv.number}`;
  return `<!doctype html><html lang="sk"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  body { font-family: Arial, sans-serif; color: #111; margin: 0; }
  .page { max-width: 720px; margin: 0 auto; padding: 40px 32px; font-size: 13px; }
  h1 { font-size: 20px; text-align: center; margin: 0 0 24px; }
  .cols { display: flex; gap: 24px; margin-bottom: 20px; }
  .cols > div { flex: 1; }
  .lbl { font-size: 10px; color: #666; letter-spacing: 0.08em; margin-bottom: 4px; }
  table.items { width: 100%; border-collapse: collapse; margin-top: 16px; }
  table.items th, table.items td { padding: 6px 4px; text-align: left; }
  table.items th { border-bottom: 1px solid #333; font-size: 11px; }
  table.items td.num, table.items th.num { text-align: right; }
  tr.total td { border-top: 2px solid #111; font-weight: bold; }
  .meta td { padding: 2px 12px 2px 0; color: #444; }
  .note { margin-top: 24px; font-size: 12px; color: #333; }
  .paid { margin-top: 12px; font-weight: bold; ${""}color: #166534; }
  @media print { .page { padding: 0; } }
</style></head><body><div class="page">
  <h1>${esc(title)}</h1>
  ${inv.kind === "dobropis" && inv.relatedNumber ? `<p style="text-align:center;margin:-16px 0 20px">k faktúre č. ${esc(inv.relatedNumber)}</p>` : ""}
  <div class="cols">
    <div>
      <div class="lbl">DODÁVATEĽ</div>
      <b>${esc(inv.supplier?.name)}</b><br>
      ${esc(inv.supplier?.address)}<br>
      IČO: ${esc(inv.supplier?.ico)} &nbsp; DIČ: ${esc(inv.supplier?.dic)}<br>
      Zápis: ${esc(inv.supplier?.or)}<br>
      Kód PZS: ${esc(inv.supplier?.pzs)}<br>
      IBAN: ${esc(inv.supplier?.iban)}
    </div>
    <div>
      <div class="lbl">ODBERATEĽ</div>
      <b>${esc(inv.patientName)}</b>
      <table class="meta" style="margin-top:14px">
        <tr><td>Dátum vystavenia</td><td>${d(inv.issueDate)}</td></tr>
        <tr><td>Dátum dodania</td><td>${d(inv.deliveryDate)}</td></tr>
        <tr><td>Dátum úhrady</td><td>${d(inv.paymentDate)}</td></tr>
        <tr><td>VS platby</td><td>${esc(inv.paymentVs) || "—"}</td></tr>
        <tr><td>Objednávka</td><td>${esc(inv.orderId)}</td></tr>
      </table>
    </div>
  </div>
  <table class="items">
    <tr><th>P.č.</th><th>Popis</th><th class="num">Množ.</th><th class="num">Cena/j.</th><th class="num">Spolu</th></tr>
    <tr><td>1</td><td>${esc(inv.itemDesc)}</td><td class="num">1</td><td class="num">${fmtEur(inv.amount)}</td><td class="num">${fmtEur(inv.amount)}</td></tr>
    <tr class="total"><td></td><td>${inv.kind === "dobropis" ? "SUMA NA VRÁTENIE" : "SPOLU K ÚHRADE"}</td><td></td><td></td><td class="num">${fmtEur(inv.amount)}</td></tr>
  </table>
  ${inv.kind === "dobropis" ? "" : `<p class="paid">Stav: UHRADENÉ (${d(inv.paymentDate)})</p>`}
  <p class="note">Dodávateľ nie je platiteľom DPH.<br>Forma úhrady: online / prevodom na účet.</p>
</div></body></html>`;
};

const printInvoice = (inv) => {
  const w = window.open("", "_blank", "width=820,height=1000");
  if (!w) return;
  w.document.write(invoicePrintHtml(inv));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 400);
};

// Záložka Faktúry — kniha vydaných faktúr (len superadmin; v Supabase
// to vynucuje RLS). Sleduje aj ročný súčet zdaniteľných plnení kvôli
// limitu 50 000 € pre povinnú registráciu DPH.
const InvoicesTab = ({ onList, onIssueMissing }) => {
  const [invoices, setInvoices] = useState([]);
  const [year, setYear] = useState(new Date().getFullYear());
  const [msg, setMsg] = useMsg();
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { setInvoices(await onList()); } catch (e) { setMsg(e?.message || String(e)); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const years = [...new Set([new Date().getFullYear(), ...invoices.map((i) => i.year)])].sort((a, b) => b - a);
  const shown = invoices.filter((i) => i.year === year).sort((a, b) => b.seq - a.seq);
  const totalSum = shown.reduce((s, i) => s + i.amount, 0);
  const taxableSum = shown.filter((i) => i.taxable).reduce((s, i) => s + i.amount, 0);

  const issueMissing = async () => {
    setBusy(true); setMsg("");
    try {
      const n = await onIssueMissing();
      setMsg(`✓ Dovystavené faktúry: ${n}`);
      await load();
    } catch (e) {
      setMsg(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const rows = [["Číslo", "Druh", "K faktúre", "Vystavená", "Dodanie", "Úhrada", "Pacient", "Popis", "Suma €", "VS platby", "Zdaniteľné", "Objednávka"]];
    shown.slice().reverse().forEach((i) => rows.push([
      i.number, i.kind === "dobropis" ? "dobropis" : "faktúra", i.relatedNumber || "",
      i.issueDate, i.deliveryDate, i.paymentDate, i.patientName, i.itemDesc,
      String(i.amount).replace(".", ","), i.paymentVs, i.taxable ? "áno" : "nie", i.orderId,
    ]));
    const csv = rows.map((r) => r.map(csvCell).join(";")).join("\n");
    saveFile("\ufeff" + csv, `kniha-faktur-${year}.csv`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold text-brand mr-auto">Kniha faktúr</h3>
        <select value={year} onChange={(e) => setYear(Number(e.target.value))} className="p-2 bg-white border border-muted rounded-lg text-sm">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button onClick={exportCsv} className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-2 rounded-lg transition-colors">
          ⬇ Export CSV
        </button>
        <button onClick={issueMissing} disabled={busy} className="bg-brand hover:bg-brand-dark disabled:opacity-50 text-white text-sm font-semibold px-3 py-2 rounded-lg transition-colors">
          {busy ? "Pracujem…" : "Dovystaviť chýbajúce faktúry"}
        </button>
      </div>
      {msg && (
        <p className={`text-sm font-semibold ${msg.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</p>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
        <span className="bg-soft rounded-lg px-3 py-2">Dokladov: <b>{shown.length}</b></span>
        <span className="bg-soft rounded-lg px-3 py-2">Spolu {year}: <b>{fmtEur(totalSum)}</b></span>
        <span className="bg-soft rounded-lg px-3 py-2" title="Diagnostické USG je oslobodené a do obratu pre DPH sa nepočíta.">
          Zdaniteľné plnenia {year}: <b>{fmtEur(taxableSum)}</b> / 50 000 €
        </span>
      </div>
      {taxableSum >= 45000 && (
        <p className="text-sm font-semibold text-warn bg-warn-soft border border-warn/30 p-3 rounded-lg">
          ⚠ Zdaniteľné plnenia sa blížia k 50 000 € — hrozí povinná registrácia pre DPH. Poraďte sa s účtovníkom.
        </p>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-muted">
          Za rok {year} zatiaľ nie sú žiadne faktúry. Faktúra sa vystaví automaticky pri prijatí platby —
          ale až po vyplnení fakturačných údajov v Nastaveniach.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[560px]">
            <thead>
              <tr className="text-left text-xs text-muted border-b border-line">
                <th className="py-2 pr-3">Číslo</th>
                <th className="py-2 pr-3">Vystavená</th>
                <th className="py-2 pr-3">Pacient</th>
                <th className="py-2 pr-3 text-right">Suma</th>
                <th className="py-2 pr-3">VS platby</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.number} className="border-b border-soft">
                  <td className="py-2 pr-3 font-mono font-semibold whitespace-nowrap">
                    {i.number}
                    {i.kind === "dobropis" && (
                      <span className="ml-1 text-xs font-sans font-semibold text-white bg-danger rounded-lg px-1.5 py-0.5 align-middle">DOBROPIS</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">{i.issueDate?.split("-").reverse().join(".")}</td>
                  <td className="py-2 pr-3">{i.patientName}</td>
                  <td className={`py-2 pr-3 text-right font-semibold whitespace-nowrap ${i.amount < 0 ? "text-danger" : ""}`}>{fmtEur(i.amount)}</td>
                  <td className="py-2 pr-3 font-mono">{i.paymentVs || "—"}</td>
                  <td className="py-2 text-right">
                    <button onClick={() => printInvoice(i)} className="bg-brand-soft hover:bg-line text-brand text-xs font-semibold px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap">
                      Zobraziť / PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted">
        Faktúry sa uchovávajú 10 rokov a mažú sa nezávisle od objednávok. Dobropis sa vystaví automaticky
        pri stornovaní zaplatenej objednávky. Na dokladoch nie sú žiadne zdravotné údaje.
      </p>
    </div>
  );
};

// záložky v adrese: #/usg/kalendar …
const USG_TABS = { cakaren: "cakaren", kalendar: "calendar", objednavky: "orders", statistika: "stats", faktury: "invoices", cennik: "order", nastavenia: "settings", pouzivatelia: "users" };

const AdminView = ({ orders, openSlots, settings, pricelist, onOpenWindow, onCloseSlot, onCloseSlots, onCloseDay, onSetStatus, onSetPaid, onReschedule, onChangeDoctor, onUpdatePatient, onSaveSettings, onSavePricelist, onSavePricelistOrder, onGetMonthlyStats, onListStaff, onSetStaffRole, onRemoveStaffRole, onCheckPayments, onListInvoices, onIssueMissingInvoices, isSupabase = false, onOpenAttachment, role = "superadmin", doctorName = "", onAddStaffOrder,
  base = "", loaded = { settings: true, pricelist: true, orders: true }, loadError = "", loadedAt = 0, onReload }) => {
  // po polnoci sa „dnes“ posunie samo — aj vybraný deň v kalendári, ak bol dnešný
  const todayIso = useToday((prev, now) => { setSelectedDate((d) => (d === prev ? now : d)); setWeekStart((d) => (d === prev ? now : d)); setWinFrom((d) => (d === prev ? now : d)); setWinTo((d) => (d === prev ? now : d)); });
  const nav = useTab(base, USG_TABS);
  const { tab, setTab } = nav;
  // ručné pridanie pacienta (rucne-001) — všetky roly vrátane lekára; null = formulár zatvorený
  const [addOpen, setAddOpen] = useState(null);
  const addRef = useRef(null);
  const openAdd = (init = {}) => { setAddOpen({ ...init, k: Date.now() }); setTimeout(() => addRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0); };
  const occupiedAll = useMemo(() => orders.filter(isSlotOccupying).flatMap((o) => orderCellTimes(o).map((t) => ({ date: o.date, time: t }))), [orders]);
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [dayDetailId, setDayDetailId] = useState(null);
  // klik na termín v týždennom prehľade / dennom rozpise presunie
  // obrazovku na kartu objednávky (inak je pod rozpisom a nevidno ju)
  const dayDetailRef = useRef(null);
  useEffect(() => {
    if (!dayDetailId || !dayDetailRef.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    dayDetailRef.current.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [dayDetailId]);
  // týždenný prehľad = 7 dní od dneška (operačne užitočnejšie než
  // kalendárny týždeň, ktorý by na konci týždňa ukazoval hlavne minulé dni)
  const [weekStart, setWeekStart] = useState(todayIso);
  const [winFrom, setWinFrom] = useState(todayIso);
  const [winTo, setWinTo] = useState(todayIso);
  const [winTimeFrom, setWinTimeFrom] = useState("07:30");
  const [winTimeTo, setWinTimeTo] = useState("14:30");
  const [winDoctor, setWinDoctor] = useState("");
  const [winSkipWeekends, setWinSkipWeekends] = useState(true);
  // predvolene len objednávky na vybavenie (nové + potvrdené); vykonané, neprišiel a kôš na vyžiadanie
  const [fStatus, setFStatus] = useState("open");
  const [fPaid, setFPaid] = useState("all");
  const [fText, setFText] = useState("");
  const [fDate, setFDate] = useState("");
  const [sortMode, setSortMode] = useState("termin_asc");
  const payState = paymentStatus(settings); // IBAN je len na čítanie (audit vlna 8)
  // odkazy z prehľadu: #/usg/pridat otvorí formulár, #/usg/objednavky/<číslo alebo meno> predvyplní hľadanie
  useEffect(() => {
    if (nav.slug === "pridat") openAdd({});
    if (nav.slug === "neuzavrete") setTimeout(() => document.querySelector('[data-testid="unclosed-past"]')?.scrollIntoView({ block: "center" }), 600);
    if (nav.tab === "orders" && nav.arg) { setFText(nav.arg); setFStatus("all"); setFPaid("all"); setFDate(""); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.visit]);
  const [smsVerifyDraft, setSmsVerifyDraft] = useState(Boolean(settings.smsVerify));
  useEffect(() => { setSmsVerifyDraft(Boolean(settings.smsVerify)); }, [settings.smsVerify]);
  const [referralFromDraft, setReferralFromDraft] = useState(settings.referralFrom || "");
  const [doctorsDraft, setDoctorsDraft] = useState(() => normalizeDoctors(settings.doctors));
  const [invDraft, setInvDraft] = useState({
    name: settings.invoiceName || "", address: settings.invoiceAddress || "",
    ico: settings.invoiceIco || "", dic: settings.invoiceDic || "",
    or: settings.invoiceOr || "", pzs: settings.invoicePzs || "",
  });
  const [actionError, setActionError] = useState("");
  const [actionInfo, setActionInfo] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  // nastavenia sa načítavajú z databázy až po prvom vykreslení — drafty dorovnať
  const doctorsKey = JSON.stringify(settings.doctors || []);
  useEffect(() => { setReferralFromDraft(settings.referralFrom || ""); }, [settings.referralFrom]);
  useEffect(() => {
    setInvDraft({
      name: settings.invoiceName || "", address: settings.invoiceAddress || "",
      ico: settings.invoiceIco || "", dic: settings.invoiceDic || "",
      or: settings.invoiceOr || "", pzs: settings.invoicePzs || "",
    });
  }, [settings.invoiceName, settings.invoiceAddress, settings.invoiceIco, settings.invoiceDic, settings.invoiceOr, settings.invoicePzs]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setDoctorsDraft(normalizeDoctors(settings.doctors)); }, [doctorsKey]);

  // každá akcia viditeľne potvrdí úspech alebo vypíše presnú chybu
  const run = async (fn, okMessage) => {
    setActionError("");
    setActionInfo("");
    setActionBusy(true);
    try {
      await fn();
      if (okMessage) {
        setActionInfo(okMessage);
        setTimeout(() => setActionInfo(""), 4000);
      }
    } catch (e) {
      const m = e?.message || String(e);
      setActionError(m);
      showToast(`Akcia zlyhala: ${m}`, "err");
    } finally {
      setActionBusy(false);
    }
  };
  const doSetStatus = (...args) => run(() => onSetStatus(...args), "Uložené.");
  const doSetPaid = (...args) => run(() => onSetPaid(...args), "Platba zaznamenaná.");
  const doReschedule = (...args) => run(() => onReschedule(...args), "Termín presunutý.");
  const doChangeDoctor = (...args) => run(() => onChangeDoctor(...args), "Lekár zmenený — pacient dostane notifikáciu.");
  const doCloseDay = (iso) => {
    const free = freeSlotsFor(iso).length;
    if (free === 0) { showToast("V tento deň nie sú voľné termíny na zatvorenie.", "err"); return; }
    if (!window.confirm(`Zavrieť všetky voľné termíny dňa ${formatDateHuman(iso)} (${free * BASE_SLOT_MIN} min)?\n\nObjednaní pacienti ostávajú.`)) return;
    run(() => onCloseDay(iso), "Voľné termíny dňa zatvorené.");
  };
  const doOpenAttachment = (...args) => run(() => onOpenAttachment(...args));

  const doctors = normalizeDoctors(settings.doctors);

  const freeSlotsFor = (iso) => {
    const open = openSlots[iso] || [];
    const taken = new Set(orders.filter((o) => o.date === iso && isSlotOccupying(o)).flatMap(orderCellTimes));
    return open.filter((slot) => !taken.has(slot.time));
  };

  // Začiatky pre PRESUN objednávky: ponúknu sa len časy, kde sa zmestí
  // celé trvanie vyšetrenia do súvislých otvorených buniek jedného
  // lekára (bunky presúvanej objednávky sa nepočítajú ako obsadené).
  const reschedStartsFor = (iso, durationMin = 10, excludeId = null, examTypeId = null) => {
    const open = (openSlots[iso] || []).slice().sort((a, b) => a.time.localeCompare(b.time));
    const openByTime = new Map(open.map((s) => [s.time, s]));
    const taken = new Set(
      orders.filter((o) => o.date === iso && o.id !== excludeId && isSlotOccupying(o)).flatMap(orderCellTimes)
    );
    const need = Math.max(1, Math.round(durationMin / BASE_SLOT_MIN));
    const minT = earliestTimeFor(iso, ""); // dnes už uplynuté časy neponúkať (pacient by dostal správu o presune do minulosti)
    return open.filter((slot) => {
      if (minT && slot.time < minT) return false;
      // len lekár, ktorý dané vyšetrenie vykonáva (rovnaké pravidlo ako pacientska ponuka)
      if (examTypeId && !doctorDoesExam(doctors, slot.doctor, examTypeId)) return false;
      for (let i = 0; i < need; i++) {
        const cell = openByTime.get(addMinutes(slot.time, i * BASE_SLOT_MIN));
        if (!cell || cell.doctor !== slot.doctor || taken.has(cell.time)) return false;
      }
      return true;
    });
  };

  const pending = orders
    .filter((o) => o.status === "new" && o.date >= todayIso) // minulé sú v „Neuzavreté z minulých dní“
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  // rozdelenie žiadostí: zaplatené (pripravené na potvrdenie) vs. čakajúce na platbu
  const pendingPaid = pending.filter((o) => o.paid || !(o.price > 0));
  const pendingUnpaid = pending.filter((o) => !o.paid && o.price > 0);

  const todayProgram = orders
    .filter((o) => o.date === todayIso && (o.status === "confirmed" || o.status === "new"))
    .sort((a, b) => a.time.localeCompare(b.time));

  // Čakáreň: živý pracovný zoznam dnešných pacientov — hore tí, čo cez QR
  // check-in potvrdili príchod (v poradí príchodov), pod nimi očakávaní.
  const waitingRoom = todayProgram.filter((o) => o.arrivedAt)
    .sort((a, b) => (a.arrivedAt || "").localeCompare(b.arrivedAt || ""));
  const expectedToday = todayProgram.filter((o) => !o.arrivedAt);
  // dnes už uzavreté (Vykonané / Neprišiel) — aby sa omyl dal hneď vrátiť
  const settledToday = orders.filter((o) => o.date === todayIso && (o.status === "done" || o.status === "noshow")).sort((a, b) => a.time.localeCompare(b.time));
  // minulé termíny, ktoré nikto neuzavrel
  const unclosed = orders.filter((o) => o.date < todayIso && (o.status === "confirmed" || o.status === "new"))
    .sort((a, b) => `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`));

  const next7 = (() => {
    const end = new Date(); end.setDate(end.getDate() + 6); // dnes + 6 = 7 dní
    const endIso = toISODate(end);
    return orders.filter((o) => isSlotOccupying(o) && o.date >= todayIso && o.date <= endIso).length;
  })();

  const unpaidCount = orders.filter((o) => isSlotOccupying(o) && !o.paid && o.price > 0 && (o.status === "new" || o.status === "confirmed")).length;

  // text a dátum filtrujú základ; počty na čipoch stavov/platby sa
  // počítajú z tohto základu, aby sedeli s tým, čo personál vidí
  const textDateFiltered = orders
    .filter((o) => !fDate || o.date === fDate)
    .filter((o) => {
      return matchesQuery(fText, [o.patient.name, o.id, o.doctor, o.variableSymbol, o.patient.email, o.exam.label], o.patient.phone);
    });
  const statusCounts = textDateFiltered.reduce((acc, o) => { acc[o.status] = (acc[o.status] || 0) + 1; return acc; }, {});
  const paidCount = textDateFiltered.filter((o) => o.paid).length;
  const byCreated = sortMode === "objednane_desc";
  const filteredOrders = textDateFiltered
    .filter((o) => fStatus === "all" || (fStatus === "open" ? (o.status === "new" || o.status === "confirmed") : o.status === fStatus))
    .filter((o) => fPaid === "all" || (fPaid === "paid" ? o.paid : !o.paid && o.price > 0))
    .sort((a, b) => {
      if (sortMode === "objednane_desc") return (b.createdAt || "").localeCompare(a.createdAt || "");
      if (sortMode === "termin_desc") return `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`);
      return `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`);
    });
  // zoskupenie podľa dňa (termínu, resp. dňa objednania pri „najnovšie objednané")
  const ordersByDay = [];
  filteredOrders.forEach((o) => {
    const key = byCreated ? (o.createdAt || "").slice(0, 10) : o.date;
    const last = ordersByDay[ordersByDay.length - 1];
    if (last && last.date === key) last.items.push(o);
    else ordersByDay.push({ date: key, items: [o] });
  });

  const exportCsv = () => {
    const rows = [["Dátum", "Čas", "Lekár", "Stav", "Zaplatené", "Pacient", "Narodený", "Telefón", "E-mail", "Vyšetrenie", "Cena €", "Žiadanka", "VS", "Objednávka", "Poznámka"]];
    filteredOrders.forEach((o) => rows.push([
      o.date, o.time, o.doctor || "", usgStatuses[o.status].label, o.paid ? "áno" : "nie", o.patient.name,
      o.patient.birthNumber || o.patient.birthDate || "", o.patient.phone, o.patient.email,
      o.exam.label, o.price == null ? "" : String(o.price).replace(".", ","), o.hasReferral ? "áno" : "nie", o.variableSymbol || "", o.id, o.statusNote || "",
    ]));
    const csv = rows.map((r) => r.map(csvCell).join(";")).join("\n");
    saveFile("\ufeff" + csv, `usg-objednavky-${toISODate(new Date())}.csv`);
  };

  const shiftIso = (iso, days) => {
    const d = new Date(`${iso}T12:00:00`);
    d.setDate(d.getDate() + days);
    return toISODate(d);
  };

  // Zlúčené úseky dňa: susedné 5-min bunky jednej objednávky (resp.
  // súvislé voľno jedného lekára) tvoria jeden blok. Voľný blok si
  // pamätá svoje bunky, aby sa dal zavrieť naraz. Používa týždenný
  // aj denný pohľad.
  const daySegmentsFor = (iso) => {
    const cells = (openSlots[iso] || []).slice().sort((a, b) => a.time.localeCompare(b.time));
    const orderByCell = new Map(
      orders.filter((o) => o.date === iso && isSlotOccupying(o)).flatMap((o) => orderCellTimes(o).map((t) => [t, o]))
    );
    const segments = [];
    cells.forEach((cell) => {
      const order = orderByCell.get(cell.time) || null;
      const last = segments[segments.length - 1];
      const merges = last && last.end === cell.time && (
        (order && last.order && last.order.id === order.id) ||
        (!order && !last.order && last.doctor === cell.doctor)
      );
      if (merges) {
        last.end = addMinutes(cell.time, BASE_SLOT_MIN);
        if (!order) last.cells.push(cell.time);
      } else {
        segments.push({ start: cell.time, end: addMinutes(cell.time, BASE_SLOT_MIN), order, doctor: cell.doctor, cells: order ? [] : [cell.time] });
      }
    });
    // Objednávky, ktorých bunky NIE SÚ medzi otvorenými (napr. obnovené
    // z koša po zatvorení dňa) — inak by v rozpise úplne chýbali a
    // personál by o nich nevedel, hoci pacient príde.
    const shownIds = new Set(segments.filter((s) => s.order).map((s) => s.order.id));
    orders
      .filter((o) => o.date === iso && isSlotOccupying(o) && !shownIds.has(o.id))
      .forEach((o) => segments.push({
        start: o.time, end: addMinutes(o.time, o.durationMin || 10),
        order: o, doctor: o.doctor, cells: [], outOfHours: true,
      }));
    segments.sort((a, b) => a.start.localeCompare(b.start));
    const open = cells.length;
    const free = freeSlotsFor(iso).length;
    return { iso, open, free, booked: open - free, segments };
  };

  // program dňa na tlač (aj PDF) a export do Excelu — objednaní okrem zrušených, podľa času
  const dayProgram = (iso) => ({
    heading: "USG vyšetrenia", iso,
    dateLabel: formatDateHuman(iso),
    rows: orders.filter((o) => o.date === iso && isSlotOccupying(o)).sort((a, b) => a.time.localeCompare(b.time)).map((o) => ({
      time: o.time, end: o.durationMin ? addMinutes(o.time, o.durationMin) : "", name: o.patient.name, birth: formatBirth(o.patient).replace(/^nar\. /, ""),
      phone: o.patient.phone, exam: o.exam.label, doctor: o.doctor, status: usgStatuses[o.status]?.label || o.status,
      notes: [o.price > 0 ? `${o.paid ? "zaplatené" : "NEZAPLATENÉ"} ${formatPrice(o.price)}${o.hasReferral ? " (doplatok, so žiadankou)" : ""}` : "bez platby",
        o.exam.reason ? `Pozn.: ${o.exam.reason}` : "", o.createdBy ? `zadal(a) ručne ${o.createdBy}` : "", o.notifyPatient === false ? "bez SMS / e-mailov" : ""],
    })),
  });
  const printDay = (iso) => { if (confirmStale(loadError, loadedAt)) printDayProgram(dayProgram(iso)); };
  const exportDay = (iso) => { if (confirmStale(loadError, loadedAt)) exportDayProgram(dayProgram(iso)); };

  const week = Array.from({ length: 7 }, (_, i) => daySegmentsFor(shiftIso(weekStart, i)));
  const daySeg = daySegmentsFor(selectedDate);

  // zavrie všetky voľné 5-min bunky jedného bloku naraz
  const doCloseSegment = (iso, cellTimes) => {
    if (!window.confirm(`Zavrieť voľný blok ${cellTimes[0]}–${addMinutes(cellTimes[cellTimes.length - 1], BASE_SLOT_MIN)} (${formatDateHuman(iso)})?`)) return;
    run(async () => {
      if (onCloseSlots) { await onCloseSlots(iso, cellTimes); return; } // jeden dotaz namiesto N (audit UX 1)
      for (const t of cellTimes) await onCloseSlot(iso, t);
    }, "Voľný blok zatvorený.");
  };

  const handleOpenWindow = () => {
    const days = winFrom && winTo && winFrom <= winTo ? Math.round((new Date(`${winTo}T12:00:00`) - new Date(`${winFrom}T12:00:00`)) / 86400000) + 1 : 0;
    if (days > 14 && !window.confirm(`Otvoriť termíny v rozsahu ${days} dní (${formatDateHuman(winFrom)} – ${formatDateHuman(winTo)})?`)) return;
    run(async () => {
      await onOpenWindow({
        dateFrom: winFrom, dateTo: winTo,
        timeFrom: winTimeFrom, timeTo: winTimeTo,
        doctor: winDoctor,
        skipWeekends: winFrom !== winTo && winSkipWeekends, // jeden vybraný deň sa otvorí, aj keď je sobota
      });
      setSelectedDate(winFrom >= todayIso ? winFrom : todayIso);
    }, "Termíny otvorené a uložené.");
  };

  // otvoriť objednávku z prehľadu: kalendár má detail pod dňom; lekár kalendár nemá → hľadanie podľa čísla
  const openOrder = (o) => {
    if (role !== "lekar") { setSelectedDate(o.date); setDayDetailId(o.id); setTab("calendar"); return; }
    setFText(o.id); setFStatus("all"); setFPaid("all"); setFDate(""); setTab("orders");
  };
  const goOrders = ({ status = "open", paid = "all", date = "" } = {}) => { setFStatus(status); setFPaid(paid); setFDate(date); setFText(""); setTab("orders"); };
  const goTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  // lekár nemôže zapísať platbu ani zmeniť lekára (databáza to odmietne) — tlačidlá sa mu neukážu
  const card = {
    onSetStatus: doSetStatus, onSetPaid: role === "lekar" ? null : doSetPaid, onReschedule: doReschedule, freeSlotsFor: reschedStartsFor,
    onOpenAttachment: doOpenAttachment, doctors: settings.doctors, onChangeDoctor: role === "lekar" ? null : doChangeDoctor, onUpdatePatient,
  };

  // Záložky podľa roly: superadmin všetko; sestra bez štatistiky a
  // nastavení (poradie cenníka má vlastnú záložku); lekár len svoje
  // objednávky (filtruje databáza) a svoju štatistiku.
  const allTabs = [
    { id: "overview", label: `Prehľad${pending.length > 0 ? ` (${pending.length})` : ""}`, roles: ["superadmin", "sestra", "lekar"] },
    { id: "cakaren", label: `Čakáreň${waitingRoom.length > 0 ? ` (${waitingRoom.length})` : ""}`, roles: ["superadmin", "sestra", "lekar"] },
    { id: "calendar", label: "Kalendár", roles: ["superadmin", "sestra"] },
    { id: "orders", label: "Objednávky", roles: ["superadmin", "sestra", "lekar"] },
    { id: "stats", label: "Štatistika", roles: ["superadmin", "lekar"] },
    { id: "invoices", label: "Faktúry", roles: ["superadmin"] },
    { id: "order", label: "Poradie cenníka", roles: ["sestra"] },
    { id: "settings", label: "Nastavenia", roles: ["superadmin"] },
    ...(isSupabase ? [{ id: "users", label: "Používatelia", roles: ["superadmin"] }] : []),
  ];
  const tabs = allTabs.filter((t) => t.roles.includes(role));

  const inputDark = "p-2 bg-white border border-muted rounded-lg text-ink text-sm";

  if (role === "none") {
    return (
      <p className="text-center text-ink py-10">
        Vášmu kontu zatiaľ nebola priradená rola. Kontaktujte správcu systému.
      </p>
    );
  }
  // ak rola nemá zvolenú záložku, spadne na prvú povolenú
  const view = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? "overview");

  return (
    <div className="space-y-5">
      <LoadGate ready={loaded.orders} loadError={loadError} loadedAt={loadedAt} onReload={onReload}>
      <div className="flex flex-col-reverse md:flex-row md:items-start gap-2">
      <div className="flex md:flex-wrap gap-2 overflow-x-auto md:overflow-visible pb-1 -mx-1 px-1 md:flex-1 min-w-0">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${view === t.id ? "bg-brand text-white" : "bg-soft text-ink hover:bg-line"}`}
          >
            {t.label}
          </button>
        ))}
        {actionBusy && <span className="self-center text-xs text-muted shrink-0">ukladám…</span>}
      </div>
      {onAddStaffOrder && (
        <button type="button" onClick={() => (addOpen ? setAddOpen(null) : openAdd(view === "calendar" ? { date: selectedDate } : {}))}
          className="shrink-0 whitespace-nowrap px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-brand text-brand hover:bg-brand-soft" data-testid="staff-add-open">+ Pridať pacienta</button>
      )}
      </div>
      {addOpen && onAddStaffOrder && (
        <div ref={addRef} className="scroll-mt-20">
          <StaffAddOrder key={addOpen.k} kind="usg" pricelist={pricelist} doctors={doctors} openSlots={openSlots} occupied={occupiedAll}
            defaultDoctor={role === "lekar" ? doctorName : ""} initial={addOpen}
            onSubmit={async (o) => { const res = await onAddStaffOrder(o); setSelectedDate(o.date); return res; }}
            onClose={() => setAddOpen(null)} />
        </div>
      )}
      {actionError && (
        <div className="bg-danger-soft border border-danger/40 text-danger text-sm font-semibold p-3 rounded-lg" role="alert">
          ⚠ Akcia zlyhala: {actionError}
        </div>
      )}
      {actionInfo && (
        <div className="bg-success-soft border border-success/40 text-success text-sm font-semibold p-3 rounded-lg" role="status">
          ✓ {actionInfo}
        </div>
      )}

      {view === "overview" && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
            <StatTile id="today" label="dnešný program" value={todayProgram.length} accent="text-brand" onClick={() => goOrders({ date: todayIso })} />
            <StatTile id="confirm" label="na potvrdenie" value={pendingPaid.length} accent="text-success" onClick={() => goTo("usg-na-potvrdenie")} />
            <StatTile id="waiting-payment" label="čakajú na platbu" value={pendingUnpaid.length} accent="text-warn" onClick={() => goTo("usg-na-platbu")} />
            <StatTile id="unpaid" label="nezaplatené" value={unpaidCount} accent="text-warn" onClick={() => goOrders({ paid: "unpaid" })} />
            <StatTile id="week" label="objednaní — 7 dní" value={next7} accent="text-brand" />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-lg font-semibold text-brand">Dnešný program — {formatDateHuman(todayIso)}</h3>
              <span className="flex flex-wrap items-center justify-end gap-1.5">
                <DelaySms clinic="usg" demoRows={orders.filter((o) => o.date === todayIso).map((o) => ({ phone: o.patient.phone, status: o.status, notify: o.notifyPatient !== false, requestedBy: "" }))} />
                <DayProgramActions iso={todayIso} pickDate onPrint={printDay} onExport={exportDay} />
              </span>
            </div>
            {todayProgram.length === 0
              ? <p className="text-muted bg-white border border-line p-4 rounded-lg">{settledToday.length > 0 ? "Všetci dnešní pacienti sú vybavení." : "Dnes nie sú objednaní žiadni pacienti."}</p>
              : (
                <div className="space-y-2">
                  {todayProgram.map((o) => (
                    <TodayRow key={o.id} order={o} onOpen={openOrder}>
                      <PaidBadge order={o} />
                      <ArrivedBadge order={o} />
                      <StatusBadge order={o} />
                      {o.status === "confirmed" && (
                        <button onClick={() => doSetStatus(o.id, "done")} className="bg-brand hover:bg-brand-dark text-white text-xs font-semibold px-3 py-1.5 rounded-lg shrink-0">Vykonané</button>
                      )}
                    </TodayRow>
                  ))}
                </div>
              )}
            {settledToday.length > 0 && (
              <details className="mt-2 text-sm" data-testid="settled-today">
                <summary className="cursor-pointer select-none font-semibold text-muted">Dnes vybavení ({settledToday.length}) — keď ste sa pomýlili, vráťte ich</summary>
                <div className="space-y-2 mt-2">
                  {settledToday.map((o) => (
                    <TodayRow key={o.id} order={o} onOpen={openOrder} tone="bg-white" muted>
                      <StatusBadge order={o} />
                      <button onClick={() => doSetStatus(o.id, "confirmed")} className="bg-soft hover:bg-line text-ink text-xs font-semibold px-3 py-1.5 rounded-lg shrink-0">Vrátiť</button>
                    </TodayRow>
                  ))}
                </div>
              </details>
            )}
          </div>

          <UnclosedPast canManage onStatus={(id, st) => onSetStatus(id, st)} onOpen={(r) => openOrder(r.order)}
            rows={unclosed.map((o) => ({ id: o.id, date: o.date, time: o.time, name: o.patient.name, exam: o.exam.label, doctor: o.doctor, order: o }))} />

          <div id="usg-na-potvrdenie" className="scroll-mt-20">
            <h3 className="text-lg font-semibold text-success mb-2">Zaplatené — pripravené na potvrdenie ({pendingPaid.length})</h3>
            {pendingPaid.length === 0
              ? <p className="text-muted bg-white border border-line p-4 rounded-lg">Žiadna zaplatená žiadosť nečaká na potvrdenie.</p>
              : <div className="space-y-3">{pendingPaid.map((o) => (<UsgOrderCard key={o.id} order={o} {...card} />))}</div>}
          </div>

          <div id="usg-na-platbu" className="scroll-mt-20">
            <h3 className="text-lg font-semibold text-warn mb-2">Zadané — čakajú na platbu ({pendingUnpaid.length})</h3>
            {pendingUnpaid.length === 0
              ? <p className="text-muted bg-white border border-line p-4 rounded-lg">Žiadna žiadosť nečaká na platbu.</p>
              : <div className="space-y-3">{pendingUnpaid.map((o) => (<UsgOrderCard key={o.id} order={o} {...card} />))}</div>}
          </div>

          {isSupabase && ["superadmin", "sestra"].includes(role) && (
            <PaymentsCheck onCheckPayments={onCheckPayments} />
          )}
        </div>
      )}

      {view === "cakaren" && (
        <div className="space-y-5">
          <div>
            <h3 className="font-semibold text-brand mb-2">V čakárni ({waitingRoom.length})</h3>
            {waitingRoom.length === 0
              ? <p className="text-muted bg-white border border-line p-4 rounded-lg">
                  {todayProgram.length === 0 ? "Na dnes nie sú žiadne objednávky." : "Zatiaľ nikto nepotvrdil príchod."}
                </p>
              : (
                <div className="space-y-2">
                  {waitingRoom.map((o) => (
                    <TodayRow key={o.id} order={o} onOpen={openOrder} tone="bg-success-soft">
                      <ReferralFiles order={o} onOpen={doOpenAttachment} />
                      <ArrivedBadge order={o} />
                      <PaidBadge order={o} />
                      <StatusBadge order={o} />
                      {o.status === "new" && (
                        <button onClick={() => doSetStatus(o.id, "confirmed")} className="bg-success hover:bg-success/90 text-white text-xs font-semibold px-3 py-1.5 rounded-lg shrink-0">Potvrdiť</button>
                      )}
                      {o.status === "confirmed" && (
                        <button onClick={() => doSetStatus(o.id, "done")} className="bg-brand hover:bg-brand-dark text-white text-xs font-semibold px-3 py-1.5 rounded-lg shrink-0">Vykonané</button>
                      )}
                    </TodayRow>
                  ))}
                </div>
              )}
          </div>
          <div>
            <h3 className="font-semibold text-brand mb-2">Objednaní na dnes — ešte neprišli ({expectedToday.length})</h3>
            {expectedToday.length === 0
              ? <p className="text-muted bg-white border border-line p-4 rounded-lg">
                  {todayProgram.length === 0 ? "Na dnes nie sú žiadne objednávky." : "Všetci dnešní pacienti už potvrdili príchod."}
                </p>
              : (
                <div className="space-y-2">
                  {expectedToday.map((o) => (
                    <TodayRow key={o.id} order={o} onOpen={openOrder} tone="bg-white" muted>
                      <ReferralFiles order={o} onOpen={doOpenAttachment} />
                      <PaidBadge order={o} />
                      <StatusBadge order={o} />
                    </TodayRow>
                  ))}
                </div>
              )}
          </div>
          <p className="text-xs text-muted">Zoznam sa obnovuje automaticky (príchody cez QR check-in „Som tu" na stojane). Vybavení a zrušení pacienti zo zoznamu zmiznú.</p>
        </div>
      )}

      {view === "calendar" && (
        <div className="space-y-5">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-lg font-semibold text-brand">Týždenný prehľad</h3>
              <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted" data-testid="week-program">Program dňa {formatDateShort(selectedDate)}:
                <DayProgramActions iso={selectedDate} onPrint={printDay} onExport={exportDay} /></span>
              <div className="flex gap-2">
                <button onClick={() => setWeekStart((w) => shiftIso(w, -7))} className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-1.5 rounded-lg transition-colors">‹ Predchádzajúci</button>
                <button onClick={() => setWeekStart(todayIso)} className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-1.5 rounded-lg transition-colors">Dnes</button>
                <button onClick={() => setWeekStart((w) => shiftIso(w, 7))} className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-1.5 rounded-lg transition-colors">Nasledujúci ›</button>
              </div>
            </div>
            <div className="overflow-x-auto pb-1 -mx-1 px-1">
            <div className="grid grid-cols-7 gap-2 min-w-[640px] lg:min-w-0">
              {week.map((d) => (
                <div key={d.iso} className="min-w-[88px]">
                  <button
                    onClick={() => setSelectedDate(d.iso)}
                    title={d.iso}
                    className={`w-full px-1 py-2 rounded-lg text-xs font-semibold text-center transition-colors border ${
                      selectedDate === d.iso ? "border-brand bg-brand-soft text-brand" : d.open === 0 ? "border-line bg-soft text-muted" : "border-line bg-white text-ink"
                    }${d.iso === todayIso ? " ring-2 ring-brand/40" : ""}`}
                  >
                    {formatDateShort(d.iso)}
                    <span className="block font-normal">{d.open === 0 ? "zatvorené" : `${d.booked}/${d.open} obsadené`}</span>
                  </button>
                  <div className="mt-1 space-y-1">
                    {d.segments.map((seg) => seg.order ? (
                      <button
                        key={seg.start}
                        onClick={() => { setSelectedDate(d.iso); setDayDetailId(seg.order.id); }}
                        title={`${seg.start}–${seg.end} ${seg.order.patient.name} (${orderTone(seg.order).label})`}
                        className={`w-full text-left border rounded-lg px-1.5 py-1 text-xs leading-tight transition-colors hover:ring-2 hover:ring-brand/40 ${orderTone(seg.order).cls}`}
                      >
                        <span className="font-semibold">{seg.start}–{seg.end}</span>
                        {!seg.order.paid && seg.order.price > 0 && <span className="font-semibold"> !</span>}
                        <span className="block truncate">{seg.order.patient.name}</span>
                      </button>
                    ) : (
                      <div
                        key={seg.start}
                        title={seg.doctor || undefined}
                        className="w-full border border-dashed border-brand/40 text-brand rounded-lg px-1.5 py-1 text-xs leading-tight bg-white"
                      >
                        {seg.start}–{seg.end}
                        {seg.doctor && <span className="block truncate text-muted">{seg.doctor}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-ink">
              <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-lg border border-dashed border-success" /> voľné</span>
              <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-lg bg-warn-soft border border-warn/30" /> nezaplatená (!)</span>
              <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-lg bg-brand-soft border border-brand" /> zaplatená — čaká na potvrdenie</span>
              <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-lg bg-brand" /> potvrdená a zaplatená</span>
              <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-lg bg-soft border border-line" /> vybavená</span>
            </div>
          </div>

          <details className="bg-page border border-line rounded-lg p-4 group">
            <summary className="text-sm font-semibold text-brand cursor-pointer select-none list-none flex items-center gap-2">
              <span className="inline-block transition-transform group-open:rotate-90">▸</span> Otvoriť termíny
            </summary>
            <div className="space-y-3 mt-3">
            <p className="text-xs text-muted">Zvoľte deň (alebo rozsah dní), časové okno a prípadne lekára. Termíny sa otvoria v 5-minútovej mriežke.</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <div>
                <label className="block text-xs text-muted mb-1">Deň od</label>
                <input type="date" value={winFrom} onChange={(e) => { setWinFrom(e.target.value); if (e.target.value > winTo) setWinTo(e.target.value); }} className={`w-full ${inputDark}`} />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Deň do</label>
                <input type="date" value={winTo} onChange={(e) => setWinTo(e.target.value)} className={`w-full ${inputDark}`} />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Čas od</label>
                <input type="time" value={winTimeFrom} onChange={(e) => setWinTimeFrom(e.target.value)} className={`w-full ${inputDark}`} />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Čas do</label>
                <input type="time" value={winTimeTo} onChange={(e) => setWinTimeTo(e.target.value)} className={`w-full ${inputDark}`} />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Mriežka</label>
                <p className="text-sm text-ink py-2">5 min — dĺžku určuje cenník</p>
              </div>
              <div className="col-span-2">
                <label className="block text-xs text-muted mb-1">Lekár</label>
                <select value={winDoctor} onChange={(e) => setWinDoctor(e.target.value)} className={`w-full ${inputDark}`}>
                  <option value="">— neurčený —</option>
                  {doctors.map((d) => (<option key={d.name} value={d.name}>{d.name}</option>))}
                </select>
              </div>
              <label className="flex items-end gap-2 text-xs text-ink pb-2 cursor-pointer">
                <input type="checkbox" checked={winSkipWeekends} onChange={(e) => setWinSkipWeekends(e.target.checked)} className="w-4 h-4 accent-brand" />
                preskočiť víkendy
              </label>
            </div>
            {doctors.length === 0 && (
              <p className="text-xs text-warn">Tip: lekárov na priraďovanie pridáte v záložke Nastavenia.</p>
            )}
            <button onClick={handleOpenWindow} className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors">
              Otvoriť termíny
            </button>
            </div>
          </details>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-lg font-semibold text-brand flex flex-wrap items-center gap-2">Deň: {formatDateHuman(selectedDate)} <DayProgramActions iso={selectedDate} onPrint={printDay} onExport={exportDay} /></h3>
              <div className="flex items-center gap-2">
                <input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} className={inputDark} />
                <button onClick={() => doCloseDay(selectedDate)} className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-2 rounded-lg transition-colors">
                  Zavrieť voľné
                </button>
              </div>
            </div>
            {daySeg.segments.length === 0
              ? (
                <div className="text-muted bg-white border border-line p-4 rounded-lg space-y-2">
                  <p>V tento deň nie sú otvorené žiadne termíny.</p>
                  {onAddStaffOrder && selectedDate >= todayIso && (
                    <button type="button" onClick={() => openAdd({ date: selectedDate })} className="bg-white border border-brand text-brand hover:bg-brand-soft text-sm font-semibold px-4 py-2 rounded-lg">+ Pridať pacienta na tento deň</button>
                  )}
                </div>
              )
              : (
                <div className="space-y-1.5">
                  <p className="text-xs text-muted">{daySeg.booked}/{daySeg.open} obsadené · obsadené bloky otvoríte kliknutím, voľné bloky zavriete krížikom</p>
                  {daySeg.segments.map((seg) => {
                    if (seg.order) {
                      const active = dayDetailId === seg.order.id;
                      const tone = orderTone(seg.order);
                      return (
                        <button
                          key={seg.start}
                          type="button"
                          onClick={() => setDayDetailId(active ? null : seg.order.id)}
                          className={`w-full flex flex-wrap items-center gap-x-3 gap-y-1 text-left px-3 py-2.5 rounded-lg border transition-colors ${tone.cls} ${active ? "ring-2 ring-brand/60" : "hover:ring-2 hover:ring-brand/30"}`}
                        >
                          <span className="font-mono font-semibold text-sm shrink-0 whitespace-nowrap">{seg.start}–{seg.end}</span>
                          {seg.outOfHours && <span className="shrink-0 text-xs font-semibold text-warn bg-warn-soft border border-warn/30 rounded-lg px-1.5 py-0.5">mimo otvorených hodín</span>}
                          <span className="flex-1 min-w-0 basis-40">
                            <span className="block font-semibold truncate">{seg.order.patient.name}</span>
                            <span className="block text-xs opacity-80 truncate">{seg.order.exam.label}{seg.order.doctor ? ` · ${seg.order.doctor}` : ""}</span>
                          </span>
                          <span className="flex items-center gap-2 shrink-0">
                            <PaidBadge order={seg.order} />
                            <ArrivedBadge order={seg.order} />
                            <span className={`${usgStatuses[seg.order.status].badge} text-xs font-semibold px-2 py-1 rounded-lg`}>{usgStatuses[seg.order.status].label}</span>
                          </span>
                        </button>
                      );
                    }
                    return (
                      <div key={seg.start} className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 rounded-lg border border-dashed border-success/60 bg-success-soft">
                        <span className="font-mono font-semibold text-sm text-success shrink-0 whitespace-nowrap">{seg.start}–{seg.end}</span>
                        <span className="flex-1 min-w-0 basis-32 text-sm text-success truncate">voľné{seg.doctor ? ` · ${seg.doctor}` : ""}</span>
                        {onAddStaffOrder && (
                          <button type="button" onClick={() => openAdd({ date: selectedDate, time: seg.start, doctor: seg.doctor || "" })} title="Pridať pacienta do tohto času"
                            className="text-brand text-xs font-semibold shrink-0 py-1 px-2 rounded-lg hover:bg-brand-soft" data-testid="free-add">+ Pacient</button>
                        )}
                        <button
                          onClick={() => doCloseSegment(selectedDate, seg.cells)}
                          title="Zavrieť termín"
                          className="text-danger hover:text-danger text-xs font-semibold shrink-0 py-1"
                        >
                          ✕ Zavrieť
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            {dayDetailId && (() => {
              const o = orders.find((x) => x.id === dayDetailId);
              if (!o || o.date !== selectedDate) return null;
              return (
                <div className="mt-3 scroll-mt-24" ref={dayDetailRef}>
                  <p className="text-xs text-muted mb-1">Detail objednávky — {o.time}</p>
                  <UsgOrderCard order={o} {...card} />
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {view === "orders" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              value={fText}
              onChange={(e) => setFText(e.target.value)}
              placeholder="Hľadať: meno, telefón, lekár, číslo objednávky…"
              className={`w-full sm:w-auto sm:flex-1 min-w-0 ${inputDark}`}
            />
            <input type="date" value={fDate} onChange={(e) => setFDate(e.target.value)} className={inputDark} />
            {fDate && <button onClick={() => setFDate("")} className="text-xs text-muted hover:text-ink">✕ dátum</button>}
          </div>
          <div className="flex flex-wrap gap-1.5 items-center">
            <FilterChip active={fStatus === "open"} onClick={() => setFStatus("open")} label={`Na vybavenie (${(statusCounts.new || 0) + (statusCounts.confirmed || 0)})`} />
            <FilterChip active={fStatus === "all"} onClick={() => setFStatus("all")} label={`Všetky (${textDateFiltered.length})`} />
            {Object.entries(usgStatuses).map(([key, st]) => (
              <FilterChip key={key} active={fStatus === key} onClick={() => setFStatus(key)} label={`${key === "rejected" ? "Kôš" : st.label} (${statusCounts[key] || 0})`} />
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5 items-center">
            <span className="text-xs text-muted mr-1">Platba:</span>
            <FilterChip active={fPaid === "all"} onClick={() => setFPaid("all")} label="Všetko" />
            <FilterChip active={fPaid === "paid"} onClick={() => setFPaid("paid")} label={`Zaplatené (${paidCount})`} />
            <FilterChip active={fPaid === "unpaid"} onClick={() => setFPaid("unpaid")} label={`Nezaplatené (${textDateFiltered.filter((o) => !o.paid && o.price > 0).length})`} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">{filteredOrders.length} objednávok</p>
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted">Zoradiť:</label>
              <select value={sortMode} onChange={(e) => setSortMode(e.target.value)} className="p-2 bg-white border border-muted rounded-lg text-sm">
                <option value="termin_asc">Najbližší termín</option>
                <option value="objednane_desc">Najnovšie objednané</option>
                <option value="termin_desc">Najvzdialenejší termín</option>
              </select>
              <button onClick={exportCsv} className="bg-brand-soft hover:bg-line text-brand text-xs font-semibold px-3 py-2 rounded-lg transition-colors">
                ⬇ Export CSV
              </button>
            </div>
          </div>
          {fStatus === "open" && (statusCounts.done || 0) > 0 && (
            <button type="button" onClick={() => setFStatus("done")} className="text-xs font-semibold text-brand hover:underline" data-testid="show-settled">
              Vykonané sú skryté ({statusCounts.done}) — zobraziť ›
            </button>
          )}
          {filteredOrders.length === 0
            ? <p className="text-muted bg-white border border-line p-4 rounded-lg">{fStatus === "open" ? "Nič nečaká na vybavenie." : "Žiadne objednávky nezodpovedajú filtrom."}</p>
            : (
              <div className="space-y-4">
                {ordersByDay.map((day) => (
                  <div key={day.date}>
                    <h4 className="text-sm font-semibold text-brand border-b border-line pb-1 mb-2">
                      {byCreated ? "Objednané " : ""}{formatDateHuman(day.date)} — {day.items.length} {day.items.length === 1 ? "objednávka" : day.items.length < 5 ? "objednávky" : "objednávok"}
                    </h4>
                    <div className="space-y-3">
                      {day.items.map((o) => (<UsgOrderCard key={o.id} order={o} {...card} />))}
                    </div>
                  </div>
                ))}
              </div>
            )}
        </div>
      )}

      {view === "stats" && (
        <StatsTab onGetMonthlyStats={onGetMonthlyStats} pricelist={pricelist} />
      )}

      {view === "invoices" && (
        <InvoicesTab onList={onListInvoices} onIssueMissing={onIssueMissingInvoices} />
      )}

      {view === "order" && (
        <PricelistOrderEditor pricelist={pricelist} onSaveOrder={onSavePricelistOrder} />
      )}

      {view === "users" && (
        <UsersTab onListStaff={onListStaff} onSetStaffRole={onSetStaffRole} onRemoveStaffRole={onRemoveStaffRole} doctors={doctors} />
      )}

      {view === "settings" && !(loaded.settings && loaded.pricelist) && (
        <p className="text-center text-muted py-10" role="status">Nastavenia sa ešte nenačítali. {loadError ? "Skúste stránku obnoviť." : "Chvíľu počkajte…"}</p>
      )}
      {view === "settings" && loaded.settings && loaded.pricelist && (
        <div className="space-y-5">
          {/* denný program e-mailom sestrám (denny-program-001) — záložka Nastavenia je len pre superadmina */}
          <DayMailSettings clinic="usg" />
          <div className="bg-page border border-line p-4 rounded-lg space-y-3">
            <h3 className="text-lg font-semibold text-brand">Lekári</h3>
            <p className="text-sm text-muted">
              Ku každému lekárovi vyberte vyšetrenia, ktoré robí — pacient po zvolení vyšetrenia uvidí len
              termíny lekárov, ktorí ho vykonávajú. Ak nevyberiete žiadne, lekár robí všetky. Pracovné dni
              lekára nastavíte otvorením termínov preňho v záložke Kalendár.
            </p>
            <div className="space-y-2">
              {doctorsDraft.map((doc, di) => (
                <div key={di} className="bg-white border border-line rounded-lg p-2 space-y-2">
                  <div className="flex gap-2 items-center">
                    <input
                      value={doc.name}
                      onChange={(e) => setDoctorsDraft((prev) => prev.map((d, i) => i === di ? { ...d, name: e.target.value } : d))}
                      className="flex-1 p-2 bg-white border border-muted rounded-lg text-ink text-sm"
                      placeholder="MUDr. Meno Priezvisko"
                    />
                    <button type="button" onClick={() => setDoctorsDraft((prev) => prev.filter((_, i) => i !== di))} className="bg-danger hover:bg-danger/90 text-white px-3 py-2 rounded-lg text-sm transition-colors" title="Odstrániť lekára">✕</button>
                  </div>
                  <input
                    type="email"
                    value={doc.email || ""}
                    onChange={(e) => setDoctorsDraft((prev) => prev.map((d, i) => i === di ? { ...d, email: e.target.value } : d))}
                    className="w-full p-2 bg-white border border-muted rounded-lg text-ink text-sm"
                    placeholder="E-mail lekára (voliteľné — interný kontakt)"
                  />
                  <input
                    value={doc.location || ""}
                    onChange={(e) => setDoctorsDraft((prev) => prev.map((d, i) => i === di ? { ...d, location: e.target.value } : d))}
                    className="w-full p-2 bg-white border border-muted rounded-lg text-ink text-sm"
                    placeholder="Ambulancia / miesto vyšetrenia (napr. Ambulancia č. 12, 2. posch., pavilón A)"
                  />
                  <details className="text-sm">
                    <summary className="cursor-pointer text-ink select-none">
                      Vyšetrenia: {doc.examTypeIds.length === 0 ? "všetky" : `${doc.examTypeIds.length} vybraných`}
                    </summary>
                    <div className="grid sm:grid-cols-2 gap-1 mt-2 max-h-52 overflow-y-auto pr-1">
                      {pricelist.map((t) => {
                        const checked = doc.examTypeIds.includes(t.id);
                        return (
                          <label key={t.id} className="flex items-start gap-2 text-xs text-ink cursor-pointer bg-soft rounded-lg p-1.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setDoctorsDraft((prev) => prev.map((d, i) => {
                                if (i !== di) return d;
                                const next = checked ? d.examTypeIds.filter((x) => x !== t.id) : [...d.examTypeIds, t.id];
                                return { ...d, examTypeIds: next };
                              }))}
                              className="mt-0.5 w-4 h-4 accent-brand"
                            />
                            <span>{t.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </details>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDoctorsDraft((prev) => [...prev, { name: "", examTypeIds: [] }])}
                className="bg-brand-soft hover:bg-line text-brand text-sm font-semibold px-3 py-2 rounded-lg transition-colors"
              >
                + Pridať lekára
              </button>
              <button
                type="button"
                onClick={() => run(() => onSaveSettings({
                  doctors: normalizeDoctors(doctorsDraft),
                }), "Lekári uložení.")}
                className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
              >
                Uložiť lekárov
              </button>
            </div>
          </div>
          <PricelistEditor pricelist={pricelist} onSave={onSavePricelist} />
          <div className="bg-page border border-line p-4 rounded-lg space-y-3">
            <h3 className="text-lg font-semibold text-brand">Nastavenia platby</h3>
            <div className="grid md:grid-cols-2 gap-3">
              <div className="md:col-span-2 bg-white border border-line rounded-lg p-3 text-sm space-y-1" data-testid="payment-identity">
                <p><span className="text-muted">IBAN pracoviska:</span> <b className="font-mono">{settings.iban || "— nenastavený —"}</b></p>
                <p><span className="text-muted">Príjemca:</span> <b>{settings.beneficiary || "—"}</b></p>
                {payState.ok
                  ? <p className="text-xs text-success font-semibold">✓ Platobné údaje sú platné a zhodné s pripnutým IBAN-om — pacient vidí QR kód.</p>
                  : <p className="text-xs text-warn bg-warn-soft border border-warn/30 p-2 rounded-lg">⚠ {payState.reason} Pacientom sa QR kód nezobrazuje — platobné údaje dostanú e-mailom z databázy.</p>}
                <p className="text-xs text-muted">
                  Účet sa z bezpečnostných dôvodov nedá zmeniť z aplikácie (ani superadminom). Zmena = SQL editor Supabase
                  (tabuľka payment_identity) + nový deploy s pripnutým IBAN-om — postup v GO-LIVE.md, „Runbook: zmena IBAN".
                </p>
              </div>
              <div>
                <label className="block text-sm font-semibold text-ink">Termíny so žiadankou (doplatok) najskôr od</label>
                <input
                  type="time"
                  value={referralFromDraft}
                  onChange={(e) => setReferralFromDraft(e.target.value)}
                  className="w-full p-3 bg-white border border-muted rounded-lg text-ink text-sm"
                />
                <p className="text-xs text-muted mt-1">
                  Pacientom so žiadankou (doplnkové ordinačné hodiny) sa ponúknu len časy od tejto hodiny.
                  Samoplatcovia vidia všetky otvorené termíny. Nechajte prázdne, ak bez obmedzenia.
                </p>
              </div>
              <div>
                <label className="block text-sm font-semibold text-ink">Overovanie telefónu SMS kódom</label>
                <label className="flex items-center gap-2 text-sm text-ink mt-2 cursor-pointer">
                  <input type="checkbox" data-testid="usg-sms-verify-toggle" checked={smsVerifyDraft} onChange={(e) => setSmsVerifyDraft(e.target.checked)} />
                  Vyžadovať overenie čísla SMS kódom pri objednaní
                </label>
                <p className="text-xs text-muted mt-1">
                  Pacient si pred odoslaním nechá poslať 6-miestny kód a zadá ho; bez overeného čísla objednávka neprejde.
                  Kód platí 10 minút, max. 3 SMS na číslo za 15 minút. Personál overenie nepotrebuje. (Vyžaduje usg-otp-001.sql.)
                </p>
              </div>
            </div>
            <button
              onClick={() => run(() => onSaveSettings({
                referralFrom: referralFromDraft,
                smsVerify: smsVerifyDraft,
              }), "Nastavenia platby uložené.")}
              className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
            >
              Uložiť nastavenia platby
            </button>
          </div>
          <div className="bg-page border border-line p-4 rounded-lg space-y-3">
            <h3 className="text-lg font-semibold text-brand">Fakturačné údaje</h3>
            <p className="text-sm text-muted">
              Údaje dodávateľa na faktúrach. Faktúra sa pacientovi vystaví a pošle automaticky po prijatí
              platby — ale až keď sú vyplnené všetky polia. IBAN sa preberá z Nastavení platby.
            </p>
            <div className="grid md:grid-cols-2 gap-3">
              {[
                ["name", "Obchodné meno", "Obchodné meno s.r.o."],
                ["address", "Sídlo", "Ulica 1, 831 01 Bratislava"],
                ["ico", "IČO", "12 345 678"],
                ["dic", "DIČ", "2020xxxxxx"],
                ["or", "Zápis v Obchodnom registri", "OR MS Bratislava III, odd. Sro, vložka č. …"],
                ["pzs", "Kód poskytovateľa ZS (ÚDZS)", "P99999…"],
              ].map(([key, label, placeholder]) => (
                <div key={key}>
                  <label className="block text-sm font-semibold text-ink">{label}</label>
                  <input
                    value={invDraft[key]}
                    onChange={(e) => setInvDraft((prev) => ({ ...prev, [key]: e.target.value }))}
                    placeholder={placeholder}
                    className="w-full p-3 bg-white border border-muted rounded-lg text-ink text-sm"
                  />
                </div>
              ))}
            </div>
            <button
              onClick={() => run(() => onSaveSettings({
                invoiceName: invDraft.name.trim(),
                invoiceAddress: invDraft.address.trim(),
                invoiceIco: invDraft.ico.trim(),
                invoiceDic: invDraft.dic.trim(),
                invoiceOr: invDraft.or.trim(),
                invoicePzs: invDraft.pzs.trim(),
              }), "Fakturačné údaje uložené.")}
              className="bg-brand hover:bg-brand-dark text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
            >
              Uložiť fakturačné údaje
            </button>
            {[invDraft.name, invDraft.address, invDraft.ico, invDraft.dic, invDraft.or, invDraft.pzs].some((v) => !v.trim()) && (
              <p className="text-warn text-sm bg-warn-soft border border-warn/30 p-2 rounded-lg">
                Faktúry sa zatiaľ nevystavujú — vyplňte všetky fakturačné údaje. Skôr zaplatené objednávky
                potom dovystavíte tlačidlom v záložke Faktúry.
              </p>
            )}
          </div>
        </div>
      )}
      </LoadGate>
    </div>
  );
};

// Overenie / zrušenie objednávky pacientom (podľa čísla objednávky + telefónu)
const OrderLookup = ({ onLookup, onCancel, onReschedule, openSlots = {}, occupied = [], settings = defaultSettings, initialOrderId = "", defaultOpen = false }) => {
  const [orderId, setOrderId] = useState(initialOrderId);
  const [phone, setPhone] = useState("");
  const [found, setFound] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [resched, setResched] = useState(false);
  const [reschedDate, setReschedDate] = useState("");
  const [reschedMonth, setReschedMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [info, setInfo] = useState("");
  // deep-link z e-mailu (#/objednavka/USG-…): predvyplniť číslo, prísť na sekciu a dať fokus na telefón
  const phoneRef = useRef(null);
  useEffect(() => {
    if (!initialOrderId) return;
    setOrderId(initialOrderId); setFound(null); setMessage("");
    const el = document.getElementById("usg-lookup");
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "start" }); }
    setTimeout(() => phoneRef.current?.focus({ preventScroll: true }), 400);
  }, [initialOrderId]);

  // ponuka časov pre zmenu termínu — rovnaké pravidlo ako pri objednávaní
  // (najbližšie 3 časy natesno); bunky vlastnej objednávky sa nepočítajú
  const offeredFor = (iso) => {
    if (!found || iso < firstPatientIso()) return [];
    const own = new Set(found.date === iso ? orderCellTimes(found) : []);
    const takenSet = new Set(occupied.filter((o) => o.date === iso && !own.has(o.time)).map((o) => o.time));
    return computeOfferedSlots({
      openSlots,
      takenSet,
      doctors: settings.doctors,
      examTypeId: found.exam?.typeId || null,
      durationMin: found.durationMin || 10,
      iso,
      minTime: earliestTimeFor(iso, found.hasReferral ? (settings.referralFrom || "") : ""),
    });
  };

  const doReschedule = async (date, time, doctor) => {
    if (!window.confirm(`Zmeniť termín na ${formatDateHuman(date)} o ${time}?`)) return;
    setBusy(true); setMessage(""); setInfo("");
    try {
      await onReschedule(found.id, phone, date, time);
      setFound({ ...found, date, time, doctor: doctor ?? found.doctor, statusNote: "Presunuté pacientom" });
      setResched(false);
      setInfo("Termín je zmenený — potvrdenie vám príde e-mailom.");
    } catch (e) {
      setMessage(e?.message || "Zmena termínu zlyhala. Skúste to znova.");
    } finally {
      setBusy(false);
    }
  };

  const search = async () => {
    setBusy(true); setMessage(""); setFound(null);
    try {
      const order = await onLookup(orderId.trim(), phone);
      if (!order) setMessage("Objednávku sme nenašli — skontrolujte číslo objednávky aj telefón.");
      else setFound(order);
    } catch (e) {
      setMessage(e?.message || "Vyhľadanie zlyhalo. Skúste to znova.");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!window.confirm("Naozaj chcete objednávku zrušiť?")) return;
    setBusy(true);
    try {
      await onCancel(found.id, phone);
      setFound({ ...found, status: "rejected", statusNote: "Zrušené pacientom" });
    } catch (e) {
      setMessage(e?.message || "Zrušenie zlyhalo. Skúste to znova.");
    } finally {
      setBusy(false);
    }
  };

  const canCancel = found && (found.status === "new" || found.status === "confirmed");
  // zrušenie online je možné len do 48 hodín pred termínom (rovnaké pravidlo stráži aj databáza)
  const hoursUntil = found ? (new Date(`${found.date}T${found.time || "00:00"}:00`) - new Date()) / 3600000 : 0;
  const cancelAllowed = canCancel && hoursUntil >= 48;

  return (
    <details id="usg-lookup" open={defaultOpen || undefined} className="bg-white rounded-xl border border-line mt-4 text-ink scroll-mt-4">
      <summary className="p-5 font-semibold text-brand cursor-pointer select-none">Už máte objednávku? Overiť stav, zmeniť alebo zrušiť termín</summary>
      <div className="px-5 pb-5 space-y-3">
        <div className="grid md:grid-cols-2 gap-3">
          <input
            value={orderId}
            onChange={(e) => { setOrderId(e.target.value); setFound(null); setMessage(""); }}
            placeholder="Číslo objednávky (USG-…)" aria-label="Číslo objednávky"
            className="p-3 bg-white border border-line rounded-lg focus:ring-2 focus:ring-brand outline-none"
          />
          <input
            ref={phoneRef} type="tel" inputMode="tel" autoComplete="tel"
            value={phone}
            onChange={(e) => { setPhone(e.target.value); setFound(null); setMessage(""); }}
            placeholder="Telefón zadaný pri objednávke" aria-label="Telefón zadaný pri objednávke"
            className="p-3 bg-white border border-line rounded-lg focus:ring-2 focus:ring-brand outline-none"
          />
        </div>
        <button onClick={search} disabled={busy} className="bg-brand hover:bg-brand-dark disabled:opacity-50 text-white font-semibold px-5 py-2.5 rounded-lg transition-colors">
          {busy ? "Pracujem…" : "Vyhľadať"}
        </button>
        {message && <p className="text-sm text-danger font-semibold" role="alert">{message}</p>}
        {found && (
          <div className="border border-line rounded-lg p-4 space-y-2">
            <p className="font-semibold">{found.exam.label}</p>
            <p className="text-sm">{formatDateHuman(found.date)} o {found.time} · {formatPrice(found.price)}{found.hasReferral ? " (doplatok so žiadankou)" : ""}</p>
            {found.doctor && (
              <p className="text-sm">
                Lekár: {found.doctor}
                {doctorLocation(settings.doctors, found.doctor) && (
                  <span className="font-semibold text-brand"> · Miesto: {doctorLocation(settings.doctors, found.doctor)}</span>
                )}
              </p>
            )}
            <p className="text-sm">
              Stav: <strong>{found.status === "rejected" && /pacientom/i.test(found.statusNote || "") ? "Zrušená" : (usgStatuses[found.status]?.label ?? found.status)}</strong>
              {found.statusNote && !(found.status === "rejected" && /pacientom/i.test(found.statusNote)) && <span className="text-muted"> ({found.statusNote})</span>}
            </p>
            {found.price > 0 && (
              <p className="text-sm">
                Platba: <strong className={found.paid ? "text-success" : "text-warn"}>{found.paid ? "Zaplatené" : "Čaká na platbu"}</strong>
              </p>
            )}
            {found.status === "rejected" && found.paid && found.price > 0 && (
              <p className="text-sm bg-brand-soft border border-brand/30 rounded-lg p-2 text-brand font-semibold">
                Platbu vám vrátime prevodom na účet, z ktorého prišla.
              </p>
            )}
            {info && <p className="text-sm text-success font-semibold">{info}</p>}
            {cancelAllowed && onReschedule && (
              <div className="space-y-2">
                <button
                  onClick={() => { setResched(!resched); setReschedDate(""); setInfo(""); const d = new Date(`${firstPatientIso()}T12:00:00`); setReschedMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}
                  disabled={busy}
                  className="bg-brand hover:bg-brand-dark disabled:opacity-50 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
                >
                  {resched ? "Zavrieť zmenu termínu" : "Zmeniť termín"}
                </button>
                {resched && (
                  <div className="bg-page border border-line rounded-lg p-3 space-y-2">
                    <p className="text-sm font-semibold text-brand">Vyberte nový deň a čas (platba zostáva v platnosti):</p>
                    <div className="max-w-xs">
                      <MonthCalendar monthDate={reschedMonth} onMonthChange={(delta) => setReschedMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1))}
                        isAvailable={(iso) => offeredFor(iso).length > 0} selected={reschedDate} onSelect={(iso) => setReschedDate(iso)} />
                      <p data-testid="lead-note" className="text-xs text-muted mt-2">{PATIENT_LEAD_NOTE}</p>
                    </div>
                    {reschedDate && <p className="text-sm font-semibold text-ink">{formatDateHuman(reschedDate)}</p>}
                    {reschedDate && (
                      offeredFor(reschedDate).length === 0
                        ? <p className="text-xs text-muted">V tento deň nie sú voľné termíny — vyberte iný deň.</p>
                        : (
                          <div className="flex flex-wrap gap-2">
                            {offeredFor(reschedDate).map((slot) => (
                              <button
                                key={slot.time}
                                disabled={busy}
                                onClick={() => doReschedule(reschedDate, slot.time, slot.doctor)}
                                className="bg-white hover:bg-brand-soft border-2 border-brand text-brand text-sm font-semibold px-3 py-2 rounded-lg transition-colors"
                              >
                                {slot.time}{slot.doctor ? ` · ${slot.doctor}` : ""}
                              </button>
                            ))}
                          </div>
                        )
                    )}
                    <p className="text-xs text-muted">Ponúkame najbližšie voľné časy dňa. Zmena termínu je možná najneskôr 48 hodín pred pôvodným termínom.</p>
                  </div>
                )}
              </div>
            )}
            {cancelAllowed && (
              <>
                <button onClick={cancel} disabled={busy} className="bg-danger hover:bg-danger/90 disabled:opacity-50 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors">
                  Zrušiť objednávku
                </button>
                <p className="text-xs text-muted">
                  Pri zrušení najneskôr 48 hodín pred termínom vraciame platbu v plnej výške; podrobnosti
                  upravujú <a href="#/podmienky" target="_blank" rel="noreferrer" className="text-brand font-semibold hover:underline">podmienky objednávania</a>.
                </p>
              </>
            )}
            {canCancel && !cancelAllowed && (
              <p className="text-xs bg-warn-soft border border-warn/30 rounded-lg p-2 text-warn font-semibold">
                Do termínu zostáva menej ako 48 hodín — online zrušenie už nie je možné.
                Ak sa nemôžete dostaviť, pošlite nám SMS s číslom objednávky na 0949 000 677.
              </p>
            )}
          </div>
        )}
      </div>
    </details>
  );
};

// --- 6. EXPORTY ---
// Dátová vrstva (localStorage / Supabase) žije v src/data.js.
export {
  PatientView, AdminView, UsgHero, OrderLookup, usgStatuses,
  defaultSettings, defaultPricelist, normalizePricelist,
  isSlotOccupying, toISODate, loadJson,
  USG_ORDERS_KEY, USG_OPEN_SLOTS_KEY, USG_SETTINGS_KEY, USG_PRICELIST_KEY,
  // znovupoužité pod-appkami (ad-hoc platba, CT objednávanie)
  PaymentQr, MonthCalendar, StepIndicator, generateWindowSlots as genSlots,
};
