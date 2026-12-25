import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const assets = [
  ["public/models/characters/military-male-01.glb", "https://models.codelove.in/models/military-male-01.glb", 1500000],
  ["public/models/zombies/zombie-male.glb", "https://models.codelove.in/library/q-animated-characters/zombie-male.glb", 1024],
  ["public/models/zombies/zombie-female.glb", "https://models.codelove.in/library/q-animated-characters/zombie-female.glb", 1024],
  // Higher-detail, CC0 first-person weapon models. All are +Y up and muzzle +Z.
  ["public/models/guns/pistol.glb", "https://cdn.3dassets.dev/assets/33296/v1/model.glb", 600000],
  ["public/models/guns/machinegun.glb", "https://cdn.3dassets.dev/assets/33318/v1/model.glb", 1000000],
  ["public/models/guns/sniper.glb", "https://cdn.3dassets.dev/assets/33335/v1/model.glb", 1500000]
];

async function isValid(path, minimumSize) {
  try {
    const info = await stat(path);
    if (info.size < minimumSize) return false;
    const bytes = await readFile(path);
    return bytes.subarray(0, 4).toString("ascii") === "glTF";
  } catch {
    return false;
  }
}

for (const [path, url, minimumSize] of assets) {
  await mkdir(dirname(path), { recursive: true });
  if (await isValid(path, minimumSize)) {
    console.log(`[assets] cached ${path}`);
    continue;
  }
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log(`[assets] downloading ${path} (${attempt}/3)`);
      const response = await fetch(url, {
        headers: { "User-Agent": "REALSTRIKE-AR-asset-builder/1.0" },
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 1024 || bytes.subarray(0, 4).toString("ascii") !== "glTF") {
        throw new Error("response is not a valid GLB file");
      }
      await writeFile(path, bytes);
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, attempt * 1000));
    }
  }
  if (lastError) throw new Error(`Could not download required game asset ${path}: ${lastError.message}`);
}

await mkdir("public/models/characters", { recursive: true });
await writeFile("public/models/characters/ASSET-SOURCES.txt", `Male Soldier 01 by CodeLove — MIT License, commercial use allowed.\nhttps://models.codelove.in/models/military-male-01/\n15,387 triangles, 80-bone biped rig, 5 materials, 10 embedded 1024px textures, 10 animation clips.\nThe GLB is bundled locally; no runtime asset CDN is required.\n`);

await writeFile("public/models/zombies/ASSET-SOURCES.txt", `Zombie Male and Zombie Female rigged models: CC0 1.0
https://models.codelove.in/models/q-animated-characters-zombie-male/
https://models.codelove.in/models/q-animated-characters-zombie-female/

The models include their own Idle, Walk, Punch, ReceiveHit and Defeat animation clips.
They are bundled locally in the APK; no runtime asset CDN is required.
`);

await writeFile("public/models/guns/ASSET-SOURCES.txt", `REALSTRIKE-AR first-person weapon models
All three models are from the 3DAssets.dev Mega Weapon Pack and are licensed CC0 1.0 Universal.
https://creativecommons.org/publicdomain/zero/1.0/
No attribution is required.

Pistol: Service Pistol (asset 33296)
https://3dassets.dev/assets/mega-weapon-pack-service-pistol-f84987cb
https://cdn.3dassets.dev/assets/33296/v1/model.glb
29,560 triangles; slide, magazine and cock animation clips.

Assault rifle: Standard Assault Rifle (asset 33318)
https://3dassets.dev/assets/mega-weapon-pack-standard-rifle-94762172
https://cdn.3dassets.dev/assets/33318/v1/model.glb
37,936 triangles; magazine and charging-handle animation clips.

Sniper: Chassis Bolt Sniper (asset 33335)
https://3dassets.dev/assets/mega-weapon-pack-bolt-sniper-chassis-fd49ba43
https://cdn.3dassets.dev/assets/33335/v1/model.glb
71,328 triangles; magazine, bolt and bipod animation clips.

All models use metres, +Y up and muzzle +Z. They are bundled locally in the APK.
`);
console.log("[assets] rigged zombies, drone and detailed CC0 weapon models ready.");
