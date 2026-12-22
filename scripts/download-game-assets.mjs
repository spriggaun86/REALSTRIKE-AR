import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const assets = [
  ["zombie-male.glb", "https://models.codelove.in/library/q-animated-characters/zombie-male.glb"],
  ["zombie-female.glb", "https://models.codelove.in/library/q-animated-characters/zombie-female.glb"]
];

const outDir = "public/models/zombies";
await mkdir(outDir, { recursive: true });

async function isValid(path) {
  try {
    const info = await stat(path);
    if (info.size < 1024) return false;
    const bytes = await readFile(path);
    return bytes.subarray(0, 4).toString("ascii") === "glTF";
  } catch {
    return false;
  }
}

for (const [file, url] of assets) {
  const path = `${outDir}/${file}`;
  if (await isValid(path)) {
    console.log(`[assets] cached ${file}`);
    continue;
  }
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log(`[assets] downloading ${file} (${attempt}/3)`);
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
  if (lastError) throw new Error(`Could not download required game asset ${file}: ${lastError.message}`);
}

await writeFile(`${outDir}/ASSET-SOURCES.txt`, `Zombie Male and Zombie Female rigged models: CC0 1.0
https://models.codelove.in/models/q-animated-characters-zombie-male/
https://models.codelove.in/models/q-animated-characters-zombie-female/

The models include their own Idle, Walk, Punch, ReceiveHit and Defeat animation clips.
They are bundled locally in the APK; no runtime asset CDN is required.
`);
console.log("[assets] rigged zombie characters with authored combat animations ready.");
