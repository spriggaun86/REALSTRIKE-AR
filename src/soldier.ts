import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

type SoldierRig = {
  mixer: THREE.AnimationMixer;
  idle: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  run: THREE.AnimationAction | null;
  active: THREE.AnimationAction | null;
};

let manifestPromise: Promise<string[]> | null = null;
const modelCache = new Map<string, Promise<GLTF>>();

function loadManifest() {
  return (manifestPromise ??= fetch("./models/soldiers/manifest.json")
    .then(response => {
      if (!response.ok) throw new Error(`Soldier manifest returned HTTP ${response.status}`);
      return response.json() as Promise<string[]>;
    })
    .then(files => {
      if (!Array.isArray(files) || files.length < 12) throw new Error("The full 12-operator soldier pack is unavailable");
      return files;
    })
    .catch(error => {
      manifestPromise = null;
      throw error;
    }));
}

async function loadSoldierFor(playerId: string) {
  const files = await loadManifest();
  let hash = 0;
  for (const char of playerId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const file = files[hash % files.length];
  let pending = modelCache.get(file);
  if (!pending) {
    pending = new GLTFLoader().loadAsync("./models/soldiers/" + file);
    modelCache.set(file, pending);
    pending.catch(() => modelCache.delete(file));
  }
  return pending;
}

/** Build a remote operator from one of twelve rigged, textured soldier variants. */
export function buildSoldier(playerId: string) {
  const avatar = new THREE.Group();
  avatar.name = "remote-operator-" + playerId;
  avatar.userData.playerId = playerId;
  avatar.userData.assetReady = false;
  avatar.userData.targetX = 0;
  avatar.userData.targetZ = 6;

  const invisible = new THREE.MeshBasicMaterial({ visible: false });
  const bodyHitbox = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.05, 0.48), invisible);
  bodyHitbox.position.y = 0.95;
  bodyHitbox.userData = { remotePlayerId: playerId, hitZone: "body" };
  avatar.add(bodyHitbox);
  const headHitbox = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), invisible);
  headHitbox.position.y = 1.68;
  headHitbox.userData = { remotePlayerId: playerId, hitZone: "head" };
  avatar.add(headHitbox);

  void loadSoldierFor(playerId).then(gltf => {
    const model = cloneSkinned(gltf.scene) as THREE.Group;
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const scale = 1.82 / Math.max(size.y, 0.001);
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    model.rotation.y = Math.PI;
    model.traverse(object => {
      if (!(object as THREE.Mesh).isMesh) return;
      const mesh = object as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
    });
    avatar.add(model);

    const mixer = new THREE.AnimationMixer(model);
    const find = (pattern: RegExp) => gltf.animations.find(clip => pattern.test(clip.name));
    const idleClip = find(/idle|stand/i);
    const walkClip = find(/walk/i);
    const runClip = find(/run/i);
    const rig: SoldierRig = {
      mixer,
      idle: idleClip ? mixer.clipAction(idleClip) : null,
      walk: walkClip ? mixer.clipAction(walkClip) : null,
      run: runClip ? mixer.clipAction(runClip) : null,
      active: null
    };
    rig.active = rig.idle ?? rig.walk ?? rig.run;
    rig.active?.play();
    avatar.userData.soldierRig = rig;
    avatar.userData.assetReady = true;
  }).catch(error => {
    avatar.visible = false;
    avatar.userData.assetFailed = true;
    console.error("[realstrike] rigged soldier collection failed to load", error);
  });

  return avatar;
}

/** Blend authored idle, walk and run clips based on replicated movement. */
export function walkSoldier(avatar: THREE.Group, delta: number) {
  const rig = avatar.userData.soldierRig as SoldierRig | undefined;
  if (!rig || !avatar.userData.assetReady) return;
  const distance = Math.hypot(
    (avatar.userData.targetX ?? avatar.position.x) - avatar.position.x,
    (avatar.userData.targetZ ?? avatar.position.z) - avatar.position.z
  );
  const moving = distance > 0.12;
  const next = moving ? (rig.run ?? rig.walk ?? rig.idle) : (rig.idle ?? rig.walk ?? rig.run);
  if (next && next !== rig.active) {
    rig.active?.fadeOut(0.18);
    next.reset().fadeIn(0.18).play();
    rig.active = next;
  }
  rig.mixer.update(Math.min(Math.max(delta, 0), 0.05));
}
