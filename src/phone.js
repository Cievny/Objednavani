// Telefónne číslo na jednom mieste: úprava na medzinárodný tvar a kontrola počtu číslic.

export function normalizePhone(input) {
  const d = (input || "").replace(/\D/g, "");
  if (d.startsWith("00") && d.length > 8) return normalizePhone("+" + d.slice(2));
  if (d.startsWith("421") || d.startsWith("420")) {
    // „+421 0949…" (predvoľba aj domáca nula) → bez nuly
    const rest = d.slice(3);
    return "+" + d.slice(0, 3) + (rest.length === 10 && rest.startsWith("0") ? rest.slice(1) : rest);
  }
  if (d.length === 10 && d.startsWith("0")) return "+421" + d.slice(1);
  if (d.length === 9 && d.startsWith("9")) return "+421" + d;
  if ((input || "").trim().startsWith("+")) return "+" + d;
  return (input || "").trim();
}

// Na toto číslo ide SMS aj telefonát — preklep v počte číslic by znamenal, že sa
// k pacientovi nedostane nič. Vracia text chyby, alebo "" ak je číslo v poriadku.
export function phoneProblem(input) {
  const n = normalizePhone(input);
  const d = n.replace(/\D/g, "");
  if (d.length < 9) return "Zadajte celé telefónne číslo, napr. 0949 123 456.";
  if (/^\+42[01]/.test(n)) return d.length === 12 ? "" : "V telefónnom čísle chýba alebo prebýva číslica. Skontrolujte ho, prosím (napr. 0949 123 456).";
  if (n.startsWith("+")) return d.length <= 15 ? "" : "Telefónne číslo je príliš dlhé. Skontrolujte ho, prosím.";
  if (d.startsWith("0")) return "V telefónnom čísle chýba alebo prebýva číslica. Skontrolujte ho, prosím (napr. 0949 123 456).";
  return "Zadajte číslo aj s predvoľbou, napr. 0949 123 456 alebo +421 949 123 456.";
}
