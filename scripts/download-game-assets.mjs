import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const assets = [
  ["zombie-male.glb", "https://models.codelove.in/library/q-animated-characters/zombie-male.glb"],
  ["zombie-female.glb", "https://models.codelove.in/library/q-animated-characters/zombie-female.glb"],
  ["m_idle_neutral_01.glb", "https://models.codelove.in/animations/m_idle_neutral_01.glb"],
  ["m_walk_neutral_01.glb", "https://models.codelove.in/animations/m_walk_neutral_01.glb"],
  ["m_run_neutral_01.glb", "https://models.codelove.in/animations/m_run_neutral_01.glb"],
  ["m_gestic_talk_neutral_01.glb", "https://models.codelove.in/animations/m_gestic_talk_neutral_01.glb"],
  ["f_idle_neutral_01.glb", "https://models.codelove.in/animations/f_idle_neutral_01.glb"],
  ["f_walk_neutral_01.glb", "https://models.codelove.in/animations/f_walk_neutral_01.glb"],
  ["f_run_neutral_01.glb", "https://models.codelove.in/animations/f_run_neutral_01.glb"],
  ["f_gestic_talk_neutral_01.glb", "https://models.codelove.in/animations/f_gestic_talk_neutral_01.glb"]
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

const mit = `MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The original copyright notice is embedded in each downloaded animation GLB's
asset metadata. Source: https://models.codelove.in/license/
`;
await writeFile(`${outDir}/ANIMATION-MIT-LICENSE.txt`, mit);
await writeFile(`${outDir}/ASSET-SOURCES.txt`, `Zombie Male and Zombie Female: CC0 1.0
https://models.codelove.in/models/q-animated-characters-zombie-male/
https://models.codelove.in/models/q-animated-characters-zombie-female/

Male and female idle, walk, run and gesticulation animation clips: MIT License
https://models.codelove.in/license/

Models and clips are downloaded at build time and bundled locally in the APK.
`);
console.log("[assets] rigged zombie characters and animation clips ready.");
