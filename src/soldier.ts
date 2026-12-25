import * as THREE from "three";

/** Another player: a soldier with jointed legs, arms, helmet and rifle. Faces -Z. */
export function buildSoldier(playerId: string) {
  const avatar = new THREE.Group();
  const material = (color: number, roughness = 0.8, metalness = 0.05) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const uniform = material(0x34505e);
  const armor = material(0x1f2a31, 0.55, 0.3);
  const skin = material(0xb98c70, 0.9);
  const gear = material(0x14181b, 0.5, 0.6);
  const visor = new THREE.MeshStandardMaterial({ color: 0x55d8ff, emissive: 0x1588bb, emissiveIntensity: 1.3 });

  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, zone: "head" | "body" = "body") => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    mesh.userData = { remotePlayerId: playerId, hitZone: zone };
    parent.add(mesh);
    return mesh;
  };
  /** A limb segment running from one point to another. */
  const segment = (parent: THREE.Object3D, from: [number, number, number], to: [number, number, number], radius: number, mat: THREE.Material) => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const axis = b.clone().sub(a);
    const mesh = add(parent, new THREE.CapsuleGeometry(radius, axis.length(), 4, 10), mat, 0, 0, 0);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
  };

  add(avatar, new THREE.CylinderGeometry(0.27, 0.2, 0.62, 10), uniform, 0, 1.27, 0).scale.z = 0.65;
  add(avatar, new THREE.BoxGeometry(0.44, 0.42, 0.34), armor, 0, 1.34, 0);
  for (const x of [-0.13, 0, 0.13]) add(avatar, new THREE.BoxGeometry(0.1, 0.15, 0.07), gear, x, 1.18, -0.2);
  add(avatar, new THREE.BoxGeometry(0.34, 0.44, 0.16), gear, 0, 1.33, 0.24);
  add(avatar, new THREE.CylinderGeometry(0.21, 0.21, 0.12, 10), gear, 0, 0.93, 0).scale.z = 0.7;
  add(avatar, new THREE.CylinderGeometry(0.07, 0.08, 0.1, 8), skin, 0, 1.62, 0, "head");
  add(avatar, new THREE.SphereGeometry(0.15, 16, 12), skin, 0, 1.76, 0, "head");
  add(avatar, new THREE.SphereGeometry(0.19, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), armor, 0, 1.79, 0, "head");
  add(avatar, new THREE.BoxGeometry(0.24, 0.06, 0.05), visor, 0, 1.77, -0.15, "head");

  // Arms hold the rifle: right hand on the grip, left on the handguard.
  for (const [shoulder, elbow, hand] of [
    [[0.29, 1.48, 0], [0.36, 1.2, -0.08], [0.13, 1.24, -0.27]],
    [[-0.29, 1.48, 0], [-0.3, 1.2, -0.27], [0.04, 1.27, -0.52]]
  ] as [number, number, number][][]) {
    add(avatar, new THREE.SphereGeometry(0.12, 12, 8), armor, ...shoulder);
    segment(avatar, shoulder, elbow, 0.08, uniform);
    segment(avatar, elbow, hand, 0.065, uniform);
    add(avatar, new THREE.SphereGeometry(0.065, 10, 8), gear, ...hand);
  }
  add(avatar, new THREE.BoxGeometry(0.08, 0.13, 0.5), gear, 0.1, 1.32, -0.34);
  add(avatar, new THREE.BoxGeometry(0.05, 0.2, 0.09), gear, 0.1, 1.17, -0.39).rotation.x = -0.25;
  add(avatar, new THREE.CylinderGeometry(0.022, 0.022, 0.34, 10), armor, 0.1, 1.34, -0.75).rotation.x = Math.PI / 2;
  add(avatar, new THREE.BoxGeometry(0.05, 0.06, 0.14), armor, 0.1, 1.42, -0.32);

  const legs = [-1, 1].map(side => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.13, 0.92, 0);
    segment(hip, [0, 0, 0], [0, -0.4, -0.02], 0.11, uniform);
    segment(hip, [0, -0.44, -0.02], [0, -0.79, 0], 0.085, uniform);
    add(hip, new THREE.BoxGeometry(0.15, 0.13, 0.1), armor, 0, -0.43, -0.1);
    add(hip, new THREE.BoxGeometry(0.17, 0.13, 0.3), gear, 0, -0.85, -0.05);
    avatar.add(hip);
    return hip;
  });
  avatar.userData.legs = legs;
  return avatar;
}

/** Swing the legs while the player is still moving toward their latest position. */
export function walkSoldier(avatar: THREE.Group, time: number) {
  const moving = Math.hypot((avatar.userData.targetX ?? 0) - avatar.position.x, (avatar.userData.targetZ ?? 6) - avatar.position.z) > 0.12;
  (avatar.userData.legs as THREE.Group[] | undefined)?.forEach((leg, i) => {
    leg.rotation.x = moving ? Math.sin(time * 8 + i * Math.PI) * 0.55 : 0;
  });
}
