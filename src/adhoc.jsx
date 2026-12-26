import { useState } from "react";
import { inputSmCls } from "./ui.jsx";
import { useMsg } from "./toast.jsx";
import { PaymentQr } from "./booking.jsx";
import { paymentReady, PAYMENT_PENDING_TEXT } from "./iban.js";
import { useAdhocData } from "./podappkyData.js";

// Platba za výkon mimo objednávok: ad-hoc platba za ľubovoľný výkon.
// Personál zadá názov výkonu + sumu (+ meno/e-mail pacienta), systém
// vygeneruje QR (PAY by square). Po zaplatení (Fio alebo ručne
// „Platba prijatá") sa vystaví faktúra a pošle potvrdenie e-mailom.
export default function AdhocPaymentApp({ role = "superadmin" }) {
  const { isSupabase, settings, payments, loading, loadError, reload, createPayment, markPaid, resendEmail } = useAdhocData();
  const [acting, setActing] = useState(""); // id platby, na ktorej práve prebieha akcia (dvojklik nesmie konať dvakrát)
  const [item, setItem] = useState("");
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [created, setCreated] = useState(null); // { id, variableSymbol, itemName, amount, patientName }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useMsg();

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg("");
    try {
      const a = Number(String(amount).replace(",", "."));
      if (!item.trim()) throw new Error("Zadajte názov výkonu.");
      if (!a || a <= 0) throw new Error("Zadajte platnú sumu.");
      const { id, variableSymbol } = await createPayment(item.trim(), a, name.trim(), email.trim());
      setCreated({ id, variableSymbol, itemName: item.trim(), amount: a, patientName: name.trim() });
    } catch (err) {
      setMsg(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { setCreated(null); setItem(""); setAmount(""); setName(""); setEmail(""); setMsg(""); };

  const doMarkPaid = async (id) => {
    setMsg("");
    // ručné označenie vyžaduje dôvod (audit vlna 8) — zapíše sa do audit_log
    const reason = window.prompt("Dôvod ručného označenia platby (min. 10 znakov, napr. hotovosť pri okienku, doklad č. 12):", "");
    if (reason === null) return;
    if (reason.trim().length < 10) { setMsg("Uveďte dôvod ručného označenia platby (aspoň 10 znakov)."); return; }
    setActing(id);
    try { await markPaid(id, reason.trim()); setMsg("✓ Platba je označená ako prijatá."); } catch (err) { setMsg(err?.message || String(err)); } finally { setActing(""); }
  };

  const doResend = async (id) => {
    setMsg(""); setActing(id);
    try { await resendEmail(id); setMsg("✓ Výzva na úhradu bola poslaná e-mailom."); }
    catch (err) { setMsg(err?.message || String(err)); } finally { setActing(""); }
  };

  const input = inputSmCls;
  // databáza platby lekárovi nevydá ani nedovolí vytvoriť — namiesto prázdneho zoznamu to povedať
  if (role === "lekar") return <p className="text-center text-muted py-10">Platby za výkony spravuje sestra alebo správca.</p>;

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">Platba QR kódom za výkon, ktorý nie je v objednávkach USG. Stránku vidí len personál.</p>

      {!created ? (
        <div className="bg-white rounded-xl border border-line p-5 md:p-6">
          <h2 className="text-xl font-semibold text-brand mb-4">Nová platba za výkon</h2>
          <form onSubmit={submit} className="space-y-3 max-w-md">
            <div>
              <label className="block text-sm font-semibold text-ink mb-1">Názov výkonu</label>
              <input className={input} value={item} onChange={(e) => setItem(e.target.value)} placeholder="napr. Konzultácia" autoFocus />
            </div>
            <div>
              <label className="block text-sm font-semibold text-ink mb-1">Suma (€)</label>
              <input className={input} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="napr. 30" inputMode="decimal" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-ink mb-1">Meno pacienta <span className="text-muted font-normal">(nepovinné)</span></label>
              <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ján Novák" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-ink mb-1">E-mail pacienta <span className="text-muted font-normal">(na doručenie faktúry)</span></label>
              <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jan.novak@…" />
            </div>
            {msg && <p className={`text-sm font-semibold ${msg.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</p>}
            <button type="submit" disabled={busy} className="bg-brand hover:bg-brand-dark disabled:opacity-50 text-white font-semibold py-3 px-5 rounded-lg transition-colors">
              {busy ? "Vytváram…" : "Vytvoriť QR platbu"}
            </button>
          </form>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-line p-5 md:p-6">
          <h2 className="text-xl font-semibold text-brand mb-1">Platba za: {created.itemName}</h2>
          <p className="text-muted mb-4">Suma <b>{created.amount.toFixed(2).replace(".", ",")} €</b></p>
          <div className="flex flex-col md:flex-row gap-5 items-start">
            {paymentReady(settings) ? (
              <PaymentQr
                order={{ price: created.amount, variableSymbol: created.variableSymbol, patient: { name: created.patientName }, date: "", time: "" }}
                settings={settings}
                note={`${created.itemName}${created.patientName ? " " + created.patientName : ""}`}
              />
            ) : (
              <div className="bg-warn-soft border border-warn/30 text-warn rounded-lg p-4 text-sm max-w-xs">
                QR kód sa nezobrazuje — platobné údaje nie sú overené (IBAN v databáze chýba alebo sa nezhoduje s pripnutým). {PAYMENT_PENDING_TEXT}
              </div>
            )}
            <div className="text-sm text-ink space-y-1">
              {paymentReady(settings) && <p><span className="text-muted">IBAN:</span> <b className="font-mono">{settings.iban}</b></p>}
              <p><span className="text-muted">Suma:</span> <b>{created.amount.toFixed(2).replace(".", ",")} €</b></p>
              <p><span className="text-muted">Variabilný symbol:</span> <b className="font-mono">{created.variableSymbol}</b></p>
              <p><span className="text-muted">Doklad:</span> {created.id}</p>
              <p className="text-xs text-muted pt-2 max-w-xs">
                {email.trim()
                  ? "Výzva na úhradu odišla pacientovi e-mailom. Po pripísaní platby sa faktúra vystaví a pošle automaticky."
                  : "Po pripísaní platby sa faktúra vystaví automaticky (e-mail sa pošle, ak ho zadáte)."}
              </p>
              {msg && <p className={`text-sm font-semibold ${msg.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</p>}
              <div className="flex flex-wrap gap-2 mt-3">
                {isSupabase && email.trim() && (
                  <button onClick={() => doResend(created.id)} disabled={acting === created.id} className="bg-brand-soft hover:bg-line text-brand font-semibold px-4 py-2 rounded-lg transition-colors">
                    Poslať údaje e-mailom
                  </button>
                )}
                <button onClick={reset} className="bg-soft hover:bg-line text-ink font-semibold px-4 py-2 rounded-lg transition-colors">
                  + Nová platba
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* kniha ad-hoc platieb */}
      <div className="bg-white rounded-xl border border-line p-5 md:p-6">
        <h3 className="text-lg font-semibold text-brand mb-3">Ad-hoc platby</h3>
        {msg && !created && <p className={`text-sm font-semibold mb-2 ${msg.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</p>}
        {loadError && <p className="text-sm text-danger font-semibold mb-2" role="alert">Platby sa nepodarilo načítať{payments.length > 0 ? " — zoznam nemusí byť aktuálny" : ""}. <button type="button" onClick={reload} className="underline">Skúsiť znova</button></p>}
        {payments.length === 0 ? (
          !loadError && <p className="text-sm text-muted">{loading ? "Načítavam…" : "Zatiaľ žiadne platby."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[520px]">
              <thead>
                <tr className="text-left text-xs text-muted border-b border-line">
                  <th className="py-2 pr-3">Výkon</th><th className="py-2 pr-3 text-right">Suma</th>
                  <th className="py-2 pr-3">VS</th><th className="py-2 pr-3">Pacient</th>
                  <th className="py-2 pr-3">Stav</th><th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-soft">
                    <td className="py-2 pr-3">{p.itemName}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">{p.amount.toFixed(2).replace(".", ",")} €</td>
                    <td className="py-2 pr-3 font-mono">{p.variableSymbol}</td>
                    <td className="py-2 pr-3">{p.patientName || "—"}</td>
                    <td className="py-2 pr-3">
                      {p.paid
                        ? <span className="text-xs font-semibold text-white bg-brand rounded-lg px-2 py-1">ZAPLATENÉ</span>
                        : <span className="text-xs font-semibold text-warn bg-warn-soft border border-warn/30 rounded-lg px-2 py-1">ČAKÁ</span>}
                    </td>
                    <td className="py-2 text-right space-x-2 whitespace-nowrap">
                      {!p.paid && isSupabase && p.email && (
                        <button onClick={() => doResend(p.id)} disabled={acting === p.id} className="bg-brand-soft hover:bg-line text-brand text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors">
                          Poslať e-mail
                        </button>
                      )}
                      {!p.paid && (
                        <button onClick={() => doMarkPaid(p.id)} disabled={acting === p.id} className="bg-success hover:bg-success/90 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors">
                          Platba prijatá
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
