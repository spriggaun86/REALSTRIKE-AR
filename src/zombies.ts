import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

// CC0 rigged zombie characters plus MIT locomotion clips from models.codelove.in.
// The prebuild asset script packages these locally so the APK does not depend on a
// third-party CDN at match time.
const ZOMBIE_ASSET = "./models/zombies/";
const loaded: GLTF[] = [];
let loading: Promise<void> | null = null;

async function loadClip(loader: GLTFLoader, file: string, name: string) {
  const gltf = await loader.loadAsync(ZOMBIE_ASSET + file);
  const clip = gltf.animations[0];
  if (!clip) throw new Error(`Missing ${name} animation in ${file}`);
  const copy = clip.clone();
  copy.name = name;
  return copy;
}

export function loadZombies() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (loading ??= Promise.all([
    loader.loadAsync(ZOMBIE_ASSET + "zombie-male.glb"),
    loader.loadAsync(ZOMBIE_ASSET + "zombie-female.glb"),
    loadClip(loader, "m_idle_neutral_01.glb", "idle"),
    loadClip(loader, "m_walk_neutral_01.glb", "walk"),
    loadClip(loader, "m_run_neutral_01.glb", "run"),
    loadClip(loader, "m_gestic_talk_neutral_01.glb", "attack"),
    loadClip(loader, "f_idle_neutral_01.glb", "idle"),
    loadClip(loader, "f_walk_neutral_01.glb", "walk"),
    loadClip(loader, "f_run_neutral_01.glb", "run"),
    loadClip(loader, "f_gestic_talk_neutral_01.glb", "attack")
  ] as const).then(([male, female, mIdle, mWalk, mRun, mAttack, fIdle, fWalk, fRun, fAttack]) => {
    male.animations = [mIdle, mWalk, mRun, mAttack];
    female.animations = [fIdle, fWalk, fRun, fAttack];
    loaded.push(male, female);
  }).catch(error => {
    loading = null;
    console.error("[realstrike] rigged zombie assets failed to load", error);
  }));
}

/** Adds an animated enemy with simple invisible hit boxes. Returns false until the models are ready. */
export function addZombie(group: THREE.Group, index: number): boolean {
  const gltf = loaded[index % loaded.length];
  if (!gltf) return false;
  const model = cloneSkinned(gltf.scene) as THREE.Group;
  const sourceBounds = new THREE.Box3().setFromObject(gltf.scene);
  const sourceSize = sourceBounds.getSize(new THREE.Vector3());
  const sourceCenter = sourceBounds.getCenter(new THREE.Vector3());
  // Normalize by height and ground the model. Scaling alone left some imported
  // skeletons offset from their root, making them look compressed or half-buried.
  const modelScale = 2.05 / Math.max(sourceSize.y, 0.001);
  model.scale.setScalar(modelScale);
  model.rotation.y = Math.PI;
  model.position.set(
    -sourceCenter.x * modelScale,
    -sourceBounds.min.y * modelScale,
    -sourceCenter.z * modelScale
  );
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.userData.target = group;
    object.userData.shared = true; // geometry belongs to the cached model
    object.raycast = () => {};
    object.frustumCulled = false;
  });
  group.add(model);

  const hidden = new THREE.MeshBasicMaterial({ visible: false });
  const hitBox = (w: number, h: number, y: number, hitZone: "head" | "body") => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.6), hidden);
    box.position.y = y;
    box.userData = { target: group, hitZone };
    group.add(box);
  };
  hitBox(0.9, 1.15, 0.6, "body");
  hitBox(0.75, 0.9, 1.65, "head");

  const mixer = new THREE.AnimationMixer(model);
  const idleClip = gltf.animations.find(animation => /idle|stand/i.test(animation.name));
  const walkClip = gltf.animations.find(animation => /walk|move|shamble/i.test(animation.name));
  const runClip = gltf.animations.find(animation => /run/i.test(animation.name));
  const attackClip = gltf.animations.find(animation => /attack|bite|slash|combat|punch|gestic/i.test(animation.name));
  const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
  const walkAction = walkClip ? mixer.clipAction(walkClip) : null;
  const runAction = runClip ? mixer.clipAction(runClip) : walkAction;
  const attackAction = attackClip ? mixer.clipAction(attackClip) : runAction;
  const initialAction = idleAction ?? walkAction ?? runAction ?? attackAction;
  if (initialAction) initialAction.startAt(-index * 0.4).play();
  group.userData.mixer = mixer;
  group.userData.enemyActions = { idle: idleAction, walk: walkAction, run: runAction, attack: attackAction };
  group.userData.activeEnemyAction = initialAction;
  group.userData.enemyMotion = "idle";
  return true;
}

let drone: GLTF | null = null;
export function loadDrone() {
  return new GLTFLoader().loadAsync("./models/drone.glb").then(gltf => { drone = gltf; })
    .catch(error => console.error("[realstrike] drone model failed to load", error));
}

/** Adds the animated attack drone. Returns false until the model is ready. */
export function addDrone(group: THREE.Group): boolean {
  if (!drone) return false;
  const model = cloneSkinned(drone.scene) as THREE.Group;
  const bounds = new THREE.Box3().setFromObject(drone.scene);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 1.1 / Math.max(size.x, size.y, size.z);
  model.scale.setScalar(scale);
  model.position.copy(bounds.getCenter(new THREE.Vector3()).multiplyScalar(-scale));
  model.position.y += 1.25;
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.userData.target = group;
    object.userData.shared = true;
    object.raycast = () => {};
    object.frustumCulled = false;
  });
  group.add(model);
  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 8), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 1.25;
  hit.userData = { target: group, hitZone: "body" };
  group.add(hit);
  const mixer = new THREE.AnimationMixer(model);
  const clip = drone.animations.find(animation => animation.name.endsWith("Idle")) ?? drone.animations[0];
  if (clip) mixer.clipAction(clip).play();
  group.userData.mixer = mixer;
  return true;
}


export type ZombieMotion = "idle" | "walk" | "run" | "attack";

/** Blend imported enemy animation clips when the model provides them. */
export function setZombieMotion(group: THREE.Group, motion: ZombieMotion) {
  const actions = group.userData.enemyActions as Partial<Record<ZombieMotion, THREE.AnimationAction | null>> | undefined;
  if (!actions) return;
  const next = actions[motion] ?? actions.idle ?? actions.walk ?? actions.attack;
  const current = group.userData.activeEnemyAction as THREE.AnimationAction | null | undefined;
  if (!next || next === current) return;
  current?.fadeOut(0.16);
  next.reset().fadeIn(0.16).play();
  group.userData.activeEnemyAction = next;
  group.userData.enemyMotion = motion;
}
