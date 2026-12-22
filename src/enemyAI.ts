import * as THREE from "three";

/**
 * Enemy crowd steering. Each enemy receives a stable ring slot around the
 * tracked player so a horde surrounds the player instead of collapsing into
 * one point and visually clipping through itself.
 */
export type EnemyStep = {
  distance: number;
  moving: boolean;
  motion: "idle" | "walk" | "run" | "attack";
};

export function stepEnemyAI(
  enemy: THREE.Group,
  playerPosition: THREE.Vector3,
  deltaSeconds: number,
  elapsedSeconds: number,
  index: number
): EnemyStep {
  if (enemy.userData.dead) return { distance: Infinity, moving: false, motion: "idle" };

  const dxToPlayer = playerPosition.x - enemy.position.x;
  const dzToPlayer = playerPosition.z - enemy.position.z;
  const playerDistance = Math.hypot(dxToPlayer, dzToPlayer);
  const isDrone = enemy.userData.kind === "DRONE";

  // Eight approach lanes per ring; additional enemies use wider rings.
  const ring = Math.floor(index / 8);
  const slot = index % 8;
  const angle = (slot / 8) * Math.PI * 2 + ring * 0.19;
  const ringRadius = (isDrone ? 2.55 : 1.72) + ring * 0.72;
  const slotX = playerPosition.x + Math.sin(angle) * ringRadius;
  const slotZ = playerPosition.z + Math.cos(angle) * ringRadius;
  const dx = slotX - enemy.position.x;
  const dz = slotZ - enemy.position.z;
  const slotDistance = Math.hypot(dx, dz);
  const moving = slotDistance > 0.14;
  const attackRange = ringRadius + 0.3;
  // Play a punch only during the short window opened by the combat cooldown.
  // Staying inside melee range must not make the zombie loop its attack forever.
  const attacking = playerDistance <= attackRange &&
    (enemy.userData.attackAnimationUntil ?? 0) > elapsedSeconds;
  const motion: EnemyStep["motion"] = attacking ? "attack" :
    moving ? (slotDistance > 4.8 ? "run" : "walk") : "idle";

  if (moving && slotDistance > 0.001) {
    const speed = isDrone ? 1.55 : motion === "run" ? 2.05 : 1.35;
    const travel = Math.min(slotDistance, speed * deltaSeconds);
    enemy.position.x += (dx / slotDistance) * travel;
    enemy.position.z += (dz / slotDistance) * travel;
  }

  // Turn the enemy's forward axis toward the real camera/player position.
  enemy.rotation.y = Math.atan2(dxToPlayer, dzToPlayer) + Math.PI;
  enemy.rotation.x = THREE.MathUtils.damp(enemy.rotation.x, attacking ? (isDrone ? -0.22 : 0.16) : 0, 8, deltaSeconds);
  enemy.rotation.z = THREE.MathUtils.damp(enemy.rotation.z, isDrone && attacking ? Math.sin(elapsedSeconds * 38 + index) * 0.07 : 0, 10, deltaSeconds);

  const groundY = typeof enemy.userData.groundY === "number" ? enemy.userData.groundY : 0;
  if (isDrone) {
    enemy.position.y = groundY + 0.08 + Math.sin(elapsedSeconds * 2.5 + index) * 0.09 - (attacking ? 0.12 : 0);
  } else {
    const gait = motion === "run" ? 12 : moving ? 8.5 : 3.2;
    const bob = moving ? 0.045 : 0.012;
    enemy.position.y = groundY + Math.abs(Math.sin(elapsedSeconds * gait + index)) * bob;
  }

  return { distance: playerDistance, moving, motion };
}
