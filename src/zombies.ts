import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { buildDrone } from "./droneModel";
import { rot } from "./zombieSkin";

// CC0 rigged zombie characters plus MIT locomotion clips from models.codelove.in.
// The prebuild asset script packages these locally so the APK does not depend on a
// third-party CDN at match time.
const ZOMBIE_ASSET = "./models/zombies/";
const loaded: GLTF[] = [];
const importedDrones: GLTF[] = [];
let loading: Promise<void> | null = null;

export function loadZombies() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // The zombie GLBs already contain authored Idle, Walk, Punch, ReceiveHit
  // and Defeat clips. Keep those clips: replacing them with generic gestures
  // removed the actual combat and death animations from the shipped models.
  return (loading ??= Promise.all([
    loader.loadAsync(ZOMBIE_ASSET + "zombie-male.glb"),
    loader.loadAsync(ZOMBIE_ASSET + "zombie-female.glb")
  ]).then(([male, female]) => {
    loaded.splice(0, loaded.length, male, female);
  }).catch(error => {
    // Never convert a missing combat-critical character pack into a successful
    // load: the match UI must report the failure rather than silently ship an
    // empty wave or an incomplete build.
    loading = null;
    console.error("[realstrike] rigged zombie assets failed to load", error);
    throw error;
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
  // No two in a horde are quite the same height, pace or state of decay.
  const stature = 0.93 + ((index * 37) % 15) / 100;
  const modelScale = 2.05 * stature / Math.max(sourceSize.y, 0.001);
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
    object.material = Array.isArray(object.material)
      ? object.material.map(material => rot(material, object.geometry, index % 4))
      : rot(object.material, object.geometry, index % 4);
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
  mixer.timeScale = 0.95 + ((index * 53) % 16) / 100;
  const findClip = (pattern: RegExp) => gltf.animations.find(animation => pattern.test(animation.name));
  const idleClip = findClip(/idle|stand/i);
  const walkClip = findClip(/walk|move|shamble/i);
  const runClip = findClip(/run/i);
  const attackClip = findClip(/attack|bite|slash|combat|punch/i);
  const hitClip = findClip(/receive.?hit|hit.?react|damage/i);
  const deathClip = findClip(/defeat|death|die/i);
  const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
  const walkAction = walkClip ? mixer.clipAction(walkClip) : null;
  const runAction = runClip ? mixer.clipAction(runClip) : walkAction;
  const attackAction = attackClip ? mixer.clipAction(attackClip) : walkAction;
  const hitAction = hitClip ? mixer.clipAction(hitClip) : null;
  const deathAction = deathClip ? mixer.clipAction(deathClip) : null;
  const initialAction = idleAction ?? walkAction ?? runAction ?? attackAction;
  if (initialAction) initialAction.startAt(-index * 0.4).play();
  group.userData.mixer = mixer;
  group.userData.enemyActions = { idle: idleAction, walk: walkAction, run: runAction, attack: attackAction, hit: hitAction, death: deathAction };
  group.userData.activeEnemyAction = initialAction;
  group.userData.enemyMotion = "idle";
  return true;
}

/** Load both realistic Mint drone meshes locally; no match-time CDN is used. */
let droneLoading: Promise<void> | null = null;
export function loadDrone() {
  if (!droneLoading) {
    const loader = new GLTFLoader();
    droneLoading = Promise.all([
      loader.loadAsync("./models/drones/quadcopter-drone.glb"),
      loader.loadAsync("./models/drones/military-surveillance-drone.glb")
    ]).then(models => {
      importedDrones.splice(0, importedDrones.length, ...models);
    }).catch(error => {
      droneLoading = null;
      console.error("[realstrike] realistic drone models failed to load", error);
      throw error;
    });
  }
  return droneLoading;
}

/** Adds a varied attack drone: code-built animated quad or either textured Mint model. */
export function addDrone(group: THREE.Group): boolean {
  const useImported = importedDrones.length === 2 && group.id % 3 !== 0;
  if (!useImported) {
    const { root: model, rotors, idle, attack, hit: hitReact } = buildDrone();
    model.position.y = 1.25;
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      object.userData.target = group;
      object.raycast = () => {};
    });
    group.add(model);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 1.25;
    hit.userData = { target: group, hitZone: "body" };
    group.add(hit);
    const mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(rotors).play();
    const idleAction = mixer.clipAction(idle);
    idleAction.play();
    group.userData.mixer = mixer;
    group.userData.droneActions = { idle: idleAction, attack: mixer.clipAction(attack), hit: mixer.clipAction(hitReact) };
    group.userData.activeDroneAction = idleAction;
    group.userData.droneMotion = "idle";
    group.userData.attackDuration = attack.duration;
    return true;
  }

  const source = importedDrones[group.id % importedDrones.length];
  const model = cloneSkinned(source.scene) as THREE.Group;
  const bounds = new THREE.Box3().setFromObject(source.scene);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const visual = new THREE.Group();
  visual.name = "drone-visual";
  model.scale.setScalar(1.05 / Math.max(size.x, size.y, size.z, 0.001));
  model.position.copy(center).multiplyScalar(-model.scale.x);
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.userData.target = group;
    object.raycast = () => {};
    object.frustumCulled = false;
    object.castShadow = true;
    object.receiveShadow = true;
  });
  visual.add(model);
  const root = new THREE.Group();
  root.position.y = 1.25;
  root.add(visual);
  group.add(root);

  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 8), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 1.25;
  hit.userData = { target: group, hitZone: "body" };
  group.add(hit);

  // The Mint assets are static GLBs, so give their root a lightweight hover,
  // attack lunge and hit-reaction animation at runtime.
  const mixer = new THREE.AnimationMixer(visual);
  const idle = new THREE.AnimationClip("idle", 2.4, [
    new THREE.VectorKeyframeTrack(".position", [0, 1.2, 2.4], [0, 0, 0, 0, 0.07, 0, 0, 0, 0])
  ]);
  const attack = new THREE.AnimationClip("attack", 0.6, [
    new THREE.QuaternionKeyframeTrack(".quaternion", [0, 0.3, 0.6], [
      0, 0, 0, 1,
      ...new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, 0, 0)).toArray(),
      0, 0, 0, 1
    ])
  ]);
  const hitReact = new THREE.AnimationClip("hit", 0.35, [
    new THREE.QuaternionKeyframeTrack(".quaternion", [0, 0.16, 0.35], [
      0, 0, 0, 1,
      ...new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.25, 0, 0.45)).toArray(),
      0, 0, 0, 1
    ])
  ]);
  const idleAction = mixer.clipAction(idle);
  idleAction.play();
  group.userData.mixer = mixer;
  group.userData.droneActions = { idle: idleAction, attack: mixer.clipAction(attack), hit: mixer.clipAction(hitReact) };
  group.userData.activeDroneAction = idleAction;
  group.userData.droneMotion = "idle";
  group.userData.attackDuration = attack.duration;
  return true;
}

