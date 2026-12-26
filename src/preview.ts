import * as THREE from "three";
import { addDrone, addZombie, loadDrone, loadZombies, setZombieMotion } from "./zombies";
import { setupGunLighting } from "./gunfx";

async function main() {
  await Promise.all([loadZombies(), loadDrone()]);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(1400, 900);
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8a9096);
  setupGunLighting(renderer, scene);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x344455, 2));
  const light = new THREE.DirectionalLight(0xffffff, 1.5);
  light.position.set(-3, 6, 4);
  scene.add(light);
  const info: string[] = [];
  const motions = ["walk", "run", "attack", "idle"] as const;
  const mixers: THREE.AnimationMixer[] = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group();
    addZombie(g, i);
    setZombieMotion(g, motions[i]);
    g.position.set((i - 1.5) * 1.6, 0, 0);
    g.rotation.y = Math.PI;
    scene.add(g);
    mixers.push(g.userData.mixer);
  }
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    addDrone(g, i);
    g.position.set((i - 1) * 2, 1.7, 0);
    g.rotation.y = 0.5;
    g.traverse(o => { if (o.name) info.push(i + ":" + o.name); });
    scene.add(g);
    mixers.push(g.userData.mixer);
  }
  mixers.forEach(m => m.update(0.45));
  const camera = new THREE.PerspectiveCamera(42, 1400 / 900, 0.1, 50);
  camera.position.set(0, 4.6, 6.6);
  camera.lookAt(0, 1.4, 0);
  renderer.render(scene, camera);
  console.log("NODES " + info.slice(0, 80).join(" "));
  document.title = "ready";
}
main().catch(error => { console.log(String(error)); document.title = "failed"; });
