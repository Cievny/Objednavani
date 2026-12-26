// Vyhľadávanie pacienta v správe (audit vlna 11): bez ohľadu na diakritiku a veľkosť písmen,
// slová v ľubovoľnom poradí („novák ján“ = „Ján Novák“), telefón v ľubovoľnom tvare
// (0905 111 222, +421 905 111 222, 00421905111222).
export const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const national = (s) => String(s ?? "").replace(/\D/g, "").replace(/^00/, "").replace(/^421/, "").replace(/^0/, "");

export function matchesQuery(query, texts = [], phone = "") {
  const q = fold(query).trim();
  if (!q) return true;
  const hay = texts.filter(Boolean).map(fold).join(" ");
  if (/^[\d\s+()/.-]+$/.test(q)) {
    const digits = q.replace(/\D/g, "");
    if (!digits) return true;
    const num = national(q);
    if (num.length >= 3 && national(phone).includes(num)) return true;
    return hay.replace(/[\s/.-]/g, "").includes(digits);
  }
  return q.split(/\s+/).every((w) => hay.includes(w));
}
