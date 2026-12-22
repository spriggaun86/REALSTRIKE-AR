import { stat } from "node:fs/promises";

// Zombie characters are bundled in the repository. Do not download the old
// zombie-male/female assets at build time: those paths are no longer used by
// the runtime and made Android builds depend on an external asset CDN.
const bundledCharacters = [
  "public/models/Skeleton_Minion.glb",
  "public/models/Skeleton_Rogue.glb",
  "public/models/Skeleton_Warrior.glb",
  "public/models/Skeleton_Mage.glb"
];

for (const path of bundledCharacters) {
  const info = await stat(path).catch(() => null);
  if (!info || info.size < 1024) {
    throw new Error(`Required bundled zombie character is missing or invalid: ${path}`);
  }
  console.log(`[assets] bundled character OK: ${path} (${Math.round(info.size / 1024)} KB)`);
}
console.log("[assets] bundled zombie character models ready.");
