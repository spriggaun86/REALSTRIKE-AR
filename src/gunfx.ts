import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/** Studio reflections and filmic tone mapping, so metal reads as metal. */
export function setupGunLighting(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.75;
  room.dispose();
  pmrem.dispose();
}

// The bundled gun models are flat "unlit" colours; these are lit replacements by material name.
const FINISHES: Record<string, THREE.MeshStandardMaterialParameters> = {
  dark: { color: 0x3a4048, metalness: 0.8, roughness: 0.32 },
  greyDark: { color: 0x59636d, metalness: 0.9, roughness: 0.3 },
  grey: { color: 0x9aa6b0, metalness: 0.95, roughness: 0.24 },
  _defaultMat: { color: 0x8a9096, metalness: 0.9, roughness: 0.3 },
  wood: { color: 0x5a321b, metalness: 0.05, roughness: 0.52 },
  sand: { color: 0x9a8058, metalness: 0.35, roughness: 0.55 },
  green: { color: 0x33503a, metalness: 0.45, roughness: 0.5 },
  glass: { color: 0x6fd8ff, metalness: 1, roughness: 0.04 }
};
const finished = new Map<string, THREE.MeshStandardMaterial>();

function finish(material: THREE.Material) {
  let result = finished.get(material.name);
  if (!result) {
    const look = FINISHES[material.name];
    if (!look) return material;
    result = new THREE.MeshStandardMaterial({ ...look, flatShading: true });
    result.name = material.name;
    finished.set(material.name, result);
  }
  return result;
}

export function finishGun(model: THREE.Object3D) {
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.material = Array.isArray(object.material) ? object.material.map(finish) : finish(object.material);
    object.userData.shared = true; // geometry and finishes are cached
  });
}

let glow: THREE.Texture | null = null;
function glowTexture() {
  if (glow) return glow;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.3, "rgba(255,196,90,0.9)");
  gradient.addColorStop(1, "rgba(255,90,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return (glow = new THREE.CanvasTexture(canvas));
}

function animate(ms: number, step: (progress: number, seconds: number) => void, done: () => void) {
  const start = performance.now();
  let last = start;
  const tick = (time: number) => {
    const progress = Math.min(1, Math.max(0, (time - start) / ms));
    step(progress, Math.max(0, (time - last) / 1000));
    last = time;
    if (progress < 1) requestAnimationFrame(tick); else done();
  };
  requestAnimationFrame(tick);
}

function flare(scene: THREE.Scene, position: THREE.Vector3, size: number, ms: number) {
  const material = new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, rotation: Math.random() * Math.PI });
  const sprite = new THREE.Sprite(material);
  sprite.position.copy(position);
  animate(ms, p => { sprite.scale.setScalar(size * (1 + p)); material.opacity = 1 - p; }, () => { scene.remove(sprite); material.dispose(); });
  scene.add(sprite);
}

/** World position of the front of the held gun. */
export function muzzlePosition(view: THREE.Object3D, camera: THREE.Camera) {
  const gun = view.getObjectByName("held-gun");
  if (!gun) return view.getWorldPosition(new THREE.Vector3());
  const bounds = new THREE.Box3().setFromObject(gun);
  const size = bounds.getSize(new THREE.Vector3());
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const reach = (Math.abs(forward.x) * size.x + Math.abs(forward.y) * size.y + Math.abs(forward.z) * size.z) / 2;
  return bounds.getCenter(new THREE.Vector3()).addScaledVector(forward, reach);
}

export const TRACER = { own: 0xffc266, squad: 0x5dffb0, enemy: 0xff3b30 };

/** A tracer round: hot white core inside a coloured glow, flying from muzzle to impact. */
export function tracer(scene: THREE.Scene, from: THREE.Vector3, to: THREE.Vector3, color: number) {
  const path = to.clone().sub(from);
  const length = path.length();
  if (length < 0.05) return;
  const direction = path.normalize();
  const streak = Math.min(2.4, length);
  const layers = [{ radius: 0.006, color: 0xffffff, opacity: 1 }, { radius: 0.022, color, opacity: 0.6 }].map(layer => {
    const geometry = new THREE.CylinderGeometry(layer.radius, layer.radius * 0.35, streak, 8, 1, true);
    const material = new THREE.MeshBasicMaterial({ color: layer.color, transparent: true, opacity: layer.opacity, blending: THREE.AdditiveBlending, depthWrite: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    scene.add(mesh);
    return { mesh, geometry, material, opacity: layer.opacity };
  });
  const place = (p: number) => layers.forEach(({ mesh, material, opacity }) => {
    mesh.position.copy(from).addScaledVector(direction, streak / 2 + (length - streak) * p);
    material.opacity = opacity * (1 - p * 0.35);
  });
  place(0);
  animate(Math.min(220, 70 + length * 6), place, () => layers.forEach(({ mesh, geometry, material }) => {
    scene.remove(mesh); geometry.dispose(); material.dispose();
  }));
}

/** Muzzle flash, tracer, ejected casing and impact sparks for one shot. */
export function shotEffects(scene: THREE.Scene, camera: THREE.Camera, muzzle: THREE.Vector3, end: THREE.Vector3, hit: boolean) {
  flare(scene, muzzle, 0.13, 70);

  tracer(scene, muzzle, end, TRACER.own);

  const brassGeometry = new THREE.CylinderGeometry(0.007, 0.007, 0.03, 8);
  const brassMaterial = new THREE.MeshStandardMaterial({ color: 0xd6a84b, metalness: 1, roughness: 0.25 });
  const brass = new THREE.Mesh(brassGeometry, brassMaterial);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const forward = camera.getWorldDirection(new THREE.Vector3());
  brass.position.copy(muzzle).addScaledVector(forward, -0.22);
  const velocity = right.multiplyScalar(0.9 + Math.random() * 0.4);
  velocity.y += 0.9;
  scene.add(brass);
  animate(550, (_, dt) => { velocity.y -= 5 * dt; brass.position.addScaledVector(velocity, dt); brass.rotation.x += 18 * dt; brass.rotation.z += 11 * dt; },
    () => { scene.remove(brass); brassGeometry.dispose(); brassMaterial.dispose(); });

  if (!hit) return;
  flare(scene, end, 0.18, 130);
  const points = Array.from({ length: 14 }, () => end.clone());
  const speeds = points.map(() => new THREE.Vector3().randomDirection().multiplyScalar(0.8 + Math.random() * 1.8));
  const sparkGeometry = new THREE.BufferGeometry().setFromPoints(points);
  const sparkMaterial = new THREE.PointsMaterial({ color: 0xffd28a, size: 0.035, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const sparks = new THREE.Points(sparkGeometry, sparkMaterial);
  sparks.frustumCulled = false;
  scene.add(sparks);
  animate(280, (p, dt) => {
    const attribute = sparkGeometry.getAttribute("position") as THREE.BufferAttribute;
    speeds.forEach((speed, i) => {
      speed.y -= 6 * dt;
      attribute.setXYZ(i, attribute.getX(i) + speed.x * dt, attribute.getY(i) + speed.y * dt, attribute.getZ(i) + speed.z * dt);
    });
    attribute.needsUpdate = true;
    sparkMaterial.opacity = 1 - p;
  }, () => { scene.remove(sparks); sparkGeometry.dispose(); sparkMaterial.dispose(); });
}
