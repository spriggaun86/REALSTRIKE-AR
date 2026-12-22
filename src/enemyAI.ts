import * as THREE from "three";

/**
 * Lightweight frame-rate-independent enemy steering for the prototype arena.
 * The player is the camera rig. Enemies close distance, face the player, and
 * stop at a readable melee range instead of remaining as stationary targets.
 */
export type EnemyStep = { distance: number; moving: boolean; motion: "idle" | "walk" | "run" | "attack" };

export function stepEnemyAI(
  enemy: THREE.Group,
  playerPosition: THREE.Vector3,
  deltaSeconds: number,
  elapsedSeconds: number,
  index: number
): EnemyStep {
  if (enemy.userData.dead) return { distance: Infinity, moving: false, motion: "idle" };

  const dx = playerPosition.x - enemy.position.x;
  const dz = playerPosition.z - enemy.position.z;
  const distance = Math.hypot(dx, dz);
  const isDrone = enemy.userData.kind === "DRONE";
  const stopDistance = isDrone ? 2.35 : 1.62;
  const moving = distance > stopDistance;
  const motion: EnemyStep["motion"] = !moving ? "attack" : distance > 4.8 ? "run" : "walk";

  if (moving && distance > 0.001) {
    const speed = isDrone ? 1.55 : motion === "run" ? 2.05 : 1.35;
    const travel = Math.min(distance - stopDistance, speed * deltaSeconds);
    enemy.position.x += (dx / distance) * travel;
    enemy.position.z += (dz / distance) * travel;
  }

  // The imported character models face local -Z; turn that forward axis at the player.
  enemy.rotation.y = Math.atan2(dx, dz) + Math.PI;
  enemy.rotation.x = THREE.MathUtils.damp(enemy.rotation.x, !moving && !isDrone ? 0.16 : 0, 8, deltaSeconds);

  const groundY = typeof enemy.userData.groundY === "number" ? enemy.userData.groundY : 0;
  if (isDrone) {
    enemy.position.y = groundY + 0.9 + Math.sin(elapsedSeconds * 2.5 + index) * 0.12;
  } else {
    const gait = motion === "run" ? 12 : moving ? 8.5 : 3.2;
    const amplitude = moving ? 0.045 : 0.012;
    enemy.position.y = groundY + Math.abs(Math.sin(elapsedSeconds * gait + index)) * amplitude;
  }

  return { distance, moving, motion };
}
