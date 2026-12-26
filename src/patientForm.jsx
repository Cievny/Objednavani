// Spoločné časti formulárov pre pacientov (USG aj angiologická ambulancia):
// príprava fotiek, upozornenie na 155, tlačidlo „späť" prehliadača a dohľadanie
// objednávky, keď sa po odoslaní stratilo spojenie.
import { useEffect, useRef } from "react";

export const MAX_FILES = 3;
export const MAX_FILE_MB = 5;
const MB = 1024 * 1024;
const IS_IMAGE = /\.(jpe?g|png|heic|heif|webp)$/i;

async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(file); } catch { /* skúsime cez <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("decode")); img.src = url; });
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}

// Fotka z mobilu má často 6 až 12 MB alebo formát HEIC. Zmenšíme ju priamo v prehliadači
// (dlhšia strana najviac 2400 bodov — text na žiadanke ostáva čitateľný).
async function shrinkPhoto(file) {
  const src = await decode(file);
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  const k = Math.min(1, 2400 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  if (!blob) throw new Error("encode");
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}

// Vracia { files, message }: všetko, čo sa nedalo priložiť, pomenuje a poradí, čo s tým.
export async function addFiles(current, picked) {
  const files = [...current];
  const notes = [];
  for (const f of picked) {
    if (files.length >= MAX_FILES) { notes.push(`Priložiť sa dajú najviac ${MAX_FILES} súbory — „${f.name}“ sme nepridali.`); continue; }
    if (IS_IMAGE.test(f.name)) {
      const plain = /\.(jpe?g|png)$/i.test(f.name);
      if (plain && f.size <= 2 * MB) { files.push(f); continue; }
      try {
        const small = await shrinkPhoto(f);
        files.push(plain && small.size > f.size ? f : small);
      } catch {
        if (plain && f.size <= MAX_FILE_MB * MB) files.push(f);
        else notes.push(`Fotku „${f.name}“ sa nepodarilo spracovať. Odfoťte žiadanku znova priamo cez toto tlačidlo, alebo pošlite snímku obrazovky (JPG).`);
      }
    } else if (/\.pdf$/i.test(f.name)) {
      if (f.size <= MAX_FILE_MB * MB) files.push(f);
      else notes.push(`Súbor „${f.name}“ má viac ako ${MAX_FILE_MB} MB. Odfoťte, prosím, žiadanku mobilom — fotku zmenšíme za vás.`);
    } else notes.push(`Súbor „${f.name}“ sa nedá priložiť. Použite fotku (JPG, PNG) alebo PDF.`);
  }
  return { files, message: notes.join(" ") };
}

// Upozornenie pred objednaním: bežný termín nie je pre akútny stav.
export function UrgentNote({ className = "" }) {
  return (
    <p className={`text-sm bg-danger-soft border border-danger/30 rounded-lg px-3 py-2.5 text-ink ${className}`} data-testid="urgent-note">
      <b className="text-danger">Nečakajte na termín a volajte <a href="tel:155" className="underline">155</a>,</b> ak máte náhlu silnú bolesť a studenú alebo bledú
      nohu či ruku, dýchavicu, bolesť na hrudi alebo náhlu slabosť, poruchu reči či zraku.
      Náhly opuch jednej nohy nechajte vyšetriť ešte dnes.
    </p>
  );
}

// Tlačidlo „späť" v prehliadači vráti o krok, nie preč zo stránky (a s ňou všetky vyplnené údaje).
// `finished` = objednávka je odoslaná, späť do formulára sa už nevracia.
// `base` = krok, na ktorom sprievodca začína (vstup s predvybraným vyšetrením začína výberom termínu).
export function useWizardBack(step, setStep, finished, base = 1) {
  const last = useRef(step);
  const fin = useRef(finished);
  const start = useRef(base);
  fin.current = finished; start.current = base;
  useEffect(() => {
    if (step > last.current && step > start.current) window.history.pushState({ ...(window.history.state || {}), wiz: step }, "");
    last.current = step;
  }, [step]);
  useEffect(() => {
    const onPop = (e) => {
      if (fin.current) return;
      const to = Number(e.state?.wiz) || start.current;
      if (to < last.current) { last.current = to; setStep(to); }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setStep]);
}

// Pred obnovením alebo zatvorením stránky s vyplneným formulárom sa prehliadač opýta.
export function useLeaveWarning(active) {
  useEffect(() => {
    if (!active) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [active]);
}

// Spojenie vypadlo po odoslaní: objednávka mohla vzniknúť, len sa k pacientovi nevrátila odpoveď.
// Pred ďalším pokusom (aj hneď po chybe) sa preto spýtame servera na to isté číslo — inak by
// opakované odoslanie vytvorilo druhú objednávku. Vracia: objednávka | null (nevznikla) | undefined (nevieme).
export async function findLostOrder(lookup, pending) {
  if (!pending || !lookup) return null;
  try { return (await lookup(pending.id, pending.phone)) || null; } catch { return undefined; }
}
