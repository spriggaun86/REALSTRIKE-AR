import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { optimizeGlb } from "./optimize-glb.mjs";

const assets = [
  ["public/models/zombies/zombie-walker.glb", "https://vinish-models.pages.dev/zombies/zombie-walker.glb", 300000],
  ["public/models/zombies/zombie-runner.glb", "https://vinish-models.pages.dev/zombies/zombie-runner.glb", 300000],
  ["public/models/zombies/zombie-soldier.glb", "https://vinish-models.pages.dev/zombies/zombie-soldier.glb", 300000],
  ["public/models/zombies/zombie-woman.glb", "https://vinish-models.pages.dev/zombies/zombie-woman.glb", 300000],
  ["public/models/drones/combat-drone.glb", "https://vinish-models.pages.dev/drones/coaxial-x8-drone.glb", 100000],
  ["public/models/drones/quadcopter-drone.glb", "https://mint.gg/free-3d-models/download/quadcopter-drone.glb", 1400000],
  ["public/models/drones/military-surveillance-drone.glb", "https://mint.gg/free-3d-models/download/military-surveillance-drone.glb", 1800000],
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


/** Download and unpack the complete CC BY 4.0 Vinish soldier collection. */
const soldierDir = "public/models/soldiers";
const soldierZip = "/tmp/realstrike-vinish-soldiers.zip";
await mkdir(soldierDir, { recursive: true });
const walk = async dir => {
  const entries = await readdir(dir, { withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await walk(full));
    else if (entry.name.toLowerCase().endsWith(".glb")) found.push(full);
  }
  return found;
};
let soldierFiles = await walk(soldierDir).catch(() => []);
if (soldierFiles.length < 12) {
  console.log("[assets] downloading Vinish.Dev soldier collection (12 rigged operators)");
  const response = await fetch("https://vinish-models.pages.dev/soldiers/soldiers.zip", {
    headers: { "User-Agent": "REALSTRIKE-AR-asset-builder/1.0" },
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error(`Could not download Vinish soldier collection: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (archive.length < 5_000_000) throw new Error("Vinish soldier archive is unexpectedly small");
  await writeFile(soldierZip, archive);
  await rm(soldierDir, { recursive: true, force: true });
  await mkdir(soldierDir, { recursive: true });
  execFileSync("unzip", ["-oq", soldierZip, "-d", soldierDir], { stdio: "inherit" });
}
soldierFiles = await walk(soldierDir);
if (soldierFiles.length < 12) throw new Error(`Expected all 12 Vinish soldier GLBs, found ${soldierFiles.length}`);
const soldierManifest = soldierFiles.map(file => relative(soldierDir, file).split("\\\\").join("/")).sort();
await writeFile(join(soldierDir, "manifest.json"), JSON.stringify(soldierManifest, null, 2));
await writeFile(join(soldierDir, "ASSET-SOURCES.txt"), `Vinish.Dev — Free Soldier 3D Models (12 rigged and animated GLB characters)
Source: https://vinish.dev/free-3d-models/soldiers
License: Creative Commons Attribution 4.0 (CC BY 4.0).
Required credit: "Infantry Soldier" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0.
Models include Idle, Walk and Run clips on a shared 17-bone humanoid skeleton.
The archive's original CREDITS.txt is retained alongside the models.
`);
await writeFile("public/models/drones/ASSET-SOURCES.txt", `Two realistic CC0 1.0 drone models from Mint:
- Quadcopter Drone: https://mint.gg/free-3d-models/quadcopter-drone
- Military Surveillance Drone: https://mint.gg/free-3d-models/military-surveillance-drone
Both GLBs include embedded PBR textures. They are static meshes; gameplay motion is driven by the game runtime.
`);

for (const name of ["walker", "runner", "soldier", "woman"]) await optimizeGlb(`public/models/zombies/zombie-${name}.glb`, 24000);
await writeFile("public/models/zombies/ASSET-SOURCES.txt", `Zombie Walker, Zombie Runner, Zombie Soldier, Zombie Woman and Coaxial X8 Drone
by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0. Zombie meshes simplified for mobile.
https://creativecommons.org/licenses/by/4.0/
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
console.log("[assets] rigged zombies, 12 rigged soldiers, two realistic drones and detailed CC0 weapons ready.");
