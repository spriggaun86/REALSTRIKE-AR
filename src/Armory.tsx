import { useEffect, useState } from "react";
import { ALL_WEAPONS, DEFAULT_LOADOUT, WEAPONS, getWeaponAttachments, getWeaponStats, saveWeaponAttachments, renderThumbnails, type Weapon, type WeaponAttachments } from "./weapons";

const KEY = "realstrike-loadout-v2";
function savedLoadout(): Weapon[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Weapon[] | null;
    if (saved?.length === 3 && saved.every(w => ALL_WEAPONS.includes(w))) return saved;
  } catch { /* storage unavailable */ }
  return DEFAULT_LOADOUT;
}

export default function Armory({ onDeploy, onBack, deployLabel = "DEPLOY" }: { onDeploy: (loadout: Weapon[]) => void; onBack: () => void; deployLabel?: string }) {
  const [picked, setPicked] = useState<Weapon[]>(savedLoadout);
  const [customWeapon, setCustomWeapon] = useState<Weapon>(() => savedLoadout()[0]);
  const [attachments, setAttachments] = useState<Record<Weapon, WeaponAttachments>>(() =>
    Object.fromEntries(ALL_WEAPONS.map(w => [w, getWeaponAttachments(w)])) as Record<Weapon, WeaponAttachments>
  );
  const [images, setImages] = useState<Partial<Record<Weapon, string>>>({});
  const toggle = (weapon: Weapon) => setPicked(current => current.includes(weapon)
    ? current.filter(item => item !== weapon)
    : current.length < 3 ? [...current, weapon] : current);
  useEffect(() => { void renderThumbnails().then(setImages); }, [attachments]);
  function updateAttachment<K extends keyof WeaponAttachments>(slot: K, value: WeaponAttachments[K]) {
    const next = { ...attachments[customWeapon], [slot]: value };
    setAttachments(current => ({ ...current, [customWeapon]: next }));
    saveWeaponAttachments(customWeapon, next);
  }

  return <main className="rs-screen">
    <header className="rs-top">
      <button className="rs-btn ghost" onClick={onBack}>BACK</button>
      <p className="rs-status">PICK 3 WEAPONS · {picked.length}/3</p>
      <button className="rs-btn" disabled={picked.length !== 3} onClick={() => {
        try { localStorage.setItem(KEY, JSON.stringify(picked)); } catch { /* storage unavailable */ }
        onDeploy(picked);
      }}>{deployLabel}</button>
    </header>
    <div className="rs-guns">
      {ALL_WEAPONS.map(w => <button key={w} className={(picked.includes(w) ? "rs-gun on" : "rs-gun") + (customWeapon === w ? " customizing" : "")} aria-pressed={picked.includes(w)} onClick={() => { setCustomWeapon(w); toggle(w); }}>
        {picked.includes(w) && <b>{picked.indexOf(w) + 1}</b>}
        {images[w] ? <img src={images[w]} alt="" /> : <i />}
        <strong>{WEAPONS[w].label}</strong>
        <small>DMG {getWeaponStats(w).damage} · MAG {getWeaponStats(w).capacity}{WEAPONS[w].auto ? " · AUTO" : ""}{WEAPONS[w].blast ? " · BLAST" : ""}</small>
      </button>)}
    </div>
    <section className="rs-customizer">
      <div className="rs-customizer-heading">
        <span>WEAPON WORKBENCH</span>
        <strong>{WEAPONS[customWeapon].label}</strong>
        <small>FIT 3D ATTACHMENTS · CHANGES APPLY TO THE IN-WORLD WEAPON</small>
      </div>
      <div className="rs-attachment-grid">
        <label>OPTIC
          <select value={attachments[customWeapon].optic} onChange={e => updateAttachment("optic", e.target.value as WeaponAttachments["optic"])}>
            <option value="none">IRON SIGHTS</option>
            <option value="red_dot">RED DOT</option>
            <option value="4x_scope">4X OPTIC</option>
          </select>
        </label>
        <label>MUZZLE
          <select value={attachments[customWeapon].muzzle} onChange={e => updateAttachment("muzzle", e.target.value as WeaponAttachments["muzzle"])}>
            <option value="none">STANDARD</option>
            <option value="suppressor">SUPPRESSOR</option>
            <option value="compensator">COMPENSATOR</option>
          </select>
        </label>
        <label>MAGAZINE
          <select value={attachments[customWeapon].magazine} onChange={e => updateAttachment("magazine", e.target.value as WeaponAttachments["magazine"])}>
            <option value="standard">STANDARD</option>
            <option value="extended">EXTENDED</option>
          </select>
        </label>
        <label>UNDERBARREL
          <select value={attachments[customWeapon].underbarrel} onChange={e => updateAttachment("underbarrel", e.target.value as WeaponAttachments["underbarrel"])}>
            <option value="none">NONE</option>
            <option value="foregrip">FOREGRIP</option>
          </select>
        </label>
      </div>
    </section>
  </main>;
}
