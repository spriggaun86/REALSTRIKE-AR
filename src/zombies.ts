import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";

// KayKit Skeletons (CC0), see public/models/LICENSE-KayKit.txt
const FILES = ["Skeleton_Minion", "Skeleton_Warrior", "Skeleton_Rogue", "Skeleton_Mage"];
const loaded: GLTF[] = [];
let loading: Promise<void> | null = null;

export function loadZombies() {
  const loader = new GLTFLoader();
  return (loading ??= Promise.all(FILES.map(name => loader.loadAsync(`./models/${name}.glb`)))
    .then(models => { loaded.push(...models); })
    .catch(error => { loading = null; console.error("[realstrike] enemy models failed to load", error); }));
}

/** Adds an animated enemy with simple invisible hit boxes. Returns false until the models are ready. */
export function addZombie(group: THREE.Group, index: number): boolean {
  const gltf = loaded[index % loaded.length];
  if (!gltf) return false;
  const model = clone(gltf.scene);
  const size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
  model.scale.setScalar(2.15 / size.y);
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
  const clip = THREE.AnimationClip.findByName(gltf.animations, "Idle") ?? gltf.animations[0];
  if (clip) mixer.clipAction(clip).startAt(-index * 0.4).play();
  group.userData.mixer = mixer;
  return true;
}
