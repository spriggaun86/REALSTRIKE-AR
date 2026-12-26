import * as THREE from "three";
import { setupGunLighting } from "./gunfx";
import { loadGun } from "./weapons";

async function main() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(1400, 900);
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x6d747b);
  setupGunLighting(renderer, scene);
  const light = new THREE.DirectionalLight(0xffffff, 2);
  light.position.set(3, 4, 2);
  scene.add(light, new THREE.HemisphereLight(0xffffff, 0x334455, 1));
  const names = ["pistol", "machinegun", "sniper"] as const;
  for (let i = 0; i < names.length; i++) {
    const side = await loadGun(names[i], 1.6);
    side.position.set(0, 0.75 - i * 0.75, 0.9);
    scene.add(side);
    const held = await loadGun(names[i], 0.9);
    held.position.set(0, 0.75 - i * 0.75, -1.1);
    held.rotation.y = 0.7;
    scene.add(held);
    const parts: string[] = [];
    side.traverse(o => { if (o.name) parts.push(o.name); });
    console.log(names[i] + " PARTS " + parts.slice(0, 30).join(" "));
  }
  const camera = new THREE.OrthographicCamera(-2, 2, 1.29, -1.29, 0.1, 20);
  camera.position.set(6, 0, 0);
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
  document.title = "ready";
}
main().catch(error => { console.log(String(error)); document.title = "failed"; });
