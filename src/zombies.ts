import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

// Zombie and drone models by vinish.dev (CC BY 4.0). The prebuild script bundles
// them locally, so no third-party CDN is needed at match time.
const ZOMBIE_ASSET = "./models/zombies/";
const loaded: GLTF[] = [];
const importedDrones: GLTF[] = [];
let loading: Promise<void> | null = null;

export function loadZombies() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (loading ??= Promise.all(["walker", "runner", "soldier", "woman"].map(name =>
    loader.loadAsync(ZOMBIE_ASSET + "zombie-" + name + ".glb")
  )).then(models => {
    loaded.splice(0, loaded.length, ...models);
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
  const attackClip = (index % 3 === 1 ? findClip(/bite/i) : undefined) ?? findClip(/attack|slash|combat|punch/i);
  const hitClip = findClip(/hit$|receive.?hit|hit.?react|damage/i);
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

/** Three drone types: the rotor-animated combat drone and two textured Mint airframes. */
let droneLoading: Promise<void> | null = null;
export function loadDrone() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (droneLoading ??= Promise.all(["combat-drone", "quadcopter-drone", "military-surveillance-drone"]
    .map(name => loader.loadAsync("./models/drones/" + name + ".glb"))
  ).then(models => {
    importedDrones.splice(0, importedDrones.length, ...models);
  }).catch(error => {
    droneLoading = null;
    console.error("[realstrike] drone models failed to load", error);
    throw error;
  }));
}

/** The outer end of the airframe in each quadrant, at its highest points: the propeller hubs. */
function propCentres(airframe: THREE.Object3D): THREE.Vector3[] {
  airframe.updateMatrixWorld(true);
  const points: THREE.Vector3[] = [];
  airframe.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const position = object.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++) points.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld));
  });
  return [[1, 1], [-1, 1], [1, -1], [-1, -1]].flatMap(([sx, sz]) => {
    const quadrant = points.filter(p => p.x * sx > 0.12 && p.z * sz > 0.05);
    if (!quadrant.length) return [];
    const top = Math.max(...quadrant.map(p => p.y));
    const blades = new THREE.Box3().setFromPoints(quadrant.filter(p => p.y > top - 0.025));
    return [blades.getCenter(new THREE.Vector3()).setY(top + 0.004)];
  });
}

let blurParts: THREE.Mesh[] | null = null;
function propBlur() {
  if (blurParts) return blurParts;
  const make = (geometry: THREE.BufferGeometry, opacity: number) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0x14171a, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.raycast = () => {};
    mesh.userData.shared = true;
    return mesh;
  };
  return (blurParts = [make(new THREE.CircleGeometry(0.15, 28), 0.14), make(new THREE.PlaneGeometry(0.3, 0.018), 0.55)]);
}

/** Adds an attack drone. Returns false until the models are ready. */
export function addDrone(group: THREE.Group, variant = group.id): boolean {
  const source = importedDrones[variant % Math.max(importedDrones.length, 1)];
  if (!source) return false;
  const model = source.scene.clone(true);
  const bounds = new THREE.Box3().setFromObject(source.scene);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 1.1 / Math.max(size.x, size.y, size.z, 0.001);
  model.scale.multiplyScalar(scale);
  model.position.sub(bounds.getCenter(new THREE.Vector3()).multiplyScalar(scale));
  const rotors: THREE.Object3D[] = [];
  model.traverse(object => {
    if (/^rotor/i.test(object.name) && !/^rotor/i.test(object.parent?.name ?? "")) rotors.push(object);
    if (!(object instanceof THREE.Mesh)) return;
    object.userData.target = group;
    object.userData.shared = true; // geometry and materials belong to the cached model
    object.raycast = () => {};
    object.frustumCulled = false;
  });
  const visual = new THREE.Group();
  visual.name = "drone-visual";
  const airframe = new THREE.Group();
  airframe.add(model);
  // The surveillance plane is modelled nose along +X; enemies face +Z.
  if (variant % importedDrones.length === 2) airframe.rotation.y = -Math.PI / 2;
  // The quadcopter is one static mesh, so lay spinning prop blur over its blades.
  if (variant % importedDrones.length === 1) {
    for (const centre of propCentres(airframe)) {
      const rotor = new THREE.Group();
      rotor.name = "rotor-blur";
      rotor.position.copy(centre);
      for (const part of propBlur()) rotor.add(part.clone());
      airframe.add(rotor);
      rotors.push(rotor);
    }
  }
  visual.add(airframe);
  const root = new THREE.Group();
  root.position.y = 1.25;
  root.add(visual);
  group.add(root);

  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 8), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 1.25;
  hit.userData = { target: group, hitZone: "body" };
  group.add(hit);

  const mixer = new THREE.AnimationMixer(visual);
  // Spin each rotor about its own vertical axis, alternating direction.
  const tracks = rotors.map((rotor, index) => {
    rotor.name = "spin-" + index;
    const times = [0, 1, 2, 3, 4].map(step => step * 0.035);
    const values = times.flatMap((_, step) => rotor.quaternion.clone()
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (index % 2 ? -1 : 1) * step * Math.PI / 2))
      .toArray());
    return new THREE.QuaternionKeyframeTrack(rotor.name + ".quaternion", times, values);
  });
  if (tracks.length) mixer.clipAction(new THREE.AnimationClip("rotors", 0.14, tracks)).play();

  const tilt = (name: string, duration: number, angles: [number, number][]) => new THREE.AnimationClip(name, duration, [
    new THREE.QuaternionKeyframeTrack(".quaternion",
      angles.map((_, i) => duration * i / (angles.length - 1)),
      angles.flatMap(([pitch, roll]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, 0, roll)).toArray()))
  ]);
  const idleAction = mixer.clipAction(tilt("idle", 2.4, [[0.04, 0.05], [-0.04, -0.02], [0.02, -0.06], [0.04, 0.05]]));
  const attack = tilt("attack", 0.6, [[0, 0], [0.45, 0], [0.35, 0.1], [0, 0]]);
  idleAction.play();
  group.userData.mixer = mixer;
  group.userData.droneActions = { idle: idleAction, attack: mixer.clipAction(attack), hit: mixer.clipAction(tilt("hit", 0.35, [[0, 0], [-0.35, 0.5], [0.2, -0.3], [0, 0]])) };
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
