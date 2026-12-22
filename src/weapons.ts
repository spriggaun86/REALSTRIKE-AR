import * as THREE from "three";
import { finishGun, setupGunLighting } from "./gunfx";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

export type Weapon = "pistol" | "pistolsilencer" | "uzi" | "uzilong" | "shotgun" | "shotgunshort" | "machinegun" | "sniper" | "snipersand" | "rocketlauncher";
export type WeaponStats = { label: string; damage: number; headshot: number; capacity: number; cooldown: number; reload: number; auto?: boolean; scope?: boolean; blast?: number; recoilScale?: number };
export type WeaponAttachments = {
  optic: "none" | "red_dot" | "4x_scope";
  muzzle: "none" | "suppressor" | "compensator";
  magazine: "standard" | "extended";
  underbarrel: "none" | "foregrip";
};
const ATTACHMENTS_KEY = "realstrike-weapon-attachments";
const DEFAULT_ATTACHMENTS: WeaponAttachments = { optic: "none", muzzle: "none", magazine: "standard", underbarrel: "none" };

export function getWeaponAttachments(weapon: Weapon): WeaponAttachments {
  try {
    const saved = JSON.parse(localStorage.getItem(ATTACHMENTS_KEY) ?? "{}") as Partial<Record<Weapon, Partial<WeaponAttachments>>>;
    return { ...DEFAULT_ATTACHMENTS, ...(saved[weapon] ?? {}) };
  } catch { return { ...DEFAULT_ATTACHMENTS }; }
}

export function saveWeaponAttachments(weapon: Weapon, attachments: WeaponAttachments) {
  try {
    const saved = JSON.parse(localStorage.getItem(ATTACHMENTS_KEY) ?? "{}") as Partial<Record<Weapon, WeaponAttachments>>;
    localStorage.setItem(ATTACHMENTS_KEY, JSON.stringify({ ...saved, [weapon]: attachments }));
  } catch { /* customization remains in memory for this session */ }
}

export function getWeaponStats(weapon: Weapon): WeaponStats {
  const base = WEAPONS[weapon];
  const attachments = getWeaponAttachments(weapon);
  const recoilScale = (attachments.muzzle === "compensator" ? 0.68 : 1) *
    (attachments.underbarrel === "foregrip" ? 0.82 : 1);
  return {
    ...base,
    capacity: attachments.magazine === "extended" ? Math.ceil(base.capacity * 1.35) : base.capacity,
    reload: attachments.magazine === "extended" ? Math.round(base.reload * 1.12) : base.reload,
    scope: base.scope || attachments.optic === "4x_scope",
    recoilScale
  };
}

export const WEAPONS: Record<Weapon, WeaponStats> = {
  pistol: { label: "VIPER PISTOL", damage: 25, headshot: 50, capacity: 12, cooldown: 300, reload: 1100 },
  pistolsilencer: { label: "GHOST SILENCED", damage: 30, headshot: 70, capacity: 10, cooldown: 340, reload: 1100 },
  uzi: { label: "HORNET SMG", damage: 14, headshot: 28, capacity: 32, cooldown: 80, reload: 1300, auto: true },
  uzilong: { label: "STINGER SMG", damage: 17, headshot: 34, capacity: 40, cooldown: 100, reload: 1500, auto: true },
  shotgun: { label: "BRUTE PUMP", damage: 80, headshot: 120, capacity: 6, cooldown: 800, reload: 1800 },
  shotgunshort: { label: "BREACHER", damage: 60, headshot: 100, capacity: 8, cooldown: 500, reload: 1600 },
  machinegun: { label: "WARDEN ASSAULT RIFLE", damage: 28, headshot: 56, capacity: 30, cooldown: 105, reload: 1850, auto: true },
  sniper: { label: "LONGBOW SNIPER", damage: 80, headshot: 160, capacity: 5, cooldown: 900, reload: 1800, scope: true },
  snipersand: { label: "DUNE SNIPER", damage: 100, headshot: 200, capacity: 3, cooldown: 1200, reload: 2100, scope: true },
  rocketlauncher: { label: "HAMMER ROCKET", damage: 150, headshot: 150, capacity: 1, cooldown: 1000, reload: 2500, blast: 2.6 }
};
// The live game ships the three implemented first-person models only.
// Keep the armory and thumbnail renderer aligned with the deployed loadout.
export const ALL_WEAPONS: Weapon[] = ["pistol", "machinegun", "sniper"];
export const DEFAULT_LOADOUT: Weapon[] = ["pistol", "machinegun", "sniper"];

const cache = new Map<Weapon, Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>>();

