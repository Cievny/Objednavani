import { useState, useEffect } from "react";
import { Toaster } from "./toast.jsx";
import { PatientView, AdminView, UsgHero, OrderLookup } from "./booking.jsx";
import { VopPage, PrivacyPage } from "./legal.jsx";
import { useAuth, useBookingData } from "./data.js";
import AdhocPaymentApp from "./adhoc.jsx";
import CtApp from "./ct.jsx";
import CtDoctorApp from "./ctDoctor.jsx";
import Hub, { StaffNav } from "./hub.jsx";
import { useHubData, hubCounts } from "./hubData.js";
import { STAFF } from "./staffRoutes.js";
import CheckinView from "./checkin.jsx";
import ConsultForm from "./konzultacia.jsx";
import ConsultAdminApp from "./konzultacieAdmin.jsx";
import { NEW_LOOK } from "./hero.jsx";
import { AngioPatientApp, AngioAdminApp, CLINIC_NAME as ANGIO_NAME } from "./angio.jsx";
import { MfaEnroll, MfaChallenge } from "./mfa.jsx";

// Provizórny prístupový kód pre demo režim bez Supabase — nie je to reálne
// zabezpečenie. V Supabase režime ho nahrádza prihlásenie cez Supabase Auth.
const APP_VERSION = "v146";

// Režim nasadenia: "patient" = verejná stránka len s objednávaním,
// "admin" = interný systém pracoviska na samostatnej adrese,
// bez nastavenia = kombinovaná verzia (lokálny vývoj / demo).
const APP_MODE = import.meta.env.VITE_APP_MODE || "combined";

// Beta nasadenie (objednanie.cievny.sk/beta/) — zdieľa produkčnú databázu,
// odlišuje sa štítkom v hlavičke a noindexom, aby sa nemýlila s produkciou
const IS_BETA = import.meta.env.VITE_BETA === "1";

// Demo kód sa do buildu dostane len cez VITE_DEMO_CODE (lokálny .env);
// produkčný bundle ho neobsahuje (audit vlna 8)
const ADMIN_ACCESS_CODE = import.meta.env.VITE_DEMO_CODE || "";
const ADMIN_UNLOCK_KEY = "usgAdminUnlocked_v1";

function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return hash;
}

// Demo režim: jednoduchý prístupový kód
const CodeGate = ({ onUnlock }) => {
  const [code, setCode] = useState("");
  const [error, setError] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (ADMIN_ACCESS_CODE && code === ADMIN_ACCESS_CODE) {
      sessionStorage.setItem(ADMIN_UNLOCK_KEY, "1");
      onUnlock();
    } else {
      setError(true);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-line p-8 max-w-md mx-auto text-center">
      <h2 className="text-xl font-semibold text-brand mb-2">Prístup pre pracovisko</h2>
      <p className="text-sm text-muted mb-4">Zadajte prístupový kód sonografického pracoviska.</p>
      {!ADMIN_ACCESS_CODE && <p className="text-xs text-warn bg-warn-soft border border-warn/30 p-2 rounded-lg mb-3">Demo kód nie je nakonfigurovaný (VITE_DEMO_CODE).</p>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <input
          type="password"
          value={code}
          onChange={(e) => { setCode(e.target.value); setError(false); }}
          className="w-full p-3 bg-white border border-line rounded-lg text-ink text-center tracking-wide focus:ring-2 focus:ring-brand outline-none"
          placeholder="Prístupový kód"
          autoFocus
        />
        {error && <p className="text-sm text-danger font-semibold">Nesprávny kód.</p>}
        <button type="submit" className="w-full bg-brand hover:bg-brand-dark text-white font-semibold py-3 rounded-lg transition-colors">
          Vstúpiť
        </button>
      </form>
    </div>
  );
};

// Supabase režim: prihlásenie personálu e-mailom a heslom
const LoginGate = ({ auth }) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await auth.signIn(email.trim(), password);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-line p-8 max-w-md mx-auto text-center">
      <h2 className="text-xl font-semibold text-brand mb-2">Prihlásenie pracoviska</h2>
      <p className="text-sm text-muted mb-4">Prístup majú len pozvané kontá personálu (@nusch.sk).</p>
      <form onSubmit={handleSubmit} className="space-y-3">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(""); }}
          className="w-full p-3 bg-white border border-line rounded-lg text-ink focus:ring-2 focus:ring-brand outline-none"
          placeholder="meno.priezvisko@nusch.sk"
          autoFocus
        />
        <input
          type="password"
          required
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
          className="w-full p-3 bg-white border border-line rounded-lg text-ink focus:ring-2 focus:ring-brand outline-none"
          placeholder="Heslo"
        />
        {error && <p className="text-sm text-danger font-semibold">{error}</p>}
        <button type="submit" disabled={busy} className="w-full bg-brand hover:bg-brand-dark disabled:opacity-50 text-white font-semibold py-3 rounded-lg transition-colors">
          {busy ? "Prihlasujem…" : "Prihlásiť sa"}
        </button>
      </form>
    </div>
  );
};