/** Blend the drone's hover, strike and hit-reaction clips. */
export function setDroneMotion(group: THREE.Group, motion: "idle" | "attack" | "hit") {
  const actions = group.userData.droneActions as Partial<Record<"idle" | "attack" | "hit", THREE.AnimationAction | null>> | undefined;
  if (!actions) return;
  const next = actions[motion] ?? actions.idle;
  const current = group.userData.activeDroneAction as THREE.AnimationAction | null | undefined;
  if (!next) return;
  if (next === current && motion === "idle") return;
  current?.fadeOut(0.1);
  next.reset();
  if (motion === "attack" || motion === "hit") {
    next.setLoop(THREE.LoopOnce, 1);
    next.clampWhenFinished = true;
  } else {
    next.setLoop(THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = false;
  }
  next.fadeIn(0.1).play();
  group.userData.activeDroneAction = next;
  group.userData.droneMotion = motion;
}


export type ZombieMotion = "idle" | "walk" | "run" | "attack" | "hit" | "death";

/** Blend the zombie's authored locomotion and combat clips. Death clips play once and hold their final pose. */
export function setZombieMotion(group: THREE.Group, motion: ZombieMotion) {
  const actions = group.userData.enemyActions as Partial<Record<ZombieMotion, THREE.AnimationAction | null>> | undefined;
  if (!actions) return;
  const next = actions[motion] ?? (motion === "death" ? null : actions.idle ?? actions.walk ?? actions.attack);
  const current = group.userData.activeEnemyAction as THREE.AnimationAction | null | undefined;
  if (!next) return;
  // Some supplied zombie rigs have no authored run clip. In that case the
  // walk clip is reused at a faster playback rate instead of foot-sliding.
  const playbackRate = motion === "run" ? 1.38 : 1;
  if (next === current) {
    next.timeScale = playbackRate;
    group.userData.enemyMotion = motion;
    return;
  }
  current?.fadeOut(0.12);
  next.reset();
  next.timeScale = playbackRate;
  if (motion === "death" || motion === "attack") {
    next.setLoop(THREE.LoopOnce, 1);
    next.clampWhenFinished = true;
    if (motion === "death") group.userData.deathDuration = next.getClip().duration;
    if (motion === "attack") group.userData.attackDuration = next.getClip().duration;
  } else {
    next.setLoop(THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = false;
  }
  next.fadeIn(0.12).play();
  group.userData.activeEnemyAction = next;
  group.userData.enemyMotion = motion;
}
