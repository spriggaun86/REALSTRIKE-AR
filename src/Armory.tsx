import { useEffect, useState } from "react";
import { ALL_WEAPONS, DEFAULT_LOADOUT, WEAPONS, renderThumbnails, type Weapon } from "./weapons";

const KEY = "realstrike-loadout";
function savedLoadout(): Weapon[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Weapon[] | null;
    if (saved?.length === 3 && saved.every(w => w in WEAPONS)) return saved;
  } catch { /* storage unavailable */ }
  return DEFAULT_LOADOUT;
}

export default function Armory({ onDeploy, onBack }: { onDeploy: (loadout: Weapon[]) => void; onBack: () => void }) {
  const [picked, setPicked] = useState<Weapon[]>(savedLoadout);
  const [images, setImages] = useState<Partial<Record<Weapon, string>>>({});
  useEffect(() => { void renderThumbnails().then(setImages); }, []);
  const toggle = (w: Weapon) => setPicked(list => list.includes(w) ? list.filter(x => x !== w) : list.length < 3 ? [...list, w] : list);

  return <main className="rs-screen">
    <header className="rs-top">
      <button className="rs-btn ghost" onClick={onBack}>BACK</button>
      <p className="rs-status">PICK 3 WEAPONS · {picked.length}/3</p>
      <button className="rs-btn" disabled={picked.length !== 3} onClick={() => {
        try { localStorage.setItem(KEY, JSON.stringify(picked)); } catch { /* storage unavailable */ }
        onDeploy(picked);
      }}>DEPLOY</button>
    </header>
    <div className="rs-guns">
      {ALL_WEAPONS.map(w => <button key={w} className={picked.includes(w) ? "rs-gun on" : "rs-gun"} aria-pressed={picked.includes(w)} onClick={() => toggle(w)}>
        {picked.includes(w) && <b>{picked.indexOf(w) + 1}</b>}
        {images[w] ? <img src={images[w]} alt="" /> : <i />}
        <strong>{WEAPONS[w].label}</strong>
        <small>DMG {WEAPONS[w].damage} · MAG {WEAPONS[w].capacity}{WEAPONS[w].auto ? " · AUTO" : ""}{WEAPONS[w].blast ? " · BLAST" : ""}</small>
      </button>)}
    </div>
  </main>;
}
