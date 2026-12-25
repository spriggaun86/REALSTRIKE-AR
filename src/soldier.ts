import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

type SoldierRig = {
  mixer: THREE.AnimationMixer;
  idle: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  run: THREE.AnimationAction | null;
  active: THREE.AnimationAction | null;
};

let soldierSource: Promise<Awaited<ReturnType<GLTFLoader["loadAsync"]>>> | null = null;

function loadSoldierSource() {
  if (!soldierSource) {
    soldierSource = new GLTFLoader().loadAsync("./models/characters/military-male-01.glb");
    soldierSource.catch(() => { soldierSource = null; });
  }
  return soldierSource;
}

/**
 * Create a remote operator using the textured, rigged military character.
 * The root is returned immediately for network movement; the actual model is
 * attached only after its bundled GLB is ready. There is deliberately no
 * primitive/capsule fallback if the authored character cannot load.
 */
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

  void loadSoldierSource().then(gltf => {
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
    console.error("[realstrike] detailed remote soldier model failed to load", error);
  });

  return avatar;
}

/** Blend the authored idle, walk and run clips while the GPS position changes. */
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
