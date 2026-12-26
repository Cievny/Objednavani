import { useState } from "react";
import { BirthDateInput, insuranceOptions } from "./booking.jsx";
import { inputCls, labelCls, Btn, Callout } from "./ui.jsx";
import { showToast } from "./toast.jsx";
import { phoneProblem } from "./phone.js";

// Úprava údajov pacienta v existujúcej objednávke (USG, angio, CT) — personál doplní alebo
// opraví meno, dátum narodenia, telefón, e-mail a poisťovňu; pri ručne zadanej objednávke
// aj poznámku. Pacientovi sa zmena neoznamuje; pripomienka a ďalšie správy idú na nové kontakty.
//
// value: { name, birthDate, phone, email, insurance, reason }
// onSave(fields) → Promise; fields.reason je len pri canEditReason.

export const PatientEditButton = ({ onClick, className = "" }) => (
  <button type="button" onClick={onClick} data-testid="patient-edit-open"
    className={`text-xs bg-soft hover:bg-line text-ink font-semibold px-3 py-1.5 rounded-lg ${className}`}>
    ✎ Upraviť údaje pacienta
  </button>
);

export function PatientEdit({ value, canEditReason = false, reasonLabel = "Poznámka", onSave, onClose }) {
  const [f, setF] = useState(() => ({
    name: value.name || "", birthDate: value.birthDate || "", phone: value.phone || "", email: value.email || "",
    insurance: value.insurance || "", reason: value.reason || "",
  }));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setErrors((e) => ({ ...e, [k]: "" })); setErr(""); };
  const hadBirth = Boolean(value.birthDate);

  const clean = () => {
    const out = {
      name: f.name.trim().replace(/\s+/g, " "), birthDate: f.birthDate || "", phone: f.phone.trim(),
      email: f.email.trim(), insurance: f.insurance || "",
    };
    if (canEditReason) out.reason = f.reason.trim();
    return out;
  };
  const changed = () => {
    const c = clean();
    return c.name !== (value.name || "") || c.birthDate !== (value.birthDate || "") || c.phone !== (value.phone || "")
      || c.email !== (value.email || "") || c.insurance !== (value.insurance || "")
      || (canEditReason && c.reason !== (value.reason || ""));
  };

  const validate = () => {
    const e = {};
    if (f.name.trim().length < 3) e.name = "Zadajte meno a priezvisko.";
    if (!f.birthDate && hadBirth) e.birthDate = "Zadajte dátum narodenia (DD.MM.RRRR).";
    // nezmenené číslo neblokuje opravu iných údajov (staršie záznamy môžu mať iný tvar)
    if (f.phone.trim() !== (value.phone || "").trim() && (phoneProblem(f.phone) || f.phone.trim().length > 30)) e.phone = phoneProblem(f.phone) || "Zadajte telefónne číslo (napr. 0949 123 456).";
    if (f.email.trim() && (f.email.trim().length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim()))) e.email = "E-mail nie je platný — opravte ho alebo nechajte pole prázdne.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev) => {
    ev.preventDefault();
    if (busy || !validate()) return;
    if (!changed()) { onClose?.(); return; }
    setBusy(true); setErr("");
    try {
      await onSave(clean());
      showToast("Údaje pacienta uložené");
      onClose?.();
    } catch (e2) {
      setErr(e2?.message || String(e2));
    } finally {
      setBusy(false);
    }
  };

  const errCls = (k) => (errors[k] ? " border-danger" : "");
  const errP = (k) => errors[k] && <p className="text-xs text-danger mt-1" role="alert">{errors[k]}</p>;
  const insKnown = insuranceOptions.some((o) => o.id === f.insurance);

  return (
    <form onSubmit={submit} noValidate data-testid="patient-edit-form" className="bg-white border border-brand/40 rounded-lg p-3 space-y-3">
      <div>
        <p className="text-sm font-semibold text-brand">Upraviť údaje pacienta</p>
        <p className="text-xs text-muted">Pacientovi sa zmena neoznamuje. Pripomienka a ďalšie správy pôjdu na nový telefón a e-mail.</p>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className={labelCls}>Meno a priezvisko <span className="text-danger" aria-hidden="true">*</span>
            <input data-testid="pe-name" className={inputCls + errCls("name")} autoComplete="off" value={f.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          {errP("name")}
        </div>
        <div>
          <label className={labelCls}>Dátum narodenia{hadBirth && <span className="text-danger" aria-hidden="true"> *</span>}
            <BirthDateInput data-testid="pe-birth" value={f.birthDate} onChange={(v) => set("birthDate", v)} className={inputCls + errCls("birthDate")} />
          </label>
          {errP("birthDate")}
        </div>
        <div>
          <label className={labelCls}>Poisťovňa
            <select data-testid="pe-insurance" className={inputCls} value={f.insurance} onChange={(e) => set("insurance", e.target.value)}>
              <option value="">—</option>
              {insuranceOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              {f.insurance && !insKnown && <option value={f.insurance}>{f.insurance}</option>}
            </select>
          </label>
        </div>
        <div>
          <label className={labelCls}>Telefón <span className="text-danger" aria-hidden="true">*</span>
            <input data-testid="pe-phone" type="tel" autoComplete="off" className={inputCls + errCls("phone")} value={f.phone} onChange={(e) => set("phone", e.target.value)} />
          </label>
          {errP("phone")}
        </div>
        <div>
          <label className={labelCls}>E-mail <span className="font-normal text-muted">(nepovinné)</span>
            <input data-testid="pe-email" type="email" autoComplete="off" className={inputCls + errCls("email")} value={f.email} onChange={(e) => set("email", e.target.value)} />
          </label>
          {errP("email")}
        </div>
        {canEditReason && (
          <div className="sm:col-span-2">
            <label className={labelCls}>{reasonLabel} <span className="font-normal text-muted">(nepovinné, vidí len personál)</span>
              <textarea data-testid="pe-reason" rows={2} maxLength={2000} className={inputCls} value={f.reason} onChange={(e) => set("reason", e.target.value)} />
            </label>
          </div>
        )}
      </div>
      {err && <Callout tone="danger" role="alert" data-testid="pe-error">{err}</Callout>}
      <div className="flex gap-2">
        <Btn type="submit" disabled={busy} data-testid="pe-save">{busy ? "Ukladám…" : "Uložiť údaje"}</Btn>
        {/* nie „Zrušiť" — tak sa v karte volá zrušenie objednávky */}
        <Btn variant="secondary" data-testid="pe-cancel" onClick={() => onClose?.()}>Zavrieť bez uloženia</Btn>
      </div>
    </form>
  );
}