/** A centred copy of the gun with its muzzle pointing away from the camera (-Z). */
export async function loadGun(weapon: Weapon, length: number): Promise<THREE.Group> {
  let source = cache.get(weapon);
  if (!source) {
    source = new GLTFLoader().loadAsync(`./models/guns/${weapon}.glb`).then(gltf => ({ scene: gltf.scene, animations: gltf.animations }));
    source.catch(() => cache.delete(weapon));
    cache.set(weapon, source);
  }
  const asset = await source;
  const model = asset.scene.clone(true);
  finishGun(model);
  model.rotation.y = Math.PI;
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = length / Math.max(size.x, size.y, size.z);
  model.scale.multiplyScalar(scale);
  model.position.sub(bounds.getCenter(new THREE.Vector3()).multiplyScalar(scale));
  const holder = new THREE.Group();
  holder.name = "held-gun";
  holder.userData.animationMixer = new THREE.AnimationMixer(model);
  holder.userData.animationClips = asset.animations;
  holder.add(model);
  const fittedSize = size.multiplyScalar(scale);
  // The grip point is behind the model's geometric centre; this offset lets
  // the two first-person hand sockets hold the weapon around its actual grip.
  holder.userData.gripOffset = fittedSize.z * 0.16;
  const fitted = getWeaponAttachments(weapon);
  const metal = new THREE.MeshStandardMaterial({ color: 0x202832, metalness: 0.82, roughness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0b1118, metalness: 0.58, roughness: 0.42 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x4e9dba, metalness: 0.25, roughness: 0.12, transparent: true, opacity: 0.72 });
  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    holder.add(mesh);
  };
  const addTube = (radius: number, length: number, z: number, material: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 16), material);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(0, 0, z);
    holder.add(mesh);
  };
  if (fitted.muzzle === "suppressor") {
    addTube(Math.max(fittedSize.x * 0.105, 0.014), fittedSize.z * 0.22, -fittedSize.z * 0.58, dark);
    addTube(Math.max(fittedSize.x * 0.12, 0.016), fittedSize.z * 0.025, -fittedSize.z * 0.69, metal);
  } else if (fitted.muzzle === "compensator") {
    addTube(Math.max(fittedSize.x * 0.12, 0.016), fittedSize.z * 0.085, -fittedSize.z * 0.56, metal);
    addBox(fittedSize.x * 0.28, fittedSize.y * 0.12, fittedSize.z * 0.07, 0, fittedSize.y * 0.04, -fittedSize.z * 0.59, dark);
  }
  if (fitted.optic === "red_dot") {
    addBox(fittedSize.x * 0.34, fittedSize.y * 0.08, fittedSize.z * 0.13, 0, fittedSize.y * 0.36, -fittedSize.z * 0.06, metal);
    addBox(fittedSize.x * 0.28, fittedSize.y * 0.26, fittedSize.z * 0.12, 0, fittedSize.y * 0.51, -fittedSize.z * 0.06, dark);
    addBox(fittedSize.x * 0.2, fittedSize.y * 0.16, fittedSize.z * 0.012, 0, fittedSize.y * 0.51, -fittedSize.z * 0.126, glass);
  } else if (fitted.optic === "4x_scope") {
    const radius = Math.max(fittedSize.x * 0.15, 0.018);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, fittedSize.z * 0.3, 18), dark);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, fittedSize.y * 0.48, -fittedSize.z * 0.07);
    holder.add(tube);
    for (const z of [-fittedSize.z * 0.23, fittedSize.z * 0.09]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.05, radius * 0.14, 8, 20), metal);
      ring.position.set(0, fittedSize.y * 0.48, z);
      holder.add(ring);
    }
    addBox(fittedSize.x * 0.16, fittedSize.y * 0.11, fittedSize.z * 0.07, 0, fittedSize.y * 0.3, -fittedSize.z * 0.07, metal);
  }
  if (fitted.magazine === "extended") {
    addBox(Math.max(fittedSize.x * 0.28, 0.025), fittedSize.y * 0.55, fittedSize.z * 0.15, 0, -fittedSize.y * 0.42, fittedSize.z * 0.12, dark);
  }
  if (fitted.underbarrel === "foregrip") {
    addBox(Math.max(fittedSize.x * 0.24, 0.022), fittedSize.y * 0.34, fittedSize.z * 0.14, 0, -fittedSize.y * 0.43, -fittedSize.z * 0.12, metal);
    addBox(Math.max(fittedSize.x * 0.28, 0.025), fittedSize.y * 0.1, fittedSize.z * 0.15, 0, -fittedSize.y * 0.59, -fittedSize.z * 0.12, dark);
  }
  return holder;
}

