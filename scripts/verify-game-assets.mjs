import { readFile, stat } from "node:fs/promises";

function readGlb(buffer, file) {
  if (buffer.length < 24 || buffer.toString("ascii", 0, 4) !== "glTF") {
    throw new Error(`Invalid or missing GLB header: ${file}`);
  }
  const jsonLength = buffer.readUInt32LE(12);
  const jsonType = buffer.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a || jsonLength < 2 || 20 + jsonLength > buffer.length) {
    throw new Error(`Invalid GLB JSON chunk: ${file}`);
  }
  return JSON.parse(buffer.toString("utf8", 20, 20 + jsonLength).trim());
}

async function inspect(file, requiredAnimations = []) {
  const info = await stat(file).catch(() => null);
  if (!info || info.size < 1024) throw new Error(`Required game asset is missing or too small: ${file}`);
  const gltf = readGlb(await readFile(file), file);
  const animations = (gltf.animations ?? []).map(animation => animation.name ?? "");
  for (const pattern of requiredAnimations) {
    if (!animations.some(name => pattern.test(name))) {
      throw new Error(`Missing animation ${pattern} in ${file}. Found: ${animations.join(", ")}`);
    }
  }
  console.log(`[assets] OK ${file} (${(info.size / 1024).toFixed(0)} KB, ${animations.length} clips)`);
}

await inspect("public/models/zombies/zombie-male.glb", [/idle/i, /walk/i, /punch/i, /hit/i, /defeat|death/i]);
await inspect("public/models/zombies/zombie-female.glb", [/idle/i, /walk/i, /punch/i, /hit/i, /defeat|death/i]);
await inspect("public/models/drone.glb", [/^idle$/i, /^attack$/i, /^hit$/i]);
await inspect("public/models/arms/arms.glb");
await inspect("public/models/guns/pistol.glb");
await inspect("public/models/guns/machinegun.glb");
await inspect("public/models/guns/sniper.glb");
console.log("[assets] Required playable character, drone, arm and starter weapon assets verified.");