const STAFF_ROLES = ["superadmin", "sestra", "lekar"];

export default function App() {
  const hash = useHashRoute();
  const auth = useAuth();
  const [codeUnlocked, setCodeUnlocked] = useState(() => sessionStorage.getItem(ADMIN_UNLOCK_KEY) === "1");

  // beta: odlíšiť v titulku a nedovoliť indexovanie vyhľadávačmi
  // (statický noindex vkladá aj build cez vite — tu len doplníme, ak chýba)
  useEffect(() => {
    if (!IS_BETA) return;
    if (!document.querySelector('meta[name="robots"]')) {
      const m = document.createElement("meta");
      m.name = "robots";
      m.content = "noindex";
      document.head.appendChild(m);
    }
  }, []);

  const isAdminRoute = APP_MODE === "admin" ? true : APP_MODE === "patient" ? false : hash.startsWith("#/sprava");
  // Právne stránky (VOP a ochrana osobných údajov) — dostupné z pätičky a z formulára
  const legalPage = hash.startsWith("#/podmienky") ? "vop" : hash.startsWith("#/osobne-udaje") ? "privacy" : null;
  // Deep-link z e-mailov: #/objednavka/USG-… otvorí overenie objednávky s predvyplneným číslom
  const orderLinkId = hash.startsWith("#/objednavka/") ? decodeURIComponent(hash.slice("#/objednavka/".length)) : "";
  // Skryté testovacie pod-appky (neuvedené v navigácii, len pre prihlásený personál)
  // Testovacie pod-appky nie sú súčasťou pacientskej stránky — v patient
  // builde nesmú byť dosiahnuteľné ani cez hash (audit vlna 6)
  const isPayRoute = APP_MODE !== "patient" && hash.startsWith("#/platba");
  // CT pre lekárov NÚSCH (spoločné heslo) — vo všetkých verziách, mimo prihlásenia personálu
  const isCtDoctorRoute = hash.startsWith("#/ct-lekar");
  const isCtRoute = APP_MODE !== "patient" && hash.startsWith("#/ct") && !isCtDoctorRoute;
  // QR check-in v čakárni — verejná stránka (pacient ju otvára z QR na stojane)
  const isCheckinRoute = hash.startsWith("#/som-tu");
  // Konzultácia — triážny formulár z Instagramu (#/konzultacia), verejný, vo všetkých
  // verziách; nedáva termín. Prehľad žiadostí pre lekára (#/konzultacie) len pre personál.
  const isConsultRoute = hash.startsWith("#/konzultacia");
  const isConsultAdminRoute = APP_MODE !== "patient" && hash.startsWith("#/konzultacie");
  // Angiologická ambulancia č. 1 (#/angio1) — verejné objednávanie bez poplatku;
  // správa sa určuje ako pri USG: admin build = vždy správa, patient build = vždy
  // pacient, combined = #/angio1 pacient, #/angio1/sprava správa
  const isAngioRoute = hash.startsWith("#/angio1");
  const isAngioAdmin = APP_MODE === "admin" ? true : APP_MODE === "patient" ? false : hash.startsWith("#/angio1/sprava");
  // Personál = prihlásený účet s rolou, ktorý prešiel dvojfaktorovým overením (to isté, čo
  // vyžaduje brána staffGate). Pred zadaním kódu sa údaje personálu nenačítavajú — keď je
  // v databáze zapnuté vynútenie (mfa_enforce), aj tak by prišli prázdne; po zadaní kódu
  // sa isStaff zmení na true a zoznamy sa načítajú samy.
  const staffVerified = Boolean(auth.session) && STAFF_ROLES.includes(auth.role)
    && Boolean(auth.mfa?.ready && auth.mfa.hasFactor && auth.mfa.level === "aal2");
  const isStaff = auth.isSupabase ? staffVerified : codeUnlocked;
  // USG dáta len tam, kde sa používajú (USG pacient, USG správa, check-in nie — má vlastné RPC)
  const usgPage = !isAngioRoute && !isCtRoute && !isCtDoctorRoute && !isPayRoute && !isCheckinRoute && !isConsultRoute && !isConsultAdminRoute && !legalPage;
  // Úvodný prehľad správy (hub, v146): predvolená stránka správy; USG správa má vlastnú adresu
  const isUsgAdmin = isAdminRoute && (hash === STAFF.usg || hash.startsWith(`${STAFF.usg}/`));
  const isHubRoute = usgPage && isAdminRoute && !isUsgAdmin;
  const usgActive = usgPage && !isHubRoute;
  // všetko, čo je za prihlásením personálu (spoločná navigácia, počty čakajúcich)
  const isStaffPage = isHubRoute || (usgPage && isUsgAdmin) || (isAngioRoute && isAngioAdmin) || isCtRoute || isPayRoute || isConsultAdminRoute;
  const staffRole = auth.isSupabase ? (auth.role || "none") : "superadmin";
  const hub = useHubData({ active: isStaff && isStaffPage, full: isHubRoute, role: staffRole });
  const data = useBookingData(isStaff, usgActive);
  // úvodná stránka pre pacientov (USG): úvod a dlaždice na širšej ploche, formulár ostáva úzky
  const isUsgPatient = NEW_LOOK && usgActive && !isAdminRoute;

  // titulok okna podľa stránky
  useEffect(() => {
    const t = legalPage === "vop" ? "Podmienky online objednávania" : legalPage === "privacy" ? "Ochrana osobných údajov"
      : isCheckinRoute ? "Som tu — príchod do čakárne" : isConsultRoute ? "Poraďte sa s cievnym lekárom" : isConsultAdminRoute ? "Konzultácie — žiadosti" : isAngioRoute ? (isAngioAdmin ? `${ANGIO_NAME} — správa` : ANGIO_NAME)
      : isCtDoctorRoute ? "CT objednávanie pre lekárov" : isCtRoute ? "CT objednávanie" : isPayRoute ? "Platba za výkon" : isHubRoute ? "Prehľad — správa objednávok" : isAdminRoute ? "Správa objednávok — USG" : "Objednávanie na USG vyšetrenia";
    document.title = `${IS_BETA ? "BETA — " : ""}${t} · NÚSCH`;
  }, [isHubRoute, legalPage, isCheckinRoute, isConsultRoute, isConsultAdminRoute, isAngioRoute, isAngioAdmin, isCtRoute, isCtDoctorRoute, isPayRoute, isAdminRoute]);

  const adminContent = (
    <div className="bg-white rounded-xl p-3 sm:p-5 md:p-6 border border-line">
      <AdminView
        orders={data.orders}
        openSlots={data.openSlots}
        settings={data.settings}
        pricelist={data.pricelist}
        onOpenWindow={data.openWindow}
        onCloseSlot={data.closeSlot}
        onCloseSlots={data.closeSlots}
        onCloseDay={data.closeDay}
        onSetStatus={data.setStatus}
        onSetPaid={data.setPaid}
        onReschedule={data.reschedule}
        onChangeDoctor={data.changeDoctor}
        onUpdatePatient={data.updatePatient}
        onSaveSettings={data.saveSettings}
        onSavePricelist={data.savePricelist}
        onSavePricelistOrder={data.savePricelistOrder}
        onGetMonthlyStats={data.getMonthlyStats}
        onListStaff={data.listStaff}
        onSetStaffRole={data.setStaffRole}
        onRemoveStaffRole={data.removeStaffRole}
        onCheckPayments={data.checkPayments}
        onListInvoices={data.listInvoices}
        onIssueMissingInvoices={data.issueMissingInvoices}
        isSupabase={data.isSupabase}
        onOpenAttachment={data.openAttachment}
        role={auth.role || "none"}
        doctorName={auth.doctorName || ""}
        onAddStaffOrder={data.addStaffOrder}
        base={STAFF.usg}
        loaded={data.loaded}
        loadError={data.loadError}
        loadedAt={data.loadedAt}
        onReload={data.reload}
      />
    </div>
  );

  // Spoločná brána personálu (audit vlna 8): prihlásenie → rola → MFA.
  // Konto s rolou bez autentifikátora si ho musí zapísať (povinné pre celý
  // personál); konto s autentifikátorom musí každé prihlásenie potvrdiť kódom.
  const staffGate = (node, requireRole) => {
    if (!auth.isSupabase) {
      return codeUnlocked ? node : <CodeGate onUnlock={() => setCodeUnlocked(true)} />;
    }
    const loading = <p className="text-center text-muted py-10">Načítavam…</p>;
    if (!auth.ready) return loading;
    if (!auth.session) return <LoginGate auth={auth} />;
    if (auth.roleError) {
      return (
        <div className="text-center py-10 space-y-3" role="alert">
          <p className="text-danger font-semibold">Nepodarilo sa overiť rolu personálu ({auth.roleError}).</p>
          <button type="button" onClick={auth.reloadRole} className="bg-brand hover:bg-brand-dark text-white font-semibold px-4 py-2 rounded-lg">Skúsiť znova</button>
          <button type="button" onClick={auth.signOut} className="ml-2 bg-soft hover:bg-line text-ink font-semibold px-4 py-2 rounded-lg">Odhlásiť sa</button>
        </div>
      );
    }
    if (auth.role === null || !auth.mfa?.ready) return loading;
    if (requireRole && !STAFF_ROLES.includes(auth.role)) {
      return <p className="text-center text-muted py-10">Tento účet nemá pridelenú rolu personálu. Požiadajte správcu o prístup.</p>;
    }
    if (STAFF_ROLES.includes(auth.role)) {
      // výpadok pri overovaní druhého faktora — nežiadať nastavenie nového (audit vlna 11)
      if (auth.mfa.error && !(auth.mfa.hasFactor && auth.mfa.level === "aal2")) {
        return (
          <div className="text-center py-10 space-y-3" role="alert" data-testid="mfa-error">
            <p className="text-danger font-semibold">Nepodarilo sa overiť druhý faktor — skontrolujte internet a skúste to znova.</p>
            <p className="text-xs text-muted">{auth.mfa.error}</p>
            <button type="button" onClick={auth.reloadMfa} className="bg-brand hover:bg-brand-dark text-white font-semibold px-4 py-2 rounded-lg">Skúsiť znova</button>
            <button type="button" onClick={auth.signOut} className="ml-2 bg-soft hover:bg-line text-ink font-semibold px-4 py-2 rounded-lg">Odhlásiť sa</button>
          </div>
        );
      }
      if (auth.mfa.hasFactor && auth.mfa.level !== "aal2") return <MfaChallenge auth={auth} />;
      if (!auth.mfa.hasFactor) return <MfaEnroll auth={auth} />;
    }
    // lišta prihláseného používateľa + odhlásenie pre každú správu (USG, angio, CT, platby)
    return (
      <>
        <div className="flex items-center justify-between gap-2 mb-3 text-xs text-muted" data-testid="staff-bar">
          <span>Prihlásený: <b className="text-ink font-semibold">{auth.session?.user?.email}</b>{auth.role ? ` · ${auth.role}` : ""}</span>
          <button type="button" onClick={auth.signOut} className="bg-soft hover:bg-line text-ink font-semibold px-3 py-1.5 rounded-lg transition-colors">Odhlásiť sa</button>
        </div>
        {node}
      </>
    );
  };

  const renderAdmin = () => staffGate(adminContent, false);

  // skryté pod-appky sú prístupné až po prihlásení personálu (počas testu neverejné)
  // — vyžadujú skutočnú rolu personálu, nielen prihlásené konto (nie „bez roly")
  const renderGated = (node) => staffGate(node, true);

  return (
    <div className="bg-page text-ink min-h-screen font-sans">
      <header className="bg-white border-b border-line">
        <div className="max-w-5xl mx-auto px-4 py-4 flex items-center gap-3">
          <img src="logo-nusch.png" alt="Logo NÚSCH" className="w-10 h-10 shrink-0" />
          <div>
            <p className="font-semibold text-brand leading-tight text-sm md:text-base">Národný ústav srdcových a cievnych chorôb, a.s.</p>
            <p className="text-xs text-muted">{isAngioRoute ? ANGIO_NAME : isCtDoctorRoute ? "CT objednávanie pre lekárov NÚSCH" : isConsultRoute ? "Konzultácia s cievnym lekárom" : isConsultAdminRoute ? "Interný systém — konzultácie" : isStaffPage ? "Interný systém — správa objednávok" : "Objednávanie na USG vyšetrenia"}</p>
          </div>
          {IS_BETA && (
            <span className="ml-auto shrink-0 bg-warn-soft border border-warn/30 text-warn text-xs font-semibold px-3 py-1.5 rounded-lg">
              BETA — testovacia verzia
            </span>
          )}
        </div>
      </header>

      {/* Pacientska verzia má jedinú stránku — lišta s jednou záložkou by bola len šum */}
      {isStaffPage && isStaff ? (
        <StaffNav role={staffRole} counts={hubCounts(hub.src, hub.today)} patientHref={APP_MODE === "combined" ? "#/" : null}
          current={isHubRoute ? "hub" : isAngioRoute ? "angio" : isCtRoute ? "ct" : isPayRoute ? "pay" : isConsultAdminRoute ? "consult" : "usg"} />
      ) : APP_MODE === "combined" && !isCtDoctorRoute && !isConsultRoute && (
        <nav className="bg-white border-b border-line sticky top-0 z-20">
          <div className="max-w-5xl mx-auto px-4 flex gap-6">
            <a href="#/" className={`py-3 text-sm font-semibold border-b-2 transition-colors ${!isStaffPage ? "text-brand border-brand" : "text-muted border-transparent hover:text-ink"}`}>Objednať sa</a>
            <a href={STAFF.hub} className={`py-3 text-sm font-semibold border-b-2 transition-colors ${isStaffPage ? "text-brand border-brand" : "text-muted border-transparent hover:text-ink"}`}>Pre pracovisko</a>
          </div>
        </nav>
      )}

      <main className={`${isConsultRoute ? "max-w-[720px]" : isUsgPatient || isAdminRoute || isPayRoute || isCtRoute || isCtDoctorRoute || isConsultAdminRoute || (isAngioRoute && isAngioAdmin) ? "max-w-5xl" : "max-w-[720px]"} mx-auto p-2 sm:p-4 md:p-6`}>
        {legalPage === "vop" ? <VopPage /> : legalPage === "privacy" ? <PrivacyPage />
          : isCheckinRoute ? <CheckinView />
          : isCtDoctorRoute ? <CtDoctorApp />
          : isConsultRoute ? <ConsultForm />
          : isConsultAdminRoute ? renderGated(<ConsultAdminApp role={staffRole} />)
          : isAngioRoute ? (isAngioAdmin
              ? renderGated(<AngioAdminApp role={staffRole} doctorName={auth.doctorName || ""} base={STAFF.angio} />)
              : <AngioPatientApp />)
          : isPayRoute ? renderGated(<AdhocPaymentApp role={staffRole} />)
          : isCtRoute ? renderGated(<CtApp isStaff={isStaff} role={staffRole} doctorName={auth.doctorName || ""} base={STAFF.ct} />)
          : isHubRoute ? renderGated(<Hub hub={hub} role={staffRole} doctorName={auth.doctorName || ""} />)
          : isAdminRoute ? renderAdmin() : (
          <>
            <UsgHero />
            <div className="max-w-[720px] mx-auto">
            {data.isSupabase && data.loading ? (
              <div className="bg-white rounded-xl border border-line p-8 text-center text-muted">Načítavam voľné termíny…</div>
            ) : data.isSupabase && data.loadError && Object.keys(data.openSlots).length === 0 ? (
              <div className="bg-white rounded-xl border border-line p-8 text-center space-y-2" role="alert">
                <p className="text-danger font-semibold">Nepodarilo sa načítať voľné termíny.</p>
                <p className="text-sm text-muted">Skontrolujte pripojenie a skúste stránku obnoviť. Ak problém pretrváva, napíšte nám SMS na 0949 000 677.</p>
                <button type="button" onClick={data.reload} className="bg-brand hover:bg-brand-dark text-white font-semibold px-4 py-2 rounded-lg">Skúsiť znova</button>
              </div>
            ) : (
              <PatientView
                occupied={data.occupied}
                openSlots={data.openSlots}
                settings={data.settings}
                pricelist={data.pricelist}
                onSubmit={data.addOrder}
                onLookup={data.lookupOrder}
                onSendOtp={data.sendOtp}
                onVerifyOtp={data.verifyOtp}
              />
            )}
            <OrderLookup onLookup={data.lookupOrder} onCancel={data.cancelOrder} onReschedule={data.patientReschedule} openSlots={data.openSlots} occupied={data.occupied} settings={data.settings} initialOrderId={orderLinkId} defaultOpen={Boolean(orderLinkId)} />
            </div>
          </>
        )}
      </main>

      <footer className="max-w-5xl mx-auto px-4 py-6 text-center text-xs text-muted">
        <p className="mb-1">
          <a href="#/podmienky" target="_blank" rel="noreferrer" className="text-brand font-semibold hover:underline">Podmienky online objednávania</a>
          {" · "}
          <a href="#/osobne-udaje" target="_blank" rel="noreferrer" className="text-brand font-semibold hover:underline">Ochrana osobných údajov</a>
        </p>
        NÚSCH, a.s. · Pod Krásnou hôrkou 1, Bratislava ·{" "}
        {data.isSupabase
          ? "Dáta sú uložené v zabezpečenej databáze v EÚ."
          : "Prototyp — dáta sú zatiaľ uložené len v tomto prehliadači."}{" "}
        · {APP_VERSION}
      </footer>
      <Toaster />
    </div>
  );
}
