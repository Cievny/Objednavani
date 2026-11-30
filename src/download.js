import { showToast } from "./toast.jsx";

// Uloženie súboru vytvoreného v prehliadači (export programu dňa do Excelu, kniha faktúr, …).
//
// iPhone / iPad: „stiahnutie" kliknutím na odkaz je nespoľahlivé — v správe pridanej na plochu
// (samostatná aplikácia) sa po kliknutí nestane nič. Preto sa tam otvorí systémová ponuka
// Zdieľať (Uložiť do Súborov, otvoriť v Numbers / Exceli, poslať). Všade inde ostáva bežné
// stiahnutie; ak zdieľanie nie je k dispozícii alebo zlyhá, skúsi sa bežné stiahnutie aj tam.
const isIos = () => typeof navigator !== "undefined"
  && (/iPad|iPhone|iPod/.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

function anchorDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  // adresu uvoľniť až po chvíli — okamžité uvoľnenie v Safari a Firefoxe sťahovanie preruší
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// content: text alebo Blob. Vráti true, ak sa súbor uložil / ponúkol, false pri zrušení alebo chybe.
export async function saveFile(content, name, type = "text/csv;charset=utf-8") {
  try {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    if (isIos() && typeof navigator.share === "function" && typeof navigator.canShare === "function" && typeof File === "function") {
      const file = new File([blob], name, { type: (blob.type || type).split(";")[0] });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return true; }
        catch (e) { if (e?.name === "AbortError") return false; /* inak skúsiť bežné stiahnutie */ }
      }
    }
    anchorDownload(blob, name);
    return true;
  } catch (e) {
    showToast("Súbor sa nepodarilo uložiť. Skúste to, prosím, znova, prípadne v prehliadači (Safari / Chrome).", "err");
    try { console.error("Uloženie súboru zlyhalo:", e?.message || e); } catch { /* */ }
    return false;
  }
}
