import * as THREE from "three";

/**
 * A hard-surface attack quadcopter built in code: carbon arms, motors, spinning
 * two-blade props, a camera gimbal, landing skids and navigation lights.
 * Roughly 1.1 units across, facing +Z like the enemy rig expects.
 */
type Parts = { geometry: Record<string, THREE.BufferGeometry>; material: Record<string, THREE.Material> };
let parts: Parts | null = null;

function createParts(): Parts {
  const standard = (color: number, metalness: number, roughness: number, emissive = 0) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity: emissive ? 2.2 : 0 });
  const hull = new THREE.SphereGeometry(0.17, 24, 16);
  hull.scale(1, 0.5, 1.45);
  return {
    geometry: {
      hull,
      deck: new THREE.BoxGeometry(0.17, 0.05, 0.3),
      arm: new THREE.CylinderGeometry(0.017, 0.024, 0.42, 10),
      motor: new THREE.CylinderGeometry(0.045, 0.052, 0.075, 18),
      cap: new THREE.CylinderGeometry(0.012, 0.012, 0.035, 8),
      blade: new THREE.BoxGeometry(0.34, 0.004, 0.028),
      blur: new THREE.CircleGeometry(0.18, 28),
      gimbal: new THREE.SphereGeometry(0.07, 18, 14),
      lens: new THREE.CylinderGeometry(0.028, 0.034, 0.045, 18),
      strut: new THREE.CylinderGeometry(0.009, 0.009, 0.16, 8),
      skid: new THREE.CylinderGeometry(0.012, 0.012, 0.36, 8),
      light: new THREE.SphereGeometry(0.018, 10, 8),
      antenna: new THREE.CylinderGeometry(0.004, 0.004, 0.14, 6)
    },
    material: {
      shell: standard(0x4a5150, 0.65, 0.45),
      carbon: standard(0x14171a, 0.5, 0.38),
      metal: standard(0x9aa3a8, 0.95, 0.28),
      glass: standard(0x1a0505, 0.3, 0.06, 0x7a0d08),
      red: standard(0x330000, 0, 0.4, 0xff2a1a),
      green: standard(0x002a10, 0, 0.4, 0x22ff77),
      blur: new THREE.MeshBasicMaterial({ color: 0x9fb0b8, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })
    }
  };
}

export function buildDrone() {
  const { geometry, material } = (parts ??= createParts());
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.name = "drone-body";
  root.add(body);
  const add = (shape: string, look: string, x: number, y: number, z: number, parent: THREE.Object3D = body) => {
    const mesh = new THREE.Mesh(geometry[shape], material[look]);
    mesh.position.set(x, y, z);
    mesh.userData.shared = true; // cached across drones; never disposed per wave
    parent.add(mesh);
    return mesh;
  };

  add("hull", "shell", 0, 0, 0);
  add("deck", "carbon", 0, 0.08, -0.03);
  add("antenna", "carbon", -0.05, 0.16, -0.17).rotation.x = -0.35;
  add("antenna", "carbon", 0.05, 0.16, -0.17).rotation.x = -0.35;

  const rotorTracks: THREE.KeyframeTrack[] = [];
  [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(([sx, sz], index) => {
    const x = sx * 0.33;
    const z = sz * 0.31;
    const arm = add("arm", "carbon", x / 2, 0.01, z / 2);
    arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x, 0, z).normalize());
    add("motor", "metal", x, 0.035, z);
    add("cap", "carbon", x, 0.088, z);
    add("light", sz > 0 ? "red" : "green", x, -0.012, z);
    const rotor = new THREE.Group();
    rotor.name = "rotor-" + index;
    rotor.position.set(x, 0.098, z);
    body.add(rotor);
    add("blade", "carbon", 0, 0, 0, rotor);
    add("blur", "blur", 0, -0.002, 0, rotor).rotation.x = -Math.PI / 2;
    // Alternate spin direction, as a real quadcopter does.
    const spin = index === 0 || index === 3 ? 1 : -1;
    const times: number[] = [];
    const values: number[] = [];
    for (let step = 0; step <= 4; step++) {
      times.push(step * 0.0325);
      values.push(...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spin * step * Math.PI / 2).toArray());
    }
    rotorTracks.push(new THREE.QuaternionKeyframeTrack(`${rotor.name}.quaternion`, times, values));
  });

  add("gimbal", "carbon", 0, -0.11, 0.14);
  add("lens", "glass", 0, -0.11, 0.21).rotation.x = Math.PI / 2;
  for (const side of [-1, 1]) {
    add("strut", "carbon", side * 0.11, -0.12, -0.02).rotation.z = side * 0.3;
    add("skid", "carbon", side * 0.135, -0.2, 0).rotation.x = Math.PI / 2;
  }

  const tilt = (name: string, duration: number, angles: [number, number][]) => new THREE.AnimationClip(name, duration, [
    new THREE.QuaternionKeyframeTrack("drone-body.quaternion",
      angles.map((_, i) => duration * i / (angles.length - 1)),
      angles.flatMap(([pitch, roll]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, 0, roll)).toArray()))
  ]);
  return {
    root,
    rotors: new THREE.AnimationClip("rotors", 0.13, rotorTracks),
    idle: tilt("idle", 2.4, [[0.03, 0.04], [-0.03, -0.02], [0.02, -0.05], [0.03, 0.04]]),
    attack: tilt("attack", 0.6, [[0, 0], [0.45, 0], [0.38, 0.08], [0, 0]]),
    hit: tilt("hit", 0.35, [[0, 0], [-0.4, 0.5], [0.2, -0.35], [0, 0]])
  };
}
