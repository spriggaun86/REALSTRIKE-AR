import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { optimizeGlb } from "./optimize-glb.mjs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

const assets = [
  ["public/models/zombies/zombie-walker.glb", "https://vinish-models.pages.dev/zombies/zombie-walker.glb", 300000],
  ["public/models/zombies/zombie-runner.glb", "https://vinish-models.pages.dev/zombies/zombie-runner.glb", 300000],
  ["public/models/zombies/zombie-soldier.glb", "https://vinish-models.pages.dev/zombies/zombie-soldier.glb", 300000],
  ["public/models/zombies/zombie-woman.glb", "https://vinish-models.pages.dev/zombies/zombie-woman.glb", 300000],
  ["public/models/drones/combat-drone.glb", "https://vinish-models.pages.dev/drones/coaxial-x8-drone.glb", 100000],
  ["public/models/drones/quadcopter-drone.glb", "https://mint.gg/free-3d-models/download/quadcopter-drone.glb", 1400000],
  ["public/models/drones/military-surveillance-drone.glb", "https://mint.gg/free-3d-models/download/military-surveillance-drone.glb", 1800000],
  // Higher-detail, CC0 first-person weapon models. All are +Y up and muzzle +Z.
  ["public/models/guns/machinegun.glb", "https://cdn.3dassets.dev/assets/33318/v1/model.glb", 1000000],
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


/** Photo-textured CC0 guns from Poly Haven, packed into single GLB files. */
for (const [name, id] of [["pistol", "service_pistol"], ["sniper", "bolt_action_rifle_7_62"]]) {
  const target = `public/models/guns/${name}.glb`;
  const headers = { "User-Agent": "REALSTRIKE-AR-asset-builder/1.0" };
  const get = async url => {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const source = JSON.parse(await get(`https://api.polyhaven.com/files/${id}`)).gltf["2k"].gltf;
  const folder = `/tmp/realstrike-${id}`;
  const entries = [["model.gltf", source.url], ...Object.entries(source.include).map(([path, file]) => [path, file.url])];
  for (const [path, url] of entries) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), await get(url));
  }
  await mkdir(dirname(target), { recursive: true });
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  await io.write(target, await io.read(join(folder, "model.gltf")));
  console.log(`[assets] packed ${target} from Poly Haven ${id}`);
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

await writeFile("public/models/guns/ASSET-SOURCES.txt", `All weapon models are CC0 1.0.
Pistol: https://polyhaven.com/a/service_pistol
Sniper rifle: https://polyhaven.com/a/bolt_action_rifle_7_62
Assault rifle: https://cdn.3dassets.dev/assets/33318/v1/model.glb
`);
console.log("[assets] rigged zombies, 12 rigged soldiers, two realistic drones and detailed CC0 weapons ready.");