/** Keep the weapon centred between the animated left/right hand sockets. */
export function syncGunToHands(view: THREE.Group | null) {
  if (!view) return;
  const armRig = view.getObjectByName("player-arms") as THREE.Group | undefined;
  const gun = view.getObjectByName("held-gun") as THREE.Group | undefined;
  const bones = armRig?.userData.bones as Record<string, THREE.Bone | undefined> | undefined;
  const right = bones?.rightSocket;
  const left = bones?.leftSocket;
  if (!armRig || !gun || !right || !left) return;
  view.updateMatrixWorld(true);
  const rightWorld = (gun.userData.rightSocketPosition ??= new THREE.Vector3()) as THREE.Vector3;
  const leftWorld = (gun.userData.leftSocketPosition ??= new THREE.Vector3()) as THREE.Vector3;
  const midpoint = (gun.userData.gripMidpoint ??= new THREE.Vector3()) as THREE.Vector3;
  right.getWorldPosition(rightWorld);
  left.getWorldPosition(leftWorld);
  midpoint.copy(rightWorld).add(leftWorld).multiplyScalar(0.5);
  view.worldToLocal(midpoint);
  midpoint.z -= Number(gun.userData.gripOffset ?? 0);
  gun.position.copy(midpoint);
}

/** Advance the authored slide, magazine, charging-handle and bolt clips. */
export function updateGunAnimations(view: THREE.Group | null, delta: number) {
  const gun = view?.getObjectByName("held-gun");
  const mixer = gun?.userData.animationMixer as THREE.AnimationMixer | undefined;
  mixer?.update(delta);
}

/** Play one or more authored weapon-part clips by their GLB animation names. */
export function playGunAnimation(view: THREE.Group | null, names: string[]) {
  const gun = view?.getObjectByName("held-gun");
  const mixer = gun?.userData.animationMixer as THREE.AnimationMixer | undefined;
  const clips = gun?.userData.animationClips as THREE.AnimationClip[] | undefined;
  if (!mixer || !clips?.length) return;
  const actions = names
    .map(name => clips.find(clip => clip.name.toLowerCase() === name.toLowerCase()))
    .filter((clip): clip is THREE.AnimationClip => Boolean(clip));
  if (!actions.length) return;
  mixer.stopAllAction();
  actions.forEach(clip => {
    const action = mixer.clipAction(clip);
    action.reset();
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
  });
}

/** Side-view pictures of every gun for the armory screen. */
export async function renderThumbnails(): Promise<Partial<Record<Weapon, string>>> {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(260, 130);
  const camera = new THREE.OrthographicCamera(-1, 1, 0.5, -0.5, 0.1, 10);
  camera.position.set(3, 0, 0);
  camera.lookAt(0, 0, 0);
  const studio = new THREE.Scene();
  setupGunLighting(renderer, studio);
  const images: Partial<Record<Weapon, string>> = {};
  try {
    for (const weapon of ALL_WEAPONS) {
      const scene = new THREE.Scene();
      scene.environment = studio.environment;
      scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 3));
      scene.add(await loadGun(weapon, 1.75));
      renderer.render(scene, camera);
      images[weapon] = renderer.domElement.toDataURL();
    }
  } catch (error) {
    console.error("[realstrike] weapon pictures failed", error);
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return images;
}


const armsCache: { current: Promise<THREE.Group> | null } = { current: null };

/** Load the rigged CC0 first-person arms and preserve the named hand sockets. */
export async function loadArms(): Promise<THREE.Group> {
  if (!armsCache.current) {
    armsCache.current = new GLTFLoader().loadAsync("./models/arms/arms.glb")
      .then(gltf => gltf.scene as THREE.Group)
      .catch(error => {
        armsCache.current = null;
        throw error;
      });
  }
  const source = await armsCache.current;
  const model = cloneSkinned(source) as THREE.Group;
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const scale = 0.56 / Math.max(size.x, 0.001);
  model.scale.setScalar(scale);
  model.position.set(-center.x * scale, -center.y * scale - 0.06, -center.z * scale);
  model.traverse(object => {
    if ((object as THREE.Mesh).isMesh) {
      const mesh = object as THREE.Mesh;
      mesh.frustumCulled = false;
      mesh.castShadow = true;
    }
  });
  const holder = new THREE.Group();
  holder.name = "player-arms";
  holder.add(model);
  const bone = (name: string) => model.getObjectByName(name) as THREE.Bone | undefined;
  const bones = {
    rightUpperArm: bone("bicep.r"),
    leftUpperArm: bone("bicep.l"),
    rightWrist: bone("wrist.r"),
    leftWrist: bone("wrist.l"),
    rightSocket: bone("socket.r"),
    leftSocket: bone("socket.l")
  };
  holder.userData.bones = bones;
  holder.userData.restRotations = Object.fromEntries(
    Object.entries(bones).filter((entry): entry is [string, THREE.Bone] => Boolean(entry[1]))
      .map(([name, value]) => [name, value.rotation.clone()])
  );
  return holder;
}
