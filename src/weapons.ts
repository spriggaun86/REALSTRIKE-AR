import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type Weapon = "pistol" | "pistolsilencer" | "uzi" | "uzilong" | "shotgun" | "shotgunshort" | "machinegun" | "sniper" | "snipersand" | "rocketlauncher";
export type WeaponStats = { label: string; damage: number; headshot: number; capacity: number; cooldown: number; reload: number; auto?: boolean; scope?: boolean; blast?: number };

export const WEAPONS: Record<Weapon, WeaponStats> = {
  pistol: { label: "VIPER PISTOL", damage: 25, headshot: 50, capacity: 12, cooldown: 300, reload: 1100 },
  pistolsilencer: { label: "GHOST SILENCED", damage: 30, headshot: 70, capacity: 10, cooldown: 340, reload: 1100 },
  uzi: { label: "HORNET SMG", damage: 14, headshot: 28, capacity: 32, cooldown: 80, reload: 1300, auto: true },
  uzilong: { label: "STINGER SMG", damage: 17, headshot: 34, capacity: 40, cooldown: 100, reload: 1500, auto: true },
  shotgun: { label: "BRUTE PUMP", damage: 80, headshot: 120, capacity: 6, cooldown: 800, reload: 1800 },
  shotgunshort: { label: "BREACHER", damage: 60, headshot: 100, capacity: 8, cooldown: 500, reload: 1600 },
  machinegun: { label: "WARDEN LMG", damage: 22, headshot: 44, capacity: 60, cooldown: 120, reload: 2400, auto: true },
  sniper: { label: "LONGBOW SNIPER", damage: 80, headshot: 160, capacity: 5, cooldown: 900, reload: 1800, scope: true },
  snipersand: { label: "DUNE SNIPER", damage: 100, headshot: 200, capacity: 3, cooldown: 1200, reload: 2100, scope: true },
  rocketlauncher: { label: "HAMMER ROCKET", damage: 150, headshot: 150, capacity: 1, cooldown: 1000, reload: 2500, blast: 2.6 }
};
export const ALL_WEAPONS = Object.keys(WEAPONS) as Weapon[];
export const DEFAULT_LOADOUT: Weapon[] = ["pistol", "uzi", "shotgun"];

const cache = new Map<Weapon, Promise<THREE.Group>>();

/** A centred copy of the gun with its muzzle pointing away from the camera (-Z). */
export async function loadGun(weapon: Weapon, length: number): Promise<THREE.Group> {
  let source = cache.get(weapon);
  if (!source) {
    source = new GLTFLoader().loadAsync(`./models/guns/${weapon}.glb`).then(gltf => gltf.scene);
    source.catch(() => cache.delete(weapon));
    cache.set(weapon, source);
  }
  const model = (await source).clone(true);
  model.rotation.y = Math.PI;
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = length / Math.max(size.x, size.y, size.z);
  model.scale.multiplyScalar(scale);
  model.position.sub(bounds.getCenter(new THREE.Vector3()).multiplyScalar(scale));
  const holder = new THREE.Group();
  holder.add(model);
  return holder;
}

/** Side-view pictures of every gun for the armory screen. */
export async function renderThumbnails(): Promise<Partial<Record<Weapon, string>>> {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(260, 130);
  const camera = new THREE.OrthographicCamera(-1, 1, 0.5, -0.5, 0.1, 10);
  camera.position.set(3, 0, 0);
  camera.lookAt(0, 0, 0);
  const images: Partial<Record<Weapon, string>> = {};
  try {
    for (const weapon of ALL_WEAPONS) {
      const scene = new THREE.Scene();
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
