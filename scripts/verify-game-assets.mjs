import { readFile, readdir, stat } from "node:fs/promises";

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

function triangleCount(gltf) {
  let total = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      if (primitive.mode !== undefined && primitive.mode !== 4) continue;
      const accessorIndex = primitive.indices ?? primitive.attributes?.POSITION;
      const accessor = gltf.accessors?.[accessorIndex];
      if (accessor) total += Math.floor(accessor.count / 3);
    }
  }
  return total;
}

async function inspect(file, requiredAnimations = [], minimumBytes = 1024, quality = {}) {
  const info = await stat(file).catch(() => null);
  if (!info || info.size < minimumBytes) {
    throw new Error(`Required game asset is missing, outdated or too small: ${file} (minimum ${minimumBytes} bytes)`);
  }
  const gltf = readGlb(await readFile(file), file);
  const animations = (gltf.animations ?? []).map(animation => animation.name ?? "");
  const triangles = triangleCount(gltf);
  const materials = (gltf.materials ?? []).length;
  const meshCount = (gltf.meshes ?? []).length;
  if (triangles < (quality.minimumTriangles ?? 0)) {
    throw new Error("Model detail regression in " + file + ": " + triangles + " triangles");
  }
  if (materials < (quality.minimumMaterials ?? 0) || meshCount < (quality.minimumMeshes ?? 0)) {
    throw new Error("Model structure regression in " + file + ": " + meshCount + " meshes, " + materials + " materials");
  }
  for (const pattern of requiredAnimations) {
    if (!animations.some(name => pattern.test(name))) {
      throw new Error(`Missing animation ${pattern} in ${file}. Found: ${animations.join(", ")}`);
    }
  }
  console.log(`[assets] OK ${file} (${(info.size / 1024).toFixed(0)} KB, ${triangles.toLocaleString()} triangles, ${meshCount} meshes, ${materials} materials, ${animations.length} clips)`);
}


await inspect("public/models/drones/quadcopter-drone.glb", [], 1400000, { minimumTriangles: 18000, minimumMaterials: 1, minimumMeshes: 1 });
await inspect("public/models/drones/military-surveillance-drone.glb", [], 1800000, { minimumTriangles: 18000, minimumMaterials: 1, minimumMeshes: 1 });
const soldierManifest = JSON.parse(await readFile("public/models/soldiers/manifest.json", "utf8"));
if (!Array.isArray(soldierManifest) || soldierManifest.length < 12) {
  throw new Error("The complete 12-model soldier manifest is missing");
}
for (const model of soldierManifest) {
  await inspect("public/models/soldiers/" + model, [/idle/i, /walk/i, /run/i], 500000, { minimumTriangles: 14000, minimumMaterials: 1, minimumMeshes: 1 });
}
console.log("[assets] OK all 12 rigged Vinish soldier variants and both realistic Mint drones.");
await inspect("public/models/zombies/zombie-male.glb", [/idle/i, /walk/i, /punch/i, /hit/i, /defeat|death/i]);
await inspect("public/models/zombies/zombie-female.glb", [/idle/i, /walk/i, /punch/i, /hit/i, /defeat|death/i]);
await inspect("public/models/drone.glb", [/^idle$/i, /^attack$/i, /^hit$/i]);
const armsAsset = "public/models/arms/arms.glb";
await inspect(armsAsset);
const armsGltf = readGlb(await readFile(armsAsset), armsAsset);
const armNodeNames = new Set((armsGltf.nodes ?? []).map(node => node.name));
for (const required of ["bicep.r", "bicep.l", "wrist.r", "wrist.l", "socket.r", "socket.l"]) {
  if (!armNodeNames.has(required)) throw new Error(`First-person arm rig is missing required hand/bone node: ${required}`);
}
console.log("[assets] OK first-person arm rig contains both wrist and weapon-grip sockets.");
await inspect("public/models/guns/pistol.glb", [/slide-open/i, /magazine-open/i], 600000, { minimumTriangles: 25000, minimumMaterials: 5, minimumMeshes: 5 });
await inspect("public/models/guns/machinegun.glb", [/magazine-open/i, /charge-open/i], 1000000, { minimumTriangles: 35000, minimumMaterials: 6, minimumMeshes: 8 });
await inspect("public/models/guns/sniper.glb", [/bolt-open/i, /magazine-open/i, /bipod-open/i], 1500000, { minimumTriangles: 65000, minimumMaterials: 6, minimumMeshes: 10 });
console.log("[assets] Required animated zombies, drone, arm rig and detailed animated weapon models verified.");
