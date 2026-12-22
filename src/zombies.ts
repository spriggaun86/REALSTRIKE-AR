import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";

// Primary infected character: CC0 "Infected Runner, Jointed" from 3DAssets.dev.
// Its three GLTF clips are used for idle/locomotion reactions. If the CDN is
// unavailable, the local KayKit skeletons remain a fallback, not the preferred zombie.
const INFECTED_RUNNER_URL = "https://cdn.3dassets.dev/assets/32707/v1/model.glb";
const FILES = ["Skeleton_Minion", "Skeleton_Warrior", "Skeleton_Rogue", "Skeleton_Mage"];
const loaded: GLTF[] = [];
let infectedRunner: GLTF | null = null;
let loading: Promise<void> | null = null;

export function loadZombies() {
  const loader = new GLTFLoader();
  return (loading ??= loader.loadAsync(INFECTED_RUNNER_URL)
    .then(model => {
      infectedRunner = model;
      loaded.push(model);
    })
    .catch(async remoteError => {
      console.warn("[realstrike] remote infected model unavailable; using local fallback", remoteError);
      const models = await Promise.all(FILES.map(name => loader.loadAsync(`./models/${name}.glb`)));
      loaded.push(...models);
    })
    .catch(error => {
      loading = null;
      console.error("[realstrike] enemy models failed to load", error);
    }));
}

/** Adds an animated enemy with simple invisible hit boxes. Returns false until the models are ready. */
export function addZombie(group: THREE.Group, index: number): boolean {
  const gltf = loaded[index % loaded.length];
  if (!gltf) return false;
  const model = clone(gltf.scene);
  const sourceBounds = new THREE.Box3().setFromObject(gltf.scene);
  const sourceSize = sourceBounds.getSize(new THREE.Vector3());
  const sourceCenter = sourceBounds.getCenter(new THREE.Vector3());
  // Normalize by height and ground the model. Scaling alone left some imported
  // skeletons offset from their root, making them look compressed or half-buried.
  const modelScale = 2.05 / Math.max(sourceSize.y, 0.001);
  model.scale.setScalar(modelScale);
  if (gltf === infectedRunner) model.rotation.y = Math.PI;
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
  const walkClip = gltf.animations.find(animation => /walk|run|move|shamble|arm.?swing/i.test(animation.name));
  const attackClip = gltf.animations.find(animation => /attack|bite|slash|combat|head.?turn/i.test(animation.name));
  const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
  const walkAction = walkClip ? mixer.clipAction(walkClip) : null;
  const attackAction = attackClip ? mixer.clipAction(attackClip) : null;
  const initialAction = idleAction ?? walkAction ?? attackAction;
  if (initialAction) initialAction.startAt(-index * 0.4).play();
  group.userData.mixer = mixer;
  group.userData.enemyActions = { idle: idleAction, walk: walkAction, attack: attackAction };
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
  const model = clone(drone.scene);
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


export type ZombieMotion = "idle" | "walk" | "attack";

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
