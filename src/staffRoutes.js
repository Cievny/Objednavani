// Adresy správy na jednom mieste. Samostatná správa (/sprava/): #/ = úvodný prehľad, #/usg = USG.
// Kombinovaná verzia (vývoj): #/sprava = prehľad, #/sprava/usg = USG, #/angio1 patrí pacientom.
// Odkazy z e-mailov (/sprava/, /sprava/#/angio1, #/ct, #/konzultacie) musia fungovať stále.
const COMBINED = (import.meta.env.VITE_APP_MODE || "combined") === "combined";
export const STAFF = COMBINED
  ? { hub: "#/sprava", usg: "#/sprava/usg", angio: "#/angio1/sprava", ct: "#/ct", consult: "#/konzultacie", pay: "#/platba" }
  : { hub: "#/", usg: "#/usg", angio: "#/angio1", ct: "#/ct", consult: "#/konzultacie", pay: "#/platba" };
