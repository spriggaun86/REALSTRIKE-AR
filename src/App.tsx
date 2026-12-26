import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import * as THREE from "three";
import { addDrone, addZombie, loadDrone, loadZombies, setDroneMotion, setZombieMotion } from "./zombies";
import { muzzlePosition, setupGunLighting, shotEffects, tracer, TRACER } from "./gunfx";
import { buildSoldier, walkSoldier } from "./soldier";
import { stepEnemyAI } from "./enemyAI";
import { DEFAULT_LOADOUT, getWeaponStats, loadArms, loadGun, playGunAnimation, syncGunToHands, updateGunAnimations, type Weapon } from "./weapons";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import { CameraPreview } from "@capacitor-community/camera-preview";
import { NativeAR } from "./nativeAR";

type Mode = "survival" | "battle";
type Target = THREE.Group & { userData: { hp: number; maxHp: number; dead: boolean; kind: string; nextAttackAt?: number; deathStartedAt?: number; deathDuration?: number; attackDuration?: number; attackAnimationUntil?: number; hitUntil?: number; deathDirection?: number; groundY?: number; limbs?: THREE.Group[]; healthFill?: THREE.Mesh } };
type DamageArrow = { left: number; top: number; angle: number };

function markTargetDead(target: Target) {
  target.userData.dead = true;
  target.userData.deathStartedAt = performance.now() / 1000;
  if (target.userData.kind === "ZOMBIE") setZombieMotion(target, "death");
}


export function Game({ onKill, playerCount = 1, channel, playerId = "", onExit, autoCamera = false, loadout = DEFAULT_LOADOUT, initialMode = "survival", modeLocked = false }: { loadout?: Weapon[]; onExit?: () => void; autoCamera?: boolean; onKill?: (kind: string) => void; playerCount?: number; channel?: RealtimeChannel | null; playerId?: string; initialMode?: Mode; modeLocked?: boolean } = {}) {
  // Keep the mobile renderer within a conservative GPU/memory budget. The
  // previous 90 FPS / 1.5x DPR target could exhaust low-end Android WebViews.
  const lowPowerDevice = (navigator.hardwareConcurrency || 8) <= 4 || window.matchMedia("(max-width: 900px)").matches;
  const enemyLimit = lowPowerDevice ? 8 : 20;
  const mount = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const nativeCameraActive = useRef(false);
  const cameraPreviewActive = useRef(false);
  const deviceOrientationHandler = useRef<((event: DeviceOrientationEvent) => void) | null>(null);
  const arGroundPosition = useRef<THREE.Vector3 | null>(null);
  const arGroundLocked = useRef(false);
  const arSpawned = useRef(false);
  const targetCountRef = useRef(0);
  const spawnTargetsRef = useRef<((scene: THREE.Scene, count: number) => void) | null>(null);
  const nativeFrameListener = useRef<{ remove: () => Promise<void> } | null>(null);
  const nativeTrackingListener = useRef<{ remove: () => Promise<void> } | null>(null);
  const targets = useRef<Target[]>([]);
  const ammoPickups = useRef<THREE.Group[]>([]);
  const [reserveAmmo, setReserveAmmo] = useState(120);
  const reloadingRef = useRef(false);
  const [reloading, setReloading] = useState(false);
  reloadingRef.current = reloading;
  const reloadTimer = useRef<number | null>(null);
  const weaponView = useRef<THREE.Group | null>(null);
  const weaponRecoil = useRef(0);
  const muzzleFlashRef = useRef<THREE.PointLight | null>(null);
  const aimBlendRef = useRef(0);
  const raycaster = useRef(new THREE.Raycaster());
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const damageTimeout = useRef<number | null>(null);
  const incomingFlashTimer = useRef<number | null>(null);
  const hitNumberTimer = useRef<number | null>(null);
  const aim = useRef(new THREE.Vector2(0, 0));
  const lastShot = useRef(0);
  const localGps = useRef<{ latitude: number; longitude: number; heading: number | null } | null>(null);
  const gpsSpeedRef = useRef<number | null>(null);
  const gpsSpeedAt = useRef(0);
  const stepMotionRef = useRef({ lastStepAt: 0, previousAbove: false, speed: 0, lastUiUpdateAt: 0 });
  const remotePlayers = useRef(new Map<string, THREE.Group>());
  const [aimMode, setAimMode] = useState(false);
  const [aimControlMode, setAimControlMode] = useState<"stick" | "tilt">("stick");
  const aimControlModeRef = useRef<"stick" | "tilt">("stick");
  aimControlModeRef.current = aimControlMode;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [zombiesReady, setZombiesReady] = useState(false);
  useEffect(() => {
    if (mode !== "survival") {
      setZombiesReady(true);
      return;
    }
    let active = true;
    setZombiesReady(false);
    setMessage("LOADING SURVIVAL ASSETS — PREPARING THE WAVE");
    void Promise.all([loadZombies(), loadDrone()]).then(() => {
      if (active) {
        setZombiesReady(true);
        setMessage("SURVIVAL ASSETS READY — WAVE 01");
      }
    }).catch(error => {
      console.error("[realstrike] required survival assets failed", error);
      if (active) {
        setZombiesReady(false);
        setMessage("SURVIVAL BLOCKED — REQUIRED ZOMBIE MODELS FAILED TO LOAD. RELOAD AFTER CHECKING YOUR CONNECTION.");
      }
    });
    return () => { active = false; };
  }, [mode]);
  const aimModeRef = useRef(false);
  aimModeRef.current = aimMode;
  const magazines = useRef<Partial<Record<Weapon, number>>>({});
  const trigger = useRef<number | null>(null);
  const fireRef = useRef<() => void>(() => {});
  const weaponRef = useRef<Weapon>(loadout[0]);
  const [movementSpeed, setMovementSpeed] = useState(0);
  const movementSpeedRef = useRef(0);
  movementSpeedRef.current = movementSpeed;
  const [movementState, setMovementState] = useState("STATIONARY");
  const [grenades, setGrenades] = useState(2);
  const [grenadeThrowing, setGrenadeThrowing] = useState(false);
  const [explosion, setExplosion] = useState(false);
  const [weapon, setWeapon] = useState<Weapon>(loadout[0]);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(autoCamera);
  const startingCamera = useRef(false);
  // Some phones show black behind the game with the native camera. This draws
  // the camera inside the page instead, and the choice is remembered.
  const [simpleCamera, setSimpleCamera] = useState(() => {
    try { return localStorage.getItem("realstrike-simple-camera") === "1"; } catch { return false; }
  });
  const useSimpleCamera = useRef(simpleCamera);
  const [arCameraError, setArCameraError] = useState(false);
  const [hp, setHp] = useState(100);
  const hpRef = useRef(100);
  hpRef.current = hp;
  const onKillRef = useRef(onKill);
  onKillRef.current = onKill;
  const processedEliminations = useRef(new Set<string>());
  const [remoteAliveCount, setRemoteAliveCount] = useState(Math.max(0, playerCount - 1));
  const [damageArrow, setDamageArrow] = useState<DamageArrow | null>(null);
  const [incomingFlash, setIncomingFlash] = useState(false);
  const [hitNumber, setHitNumber] = useState<{left:number;top:number;damage:number;headshot:boolean;key:number}|null>(null);
  const [score, setScore] = useState(0);
  const [ammo, setAmmo] = useState(getWeaponStats(loadout[0]).capacity);
  const [message, setMessage] = useState("RANGE HOT — TAP A TARGET, THEN FIRE");
  const [aimPoint, setAimPoint] = useState({ x: 50, y: 50 });
  const [wave, setWave] = useState(1);
  const [kills, setKills] = useState(0);
  const lastShotSent = useRef(0);
  // True when this APK can confirm with the camera that a rival is really visible.
  const targetCheck = useRef(false);
  const lastCheck = useRef<{ at: number; result: Promise<"head" | "body" | "none"> } | null>(null);
  const lastTick = useRef(new Map<string, number>());
  const streak = useRef({ kills: 0, count: 0, at: 0 });
  const [streakBanner, setStreakBanner] = useState("");
  const [killFeed, setKillFeed] = useState<{ key: number; text: string }[]>([]);
  // Two or more kills within four seconds of each other earn a callout.
  useEffect(() => {
    const gained = kills - streak.current.kills;
    streak.current.kills = kills;
    if (gained <= 0) { if (kills === 0) { streak.current.count = 0; setStreakBanner(""); setKillFeed([]); } return; }
    const now = performance.now();
    streak.current.count = now - streak.current.at < 4000 ? streak.current.count + gained : gained;
    streak.current.at = now;
    const count = streak.current.count;
    if (count < 2) return;
    setStreakBanner(count === 2 ? "DOUBLE KILL" : count === 3 ? "TRIPLE KILL" : count === 4 ? "QUAD KILL" : "UNSTOPPABLE ×" + count);
  }, [kills]);
  useEffect(() => {
    if (!streakBanner) return;
    const timer = window.setTimeout(() => setStreakBanner(""), 1600);
    return () => window.clearTimeout(timer);
  }, [streakBanner, kills]);

  useEffect(() => {
    if (!channel) return;
    const applyRemoteHit = (payload: { targetId?: string; damage?: number; playerId?: string }) => {
      if (payload.playerId === playerId || typeof payload.targetId !== "string" || typeof payload.damage !== "number") return;
      const target = targets.current.find(enemy => enemy.userData.targetId === payload.targetId);
      if (!target || target.userData.dead) return;
      target.userData.hp -= Math.max(0, Math.min(200, payload.damage));
      const ratio = Math.max(0, target.userData.hp / target.userData.maxHp);
      if (target.userData.healthFill) {
        target.userData.healthFill.scale.x = ratio;
        target.userData.healthFill.position.x = -0.36 * (1 - ratio);
      }
      if (target.userData.hp <= 0) {
        markTargetDead(target);
        if (targets.current.every(enemy => enemy.userData.dead)) setWave(value => value + 1);
      } else if (target.userData.kind === "ZOMBIE") {
        target.userData.hitUntil = performance.now() / 1000 + 0.38;
        setZombieMotion(target, "hit");
      } else if (target.userData.kind === "DRONE") {
        target.userData.hitUntil = performance.now() / 1000 + 0.32;
        setDroneMotion(target, "hit");
      }
    };
    channel.on("broadcast", { event: "pve_hit" }, message => applyRemoteHit(message.payload as { targetId?: string; damage?: number; playerId?: string }));

    // Draw other players' rounds. Devices do not share an AR coordinate system,
    // so a tracer is aimed at what was hit, or along the shooter's GPS heading.
    channel.on("broadcast", { event: "player_shot" }, message => {
      const payload = message.payload as { shooterId?: string; mode?: Mode; targetPlayerId?: string; targetId?: string };
      if (!payload.shooterId || payload.shooterId === playerId) return;
      const shooter = remotePlayers.current.get(payload.shooterId);
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      if (!shooter?.visible || !scene || !camera) return;
      const from = shooter.position.clone();
      from.y += 1.3;
      let to: THREE.Vector3 | null = null;
      if (payload.targetPlayerId === playerId) {
        to = camera.getWorldPosition(new THREE.Vector3());
        to.y -= 0.25;
      } else if (payload.targetPlayerId) {
        const victim = remotePlayers.current.get(payload.targetPlayerId);
        if (victim) { to = victim.position.clone(); to.y += 1.2; }
      } else if (payload.targetId) {
        const enemy = targets.current.find(item => item.userData.targetId === payload.targetId);
        if (enemy) { to = enemy.position.clone(); to.y += 1.2; }
      }
      to ??= from.clone().add(new THREE.Vector3(0, 0, -18).applyQuaternion(shooter.quaternion));
      tracer(scene, from, to, payload.mode === "battle" ? TRACER.enemy : TRACER.squad);
    });

    channel.on("broadcast", { event: "pvp_hit" }, message => {
      const payload = message.payload as { targetPlayerId?: string; shooterId?: string; damage?: number };
      if (!playerId || payload.targetPlayerId !== playerId || payload.shooterId === playerId || typeof payload.damage !== "number") return;
      const previousHp = hpRef.current;
      if (previousHp <= 0) return;
      const damage = Math.max(1, Math.min(200, Math.round(payload.damage)));
      const nextHp = Math.max(0, previousHp - damage);
      hpRef.current = nextHp;
      setHp(nextHp);
      setMessage(nextHp === 0 ? "YOU WERE ELIMINATED" : `ENEMY PLAYER HIT YOU — ${damage} DAMAGE`);
      setIncomingFlash(true);
      if (incomingFlashTimer.current !== null) window.clearTimeout(incomingFlashTimer.current);
      incomingFlashTimer.current = window.setTimeout(() => setIncomingFlash(false), 220);

      const shooter = payload.shooterId ? remotePlayers.current.get(payload.shooterId) : null;
      const camera = cameraRef.current;
      if (shooter && camera) {
        const point = shooter.position.clone();
        point.y += 1.4;
        const projected = point.project(camera);
        const dx = projected.x;
        const dy = -projected.y;
        setDamageArrow({
          left: THREE.MathUtils.clamp((dx * 0.5 + 0.5) * 100, 5, 95),
          top: THREE.MathUtils.clamp((dy * 0.5 + 0.5) * 100, 8, 92),
          angle: Math.atan2(dy, dx) * 180 / Math.PI
        });
      } else {
        setDamageArrow({ left: 50, top: 50, angle: 0 });
      }
      if (damageTimeout.current !== null) window.clearTimeout(damageTimeout.current);
      damageTimeout.current = window.setTimeout(() => setDamageArrow(null), 950);

      if (nextHp === 0) {
        void channel.send({
          type: "broadcast",
          event: "pvp_elimination",
          payload: { victimId: playerId, killerId: payload.shooterId ?? "" }
        });
      }
    });

    channel.on("broadcast", { event: "pvp_elimination" }, message => {
      const payload = message.payload as { victimId?: string; killerId?: string };
      if (!payload.victimId || processedEliminations.current.has(payload.victimId)) return;
      processedEliminations.current.add(payload.victimId);
      const callsign = (id?: string) => {
        if (id === playerId) return "YOU";
        const entry = Object.values(channel.presenceState()).flat()
          .find(item => (item as { user_id?: string }).user_id === id) as { username?: string } | undefined;
        return entry?.username ?? "OPERATOR";
      };
      const line = { key: performance.now(), text: callsign(payload.killerId) + " ▸ " + callsign(payload.victimId) };
      setKillFeed(feed => [...feed.slice(-2), line]);
      window.setTimeout(() => setKillFeed(feed => feed.filter(item => item.key !== line.key)), 4000);
      if (payload.victimId !== playerId) {
        const victim = remotePlayers.current.get(payload.victimId);
        if (victim) {
          if (victim.visible) {
            victim.visible = false;
            setRemoteAliveCount(value => Math.max(0, value - 1));
          }
        } else {
          setRemoteAliveCount(value => Math.max(0, value - 1));
        }
      }
      if (payload.killerId === playerId) {
        setKills(value => value + 1);
        setScore(value => value + 200);
        onKillRef.current?.("PLAYER");
        setMessage("PLAYER ELIMINATED");
      }
    });
  }, [channel, playerId]);

  useEffect(() => {
    setRemoteAliveCount(Math.max(0, playerCount - 1));
  }, [playerCount]);

  // Use GPS speed when it is reliable; fall back to step cadence from the
  // phone accelerometer so walking/running still responds indoors.
  useEffect(() => {
    const onMotion = (event: DeviceMotionEvent) => {
      const acceleration = event.acceleration;
      const gravity = event.accelerationIncludingGravity;
      let magnitude: number | null = null;
      if (acceleration && typeof acceleration.x === "number" &&
          typeof acceleration.y === "number" && typeof acceleration.z === "number") {
        magnitude = Math.hypot(acceleration.x, acceleration.y, acceleration.z);
      } else if (gravity && typeof gravity.x === "number" &&
          typeof gravity.y === "number" && typeof gravity.z === "number") {
        magnitude = Math.abs(Math.hypot(gravity.x, gravity.y, gravity.z) - 9.81);
      }
      if (magnitude === null) return;

      const now = performance.now();
      const detector = stepMotionRef.current;
      const aboveStepThreshold = magnitude > 1.15;
      if (aboveStepThreshold && !detector.previousAbove && now - detector.lastStepAt > 260) {
        if (detector.lastStepAt > 0) {
          const interval = now - detector.lastStepAt;
          if (interval >= 280 && interval <= 1300) {
            const estimatedSpeed = THREE.MathUtils.clamp((1000 / interval) * 0.72, 0, 3.2);
            detector.speed = detector.speed === 0 ? estimatedSpeed : detector.speed * 0.45 + estimatedSpeed * 0.55;
          }
        }
        detector.lastStepAt = now;
      }
      detector.previousAbove = aboveStepThreshold;
      if (now - detector.lastStepAt > 1500) detector.speed = 0;

      if (now - detector.lastUiUpdateAt >= 180) {
        const gpsIsFresh = now - gpsSpeedAt.current < 2500 &&
          gpsSpeedRef.current !== null && gpsSpeedRef.current > 0.2;
        const speed = gpsIsFresh ? gpsSpeedRef.current! : detector.speed;
        setMovementSpeed(speed);
        setMovementState(speed < 0.35 ? "STATIONARY" : speed < 2.0 ? "WALKING" : "RUNNING");
        detector.lastUiUpdateAt = now;
      }
    };
    window.addEventListener("devicemotion", onMotion, { passive: true });
    return () => window.removeEventListener("devicemotion", onMotion);
  }, []);

  useEffect(() => {
    if (!navigator.geolocation) { setMovementState("GPS UNAVAILABLE"); return; }
    const watchId = navigator.geolocation.watchPosition(
      position => {
        const gpsSpeed = typeof position.coords.speed === "number" && Number.isFinite(position.coords.speed)
          ? Math.max(0, position.coords.speed) : null;
        gpsSpeedRef.current = gpsSpeed;
        gpsSpeedAt.current = performance.now();
        const speed = gpsSpeed !== null && gpsSpeed > 0.2 ? gpsSpeed : stepMotionRef.current.speed;
        setMovementSpeed(speed);
        setMovementState(speed < 0.35 ? "STATIONARY" : speed < 2.0 ? "WALKING" : "RUNNING");
        localGps.current = { latitude: position.coords.latitude, longitude: position.coords.longitude, heading: position.coords.heading };
        if (channel && playerId) void channel.send({ type: "broadcast", event: "player_state", payload: { playerId, latitude: position.coords.latitude, longitude: position.coords.longitude, heading: position.coords.heading, speed } });
      },
      () => setMovementState("MOVEMENT PERMISSION NEEDED"),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [channel, playerId]);
  const spawnTargets = useCallback((scene: THREE.Scene, count: number) => {
    targets.current.forEach(t => {
      scene.remove(t);
      t.traverse(o => {
        if (o instanceof THREE.Mesh && !o.userData.shared) {
          o.geometry.dispose();
          const m = o.material;
          if (Array.isArray(m)) m.forEach(x => x.dispose()); else m.dispose();
        }
      });
    });
    targets.current = [];
    targetCountRef.current = count;
    // REALSTRIKE is AR-only: never create enemies in a synthetic training range.
    if (!cameraOn && !nativeCameraActive.current) return;
    // Survival waves must never silently fall back to primitive placeholders
    // when the authored zombie GLBs have not finished loading.
    if (mode === "survival" && !zombiesReady) return;

    const mat = (color: number, roughness = 0.82, metalness = 0) =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const box = (parent: THREE.Object3D, size: [number, number, number], material: THREE.Material,
      pos: [number, number, number]) => {
      const geometry = new THREE.BoxGeometry(...size);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...pos);
      parent.add(mesh);
      return mesh;
    };
    const sphere = (parent: THREE.Object3D, radius: number, material: THREE.Material,
      pos: [number, number, number], scale: [number, number, number] = [1, 1, 1]) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 10), material);
      mesh.position.set(...pos);
      mesh.scale.set(...scale);
      parent.add(mesh);
      return mesh;
    };

    for (let i = 0; i < count; i++) {
      const g = new THREE.Group() as Target;
      const drone = mode === "survival" && i % 3 === 2;
      const rival = mode === "battle";
      const kind = rival ? "RIVAL" : drone ? "DRONE" : "ZOMBIE";
      const maxHp = drone ? 120 : rival ? 110 : 100;
      g.userData = { targetId: `${wave}:${i}`, hp: maxHp, maxHp, dead: false, kind, nextAttackAt: performance.now() / 1000 + 5, deathDirection: i % 2 === 0 ? -1 : 1 };

      if (drone) {
        if (!addDrone(g)) {
          setMessage("RIGGED DRONE ASSET NOT READY — MATCH CANNOT START");
          continue;
        }
      } else if (rival) {
        const skin = mat(0x9b806c);
        const cloth = mat(rival ? 0x283b4b : 0x3c5140);
        const armor = mat(rival ? 0x465a6a : 0x354438, 0.52, 0.28);
        const dark = mat(0x182127, 0.68, 0.18);
        const boots = mat(0x171c20);
        const accent = mat(0x9c252b, 0.5, 0.42);
        const eye = new THREE.MeshStandardMaterial({ color: rival ? 0x63c7ff : 0xff4b2d, emissive: rival ? 0x1477bb : 0xb51b0a, emissiveIntensity: 1.4 });
        // Torso, rigged shoulders, pelvis and layered field gear.
        const torso = box(g, [0.72, 0.82, 0.38], cloth, [0, 1.27, 0]);
        torso.userData.target = g; torso.userData.hitZone = "body";
        box(g, [0.62, 0.43, 0.12], armor, [0, 1.36, -0.23]);
        box(g, [0.28, 0.22, 0.08], dark, [0, 1.31, -0.31]);
        box(g, [0.62, 0.18, 0.36], dark, [0, 0.78, 0]);
        box(g, [0.76, 0.11, 0.43], armor, [0, 0.91, 0]);
        // Head, jaw, helmet/hood and readable glowing eyes.
        const head = sphere(g, 0.235, skin, [0, 1.91, 0], [0.88, 1.08, 0.9]);
        head.userData.target = g; head.userData.hitZone = "head";
        const hood = new THREE.Mesh(new THREE.SphereGeometry(0.255, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), rival ? armor : dark);
        hood.position.set(0, 2.02, 0.015); g.add(hood);
        box(g, [0.25, 0.11, 0.18], dark, [0, 1.78, -0.12]);
        sphere(g, 0.045, eye, [-0.085, 1.94, -0.197], [1, 0.65, 0.55]);
        sphere(g, 0.045, eye, [0.085, 1.94, -0.197], [1, 0.65, 0.55]);
        // Shoulder pads and articulated upper/lower limbs.
        const limbPivots: THREE.Group[] = [];
        for (const side of [-1, 1]) {
          sphere(g, 0.19, armor, [side * 0.48, 1.58, 0], [1.12, 0.9, 0.9]);
          const arm = new THREE.Group();
          arm.position.set(side * 0.5, 1.52, 0);
          g.add(arm); limbPivots.push(arm);
          const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.31, 3, 7), cloth);
          upper.position.y = -0.22; arm.add(upper);
          sphere(arm, 0.105, dark, [0, -0.43, 0]);
          const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.27, 3, 7), armor);
          forearm.position.set(0, -0.62, -0.015); arm.add(forearm);
          sphere(arm, 0.09, skin, [0, -0.82, -0.035]);
          const leg = new THREE.Group();
          leg.position.set(side * 0.2, 0.78, 0); g.add(leg); limbPivots.push(leg);
          const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.32, 3, 7), cloth);
          thigh.position.y = -0.22; leg.add(thigh);
          sphere(leg, 0.12, armor, [0, -0.43, -0.02]);
          const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.28, 3, 7), dark);
          shin.position.set(0, -0.63, 0); leg.add(shin);
          box(leg, [0.22, 0.13, 0.36], boots, [0, -0.83, -0.07]);
        }
        // Tactical loadout silhouette: backpack, shoulder straps, chest plates, belt pouches and knee guards.
        box(g, [0.42,0.54,0.2], dark, [0,1.34,0.25]);
        box(g, [0.3,0.2,0.08], armor, [0,1.62,0.34]);
        for (const side of [-1,1]) {
          const strap = box(g,[0.075,0.5,0.045],dark,[side*0.22,1.36,-0.305]);
          strap.rotation.z=side*0.22;
          box(g,[0.2,0.22,0.11],armor,[side*0.28,1.05,-0.25]);
          box(g,[0.2,0.16,0.13],dark,[side*0.29,0.87,-0.25]);
          box(g,[0.19,0.11,0.12],armor,[side*0.2,0.39,-0.015]);
          const knee = new THREE.Mesh(new THREE.SphereGeometry(0.13,8,7),armor);
          knee.position.set(side*0.2,0.37,-0.09); knee.scale.set(1,0.72,0.55); g.add(knee);
        }
        box(g,[0.16,0.12,0.05],accent,[0,0.9,-0.32]);
        const radio = box(g,[0.12,0.22,0.09],dark,[-0.42,1.45,0.12]);
        radio.rotation.z=-0.12;
        g.userData.limbs = limbPivots;
        box(g, [0.68, 0.13, 0.42], dark, [0, 0.91, -0.02]);
        box(g, [0.18, 0.18, 0.12], armor, [-0.31, 0.92, -0.08]);
        box(g, [0.18, 0.18, 0.12], armor, [0.31, 0.92, -0.08]);
      } else if (!addZombie(g, i)) {
        setMessage("RIGGED ZOMBIE ASSET NOT READY — MATCH CANNOT START");
        continue;
      }

      // Visible in-world health bar above each enemy; excluded from hit testing.
      const healthRoot = new THREE.Group();
      healthRoot.position.set(0, drone ? 1.95 : 2.38, 0);
      const healthBack = new THREE.Mesh(new THREE.BoxGeometry(0.78,0.075,0.035), new THREE.MeshBasicMaterial({color:0x101418}));
      healthBack.raycast = () => {};
      healthRoot.add(healthBack);
      const healthFill = new THREE.Mesh(new THREE.BoxGeometry(0.72,0.045,0.045), new THREE.MeshBasicMaterial({color:0x49d17d}));
      healthFill.position.z = 0.025;
      healthFill.raycast = () => {};
      healthRoot.add(healthFill);
      g.add(healthRoot);
      g.userData.healthFill = healthFill;
      g.traverse(o => {
        if (o instanceof THREE.Mesh && !o.userData.target) {
          o.userData.target = g;
          o.userData.hitZone = "body";
        }
      });
      if ((nativeCameraActive.current || cameraOn) && cameraRef.current) {
        const camera = cameraRef.current;
        const base = arGroundPosition.current ?? new THREE.Vector3(camera.position.x, camera.position.y - 1.45, camera.position.z);
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        forward.y = 0;
        if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
        forward.normalize();
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        right.y = 0;
        right.normalize();
        const distance = 4.2 + (i % 3) * 1.35;
        const lateral = ((i % 3) - 1) * 1.65 + Math.floor(i / 3) * 0.35;
        g.position.copy(base).addScaledVector(forward, distance).addScaledVector(right, lateral);
        g.userData.groundY = base.y;
      } else {
        g.position.set((i - (count - 1) / 2) * 1.75, 0, -1.2 - (i % 2) * 1.6);
        g.userData.groundY = 0;
      }
      scene.add(g);
      targets.current.push(g);
    }
  }, [mode, zombiesReady, wave, cameraOn]);
  spawnTargetsRef.current = spawnTargets;

  const sceneRef = useRef<THREE.Scene | null>(null);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    // Keep the Three.js layer transparent at all times; no synthetic range backdrop.
    scene.background = null;
  }, [cameraOn]);
  useEffect(() => {
    if (!mount.current) return;
    const scene = new THREE.Scene();
    // AR-only renderer: transparent over the real camera preview, never a fake range.
    scene.background = null;
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 80);
    cameraRef.current = camera;
    camera.position.set(0, 1.55, 6);
    const muzzleFlash = new THREE.PointLight(0xffa34a, 0, 2.4, 2);
    muzzleFlash.position.set(0.22, -0.16, -0.68);
    camera.add(muzzleFlash);
    muzzleFlashRef.current = muzzleFlash;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !lowPowerDevice, alpha: true, powerPreference: "low-power", stencil: false, depth: true, failIfMajorPerformanceCaveat: false });
    } catch (error) {
      console.error("[realstrike] WebGL renderer could not start", error);
      setArCameraError(true);
      setMessage("AR RENDERER UNAVAILABLE — CLOSE OTHER APPS AND RETRY");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPowerDevice ? 1 : 1.25));
    renderer.setSize(mount.current.clientWidth, mount.current.clientHeight);
    camera.fov = 65;
    camera.updateProjectionMatrix();
    setupGunLighting(renderer, scene);
    renderer.domElement.style.touchAction = "none";
    mount.current.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x344455, 2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.1);
    keyLight.position.set(-3, 6, 4);
    scene.add(keyLight);
    // Keep the first-person camera in the scene; no synthetic floor or grid.
    scene.add(camera);

    spawnTargetsRef.current?.(scene, mode === "survival" ? Math.min(5 + (playerCount - 1) * 2, enemyLimit) : 0);
    ammoPickups.current = [];


    const pickupRespawnTimers: number[] = [];
    const placeAim = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      aim.current.set(x * 2 - 1, -(y * 2 - 1));
      setAimPoint({ x: x * 100, y: y * 100 });

    };
    renderer.domElement.addEventListener("pointerdown", placeAim);
    let frame = 0;
    let lastRender = 0;
    const frameInterval = 1000 / (lowPowerDevice ? 30 : 45);
    const animate = (timestamp: number) => {
      frame = requestAnimationFrame(animate);
      if (timestamp - lastRender < frameInterval - 4) return;
      const delta = Math.min((timestamp - (lastRender || timestamp - 16.67)) / 1000, 0.05);
      lastRender = timestamp;
      const now = timestamp * 0.001;
      const desiredFov = aimModeRef.current ? (getWeaponStats(weaponRef.current).scope ? 16 : 38) : 65;
      if (nativeCameraActive.current) {
        const baseProjection = camera.userData.arProjection as THREE.Matrix4 | undefined;
        if (baseProjection) {
          camera.projectionMatrix.copy(baseProjection);
          const zoom = aimModeRef.current ? (getWeaponStats(weaponRef.current).scope ? 2.35 : 1.22) : 1;
          camera.projectionMatrix.elements[0] *= zoom;
          camera.projectionMatrix.elements[5] *= zoom;
          camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        }
      } else {
        const nextFov = THREE.MathUtils.damp(camera.fov, desiredFov, 13, delta);
        if (Math.abs(camera.fov - nextFov) > 0.015) {
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }
      }
      weaponRecoil.current = Math.max(0, weaponRecoil.current - delta * 0.95);
      aimBlendRef.current = THREE.MathUtils.damp(aimBlendRef.current, aimModeRef.current ? 1 : 0, 11, delta);
      const heldWeapon = weaponView.current;
      if (heldWeapon) updateGunAnimations(heldWeapon, delta);
      if (heldWeapon && !reloadingRef.current) {
        const aiming = aimModeRef.current;
        const movementBlend = THREE.MathUtils.clamp(movementSpeedRef.current / 2.4, 0, 1);
        const sway = aiming ? 0 : movementBlend;
        const targetX = (aiming ? 0 : 0.02) + Math.sin(now * 4.4) * 0.009 * sway;
        const targetY = (aiming ? -0.18 : -0.22) + Math.abs(Math.sin(now * 8.5)) * 0.012 * sway;
        const targetZ = aiming ? -0.78 : -0.9;
        heldWeapon.position.x = THREE.MathUtils.damp(heldWeapon.position.x, targetX, 14, delta);
        heldWeapon.position.y = THREE.MathUtils.damp(heldWeapon.position.y, targetY, 14, delta);
        heldWeapon.position.z = THREE.MathUtils.damp(heldWeapon.position.z, targetZ, 14, delta) + weaponRecoil.current;
        // Match the first-person rig to the same camera ray used by hit detection.
        // This keeps the hands and muzzle tracking the actual reticle across screen sizes
        // and custom ARCore projection matrices instead of using arbitrary rotation scales.
        const stickAimX = aimControlModeRef.current === "stick" ? aim.current.x : 0;
        const stickAimY = aimControlModeRef.current === "stick" ? aim.current.y : 0;
        const projection = camera.projectionMatrix.elements;
        const aimYaw = -Math.atan(stickAimX / Math.max(Math.abs(projection[0]), 0.001));
        const aimPitch = Math.atan(stickAimY / Math.max(Math.abs(projection[5]), 0.001));
        heldWeapon.rotation.x = THREE.MathUtils.damp(heldWeapon.rotation.x, (aiming ? -0.025 : 0.02) + aimPitch, 18, delta) - weaponRecoil.current * 0.45;
        heldWeapon.rotation.y = THREE.MathUtils.damp(heldWeapon.rotation.y, (aiming ? 0 : 0.02) + aimYaw, 18, delta);
        const armRig = heldWeapon.getObjectByName("player-arms") as THREE.Group | undefined;
        const bones = armRig?.userData.bones as Record<string, THREE.Bone | undefined> | undefined;
        const rest = armRig?.userData.restRotations as Record<string, THREE.Euler> | undefined;
        if (bones && rest) {
          const blend = aimBlendRef.current;
          if (bones.rightUpperArm && rest.rightUpperArm) {
            bones.rightUpperArm.rotation.x = rest.rightUpperArm.x - blend * 0.24 - weaponRecoil.current * 0.5;
            bones.rightUpperArm.rotation.y = rest.rightUpperArm.y + blend * 0.08;
            bones.rightUpperArm.rotation.z = rest.rightUpperArm.z - blend * 0.12;
          }
          if (bones.leftUpperArm && rest.leftUpperArm) {
            bones.leftUpperArm.rotation.x = rest.leftUpperArm.x - blend * 0.2 - weaponRecoil.current * 0.35;
            bones.leftUpperArm.rotation.y = rest.leftUpperArm.y - blend * 0.06;
            bones.leftUpperArm.rotation.z = rest.leftUpperArm.z + blend * 0.14;
          }
          if (bones.rightWrist && rest.rightWrist) {
            bones.rightWrist.rotation.x = rest.rightWrist.x - blend * 0.1 - weaponRecoil.current * 0.65;
            bones.rightWrist.rotation.z = rest.rightWrist.z - blend * 0.05;
          }
          if (bones.leftWrist && rest.leftWrist) {
            bones.leftWrist.rotation.x = rest.leftWrist.x - blend * 0.12 - weaponRecoil.current * 0.45;
            bones.leftWrist.rotation.z = rest.leftWrist.z + blend * 0.06;
          }
        }
        // Reposition the detailed gun between the live left/right hand sockets
        // after the arm pose changes, so it follows aiming and recoil as one rig.
        syncGunToHands(heldWeapon);
      }
      remotePlayers.current.forEach(avatar => {
        avatar.position.x = THREE.MathUtils.damp(avatar.position.x, avatar.userData.targetX ?? 0, 7, delta);
        avatar.position.z = THREE.MathUtils.damp(avatar.position.z, avatar.userData.targetZ ?? 6, 7, delta);
        walkSoldier(avatar, delta);
      });
      targets.current.forEach((target, index) => {
        const mixer = target.userData.mixer as THREE.AnimationMixer | undefined;
        if (target.userData.dead) {
          mixer?.update(delta);
          const elapsed = Math.max(0, now - (target.userData.deathStartedAt ?? now));
          const deathDuration = target.userData.deathDuration;
          if (typeof deathDuration === "number" && deathDuration > 0) {
            if (elapsed >= deathDuration) target.visible = false;
          } else {
            const groundY = target.userData.groundY ?? 0;
            target.rotation.z = (target.userData.deathDirection ?? 1) * Math.min(1.35, elapsed * 2.7);
            target.position.y = groundY - Math.min(0.52, elapsed * 0.62);
            const collapse = Math.max(0.01, 1 - Math.max(0, elapsed - 0.28) * 0.9);
            target.scale.setScalar(collapse);
            if (elapsed >= 1.35) target.visible = false;
          }
          return;
        }
        mixer?.update(delta);
        const motion = stepEnemyAI(target, camera.position, delta, now, index);
        const reactingToHit = (target.userData.hitUntil ?? 0) > now;
        if (target.userData.kind === "DRONE") {
          const desiredDroneMotion = reactingToHit ? "hit" : motion.motion === "attack" ? "attack" : "idle";
          if (target.userData.droneMotion !== desiredDroneMotion) setDroneMotion(target, desiredDroneMotion);
        } else {
          setZombieMotion(target, reactingToHit ? "hit" : motion.motion);
          const limbs = target.userData.limbs as THREE.Group[] | undefined;
          limbs?.forEach((limb, limbIndex) => {
            const running = motion.motion === "run";
            const phase = now * (running ? 12 : motion.moving ? 8.5 : 3.2) + index + limbIndex * Math.PI;
            const amplitude = motion.moving ? (limbIndex < 2 ? (running ? 0.7 : 0.52) : (running ? 0.9 : 0.72)) : (limbIndex < 2 ? 0.34 : 0.08);
            limb.rotation.x = Math.sin(phase) * amplitude;
          });
        }
      });
      renderer.render(scene, camera);
    };
    animate(0);
    const resize = () => {
      if (!mount.current) return;
      if (!nativeCameraActive.current) {
        camera.aspect = mount.current.clientWidth / mount.current.clientHeight;
        camera.updateProjectionMatrix();
      }
      renderer.setSize(mount.current.clientWidth, mount.current.clientHeight);
    };
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      renderer.domElement.removeEventListener("pointerdown", placeAim);
      pickupRespawnTimers.forEach(window.clearTimeout);
      renderer.dispose();
      if (mount.current?.contains(renderer.domElement)) mount.current.removeChild(renderer.domElement);
      scene.traverse(o => {
        if ((o instanceof THREE.Mesh || o instanceof THREE.LineSegments) && !o.userData.shared) {
          o.geometry.dispose();
          const m = o.material;
          if (Array.isArray(m)) m.forEach(x => x.dispose()); else m.dispose();
        }
      });
      sceneRef.current = null;
      cameraRef.current = null;
      muzzleFlashRef.current = null;
      targets.current = [];
      ammoPickups.current = [];
    };
  // Not spawnTargets: it changes with each wave and model load, and rebuilding the
  // scene would leave the held gun attached to the discarded camera.
  }, [playerCount, lowPowerDevice, enemyLimit]);

  // Native ARCore supplies the real camera pose and projection. Three.js uses
  // those exact matrices so enemies stay anchored in the tracked room.
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    let disposed = false;
    void NativeAR.addListener("cameraFrame", frame => {
      const camera = cameraRef.current;
      if (!camera || frame.viewMatrix.length !== 16 || frame.projectionMatrix.length !== 16) return;
      camera.matrixAutoUpdate = false;
      camera.matrixWorldInverse.fromArray(frame.viewMatrix);
      camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
      camera.matrix.copy(camera.matrixWorld);
      camera.position.setFromMatrixPosition(camera.matrixWorld);
      camera.quaternion.setFromRotationMatrix(camera.matrixWorld);
      camera.scale.setFromMatrixScale(camera.matrixWorld);
      camera.userData.arProjection = new THREE.Matrix4().fromArray(frame.projectionMatrix);
      camera.projectionMatrix.copy(camera.userData.arProjection);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.matrixWorldNeedsUpdate = false;

      if (frame.groundPosition) {
        arGroundPosition.current = new THREE.Vector3(...frame.groundPosition);
        if (!arGroundLocked.current && sceneRef.current) {
          spawnTargetsRef.current?.(sceneRef.current, targetCountRef.current);
          arGroundLocked.current = true;
          arSpawned.current = true;
        }
      } else if (!arSpawned.current && sceneRef.current) {
        arGroundPosition.current = new THREE.Vector3(camera.position.x, camera.position.y - 1.45, camera.position.z);
        spawnTargetsRef.current?.(sceneRef.current, targetCountRef.current);
        arSpawned.current = true;
      }
    }).then(handle => {
      if (disposed) void handle.remove();
      else nativeFrameListener.current = handle;
    }).catch(error => {
      console.error("[realstrike] native AR frame listener failed", error);
      setMessage("AR TRACKING BRIDGE FAILED");
    });
    void NativeAR.addListener("trackingChanged", event => {
      if (event.state === "ready") setMessage("AR WORLD TRACKING LOCKED — ENEMIES IN YOUR SPACE");
      else setMessage("AR TRACKING — " + event.message.toUpperCase());
    }).then(handle => {
      if (disposed) void handle.remove();
      else nativeTrackingListener.current = handle;
    }).catch(error => console.warn("[realstrike] tracking status listener failed", error));
    return () => {
      disposed = true;
      void nativeFrameListener.current?.remove();
      void nativeTrackingListener.current?.remove();
      nativeFrameListener.current = null;
      nativeTrackingListener.current = null;
    };
  }, []);

  // Ticks: tell the room twice a second that this phone is alive and where it
  // is, and hide anyone who has been silent for five seconds.
  useEffect(() => {
    if (!channel || !playerId) return;
    const timer = window.setInterval(() => {
      void channel.send({ type: "broadcast", event: "player_state", payload: { playerId, ...localGps.current } });
      const now = performance.now();
      remotePlayers.current.forEach((avatar, id) => {
        if (now - (lastTick.current.get(id) ?? now) > 5000) avatar.visible = false;
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [channel, playerId]);

  useEffect(() => {
    if (!channel || !playerId) return;
    const updateRemote = (payload: { playerId?: string; latitude?: number; longitude?: number; heading?: number | null }) => {
      if (payload.playerId && payload.playerId !== playerId) lastTick.current.set(payload.playerId, performance.now());
      if (!payload.playerId || payload.playerId === playerId || processedEliminations.current.has(payload.playerId) ||
          typeof payload.latitude !== "number" || typeof payload.longitude !== "number") return;
      const scene = sceneRef.current;
      if (!scene || !localGps.current) return;
      let avatar = remotePlayers.current.get(payload.playerId);
      if (!avatar) {
        avatar = buildSoldier(payload.playerId);
        // With the camera check the real person is the target, so do not draw a
        // GPS-placed figure that would show through walls.
        if (targetCheck.current && mode === "battle") avatar.children.forEach(part => { part.visible = false; });
        avatar.userData.playerId = payload.playerId;
        avatar.userData.targetX = 0;
        avatar.userData.targetZ = 6;
        scene.add(avatar);
        remotePlayers.current.set(payload.playerId, avatar);
      }
      // A player who reconnects keeps their cached model; make it visible again.
      avatar.visible = true;
      const latScale = 111320;
      const east = (payload.longitude - localGps.current.longitude) * latScale * Math.cos(localGps.current.latitude * Math.PI / 180);
      const north = (payload.latitude - localGps.current.latitude) * latScale;
      avatar.userData.targetX = THREE.MathUtils.clamp(east, -35, 35);
      avatar.userData.targetZ = THREE.MathUtils.clamp(6 - north, -35, 45);
      if (typeof payload.heading === "number") avatar.rotation.y = -payload.heading * Math.PI / 180;
    };
    channel.on("broadcast", { event: "player_state" }, message => updateRemote(message.payload as { playerId?: string; latitude?: number; longitude?: number; heading?: number | null }));
    channel.on("presence", { event: "sync" }, () => {
      const activeIds = new Set<string>();
      Object.entries(channel.presenceState()).forEach(([key, entries]) => {
        (entries as Array<{ user_id?: string }>).forEach(entry => activeIds.add(entry.user_id ?? key));
      });
      // Presence includes eliminated players until they disconnect. Keep the
      // elimination ledger authoritative so a routine presence refresh cannot
      // resurrect a defeated avatar or inflate the ALIVE counter.
      const aliveIds = new Set([...activeIds].filter(id =>
        id !== playerId && !processedEliminations.current.has(id)
      ));
      remotePlayers.current.forEach((avatar, id) => {
        avatar.visible = aliveIds.has(id);
      });
      setRemoteAliveCount(aliveIds.size);
    });
    return () => {
      remotePlayers.current.forEach(avatar => sceneRef.current?.remove(avatar));
      remotePlayers.current.clear();
    };
  }, [channel, playerId]);

  useEffect(() => {
    // Lock the wave roster when a wave starts. Rebuilding the whole enemy set
    // on every presence change silently healed every enemy mid-wave.
    if (sceneRef.current) spawnTargets(sceneRef.current, mode === "survival" ? Math.min(4 + wave + (playerCount - 1) * 2, enemyLimit) : 0);
  }, [mode, wave, spawnTargets, zombiesReady, enemyLimit]);

  useEffect(() => {
    if (reloadTimer.current !== null) {
      window.clearTimeout(reloadTimer.current);
      reloadTimer.current = null;
    }
    setAmmo(magazines.current[weapon] ?? getWeaponStats(weapon).capacity);
    setReloading(false);
  }, [weapon]);

  function selectWeapon(next: Weapon) {
    if (next === weapon) return;
    magazines.current[weapon] = ammo;
    setWeapon(next);
  }

  useEffect(() => {
    const camera = cameraRef.current;
    if (!camera) return;
    const view = new THREE.Group();
    view.position.set(0.02, -0.22, -0.9);
    view.rotation.set(0.02, 0.02, 0);
    camera.add(view);
    weaponView.current = view;
    // The supplied asset is a first-person arms-and-hands rig, not a full-body avatar.
    // Keep it in the camera view so the existing aim pose drives its shoulder and wrist bones.
    void loadArms().then(arms => {
      view.add(arms);
    }).catch(error => console.warn("[realstrike] first-person arms unavailable", error));
    const long = getWeaponStats(weapon).capacity <= 8 || weapon === "machinegun";
    void loadGun(weapon, weapon.startsWith("pistol") ? 0.3 : long ? 0.66 : 0.48)
      .then(gun => {
        // Keep the detailed weapon in the visible lower-right camera position.
        // It remains separate from the rig socket so the model cannot disappear off-screen.
        gun.position.set(0.19, -0.01, 0.08);
        view.add(gun);
      })
      .catch(error => { console.error("[realstrike] gun model failed", error); setMessage("WEAPON MODEL FAILED TO LOAD"); });
    return () => {
      if (weaponView.current === view) weaponView.current = null;
      camera.remove(view);
    };
  }, [weapon, playerCount]);

  useEffect(() => {
    const view = weaponView.current;
    if (!view) return;
    let frame = 0;
    let start = 0;
    const basePosition = new THREE.Vector3(0.02, -0.22, -0.9);
    const baseRotation = new THREE.Euler(0.02, 0.02, 0);
    const duration = getWeaponStats(weapon).reload;
    const animateReload = (time: number) => {
      if (!start) start = time;
      const progress = Math.min(1, (time - start) / duration);
      const dip = Math.sin(progress * Math.PI);
      const handShift = Math.sin(progress * Math.PI * 2);
      view.position.set(basePosition.x + 0.025 * dip, basePosition.y - 0.19 * dip, basePosition.z + 0.11 * dip);
      view.rotation.set(baseRotation.x + 0.22 * dip, baseRotation.y - 0.08 * dip, baseRotation.z + 0.12 * handShift);
      const armRig = view.getObjectByName("player-arms") as THREE.Group | undefined;
      const bones = armRig?.userData.bones as Record<string, THREE.Bone | undefined> | undefined;
      const rest = armRig?.userData.restRotations as Record<string, THREE.Euler> | undefined;
      if (bones && rest) {
        if (bones.rightWrist && rest.rightWrist) bones.rightWrist.rotation.x = rest.rightWrist.x + 0.35 * dip;
        if (bones.leftWrist && rest.leftWrist) bones.leftWrist.rotation.x = rest.leftWrist.x - 0.24 * dip;
        if (bones.leftUpperArm && rest.leftUpperArm) bones.leftUpperArm.rotation.z = rest.leftUpperArm.z + 0.12 * handShift;
      }
      if (progress < 1 && reloading) frame = requestAnimationFrame(animateReload);
      else {
        view.position.copy(basePosition);
        view.rotation.copy(baseRotation);
        const armRig = view.getObjectByName("player-arms") as THREE.Group | undefined;
        const bones = armRig?.userData.bones as Record<string, THREE.Bone | undefined> | undefined;
        const rest = armRig?.userData.restRotations as Record<string, THREE.Euler> | undefined;
        if (bones && rest) {
          if (bones.rightWrist && rest.rightWrist) bones.rightWrist.rotation.copy(rest.rightWrist);
          if (bones.leftWrist && rest.leftWrist) bones.leftWrist.rotation.copy(rest.leftWrist);
          if (bones.leftUpperArm && rest.leftUpperArm) bones.leftUpperArm.rotation.copy(rest.leftUpperArm);
        }
      }
    };
    if (reloading) frame = requestAnimationFrame(animateReload);
    else {
      view.position.copy(basePosition);
      view.rotation.copy(baseRotation);
    }
    return () => cancelAnimationFrame(frame);
  }, [reloading, weapon]);

  useEffect(() => () => {
    if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    if (hitNumberTimer.current !== null) window.clearTimeout(hitNumberTimer.current);
    if (incomingFlashTimer.current !== null) window.clearTimeout(incomingFlashTimer.current);
    if (damageTimeout.current !== null) window.clearTimeout(damageTimeout.current);
  }, []);

  const selectRef = useRef<(next: Weapon) => void>(() => {});
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return;
      if (event.key === "1") selectRef.current(loadout[0]);
      if (event.key === "2") selectRef.current(loadout[1]);
      if (event.key === "3") selectRef.current(loadout[2]);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const playerHitCooldown = useRef(0);
  useEffect(() => {
    const attackTimer = window.setInterval(() => {
      const camera = cameraRef.current;
      if (!camera || hp <= 0) return;
      const now = performance.now() / 1000;
      if (now < playerHitCooldown.current) return;
      const attackers = targets.current
        .filter(target => {
          if (target.userData.dead) return false;
          const distance = Math.hypot(camera.position.x - target.position.x, camera.position.z - target.position.z);
          const crowdRing = Math.floor(targets.current.indexOf(target) / 8);
          const range = target.userData.kind === "DRONE" ? 5.45 + crowdRing * 0.85 : 4.85 + crowdRing * 0.85;
          return distance <= range && (target.userData.nextAttackAt ?? 0) <= now;
        })
        .sort((a, b) => a.position.distanceTo(camera.position) - b.position.distanceTo(camera.position));
      const attacker = attackers[0];
      if (!attacker) return;

      attacker.userData.nextAttackAt = now + (attacker.userData.kind === "DRONE" ? 2.2 : 2.0);
      if (attacker.userData.kind === "ZOMBIE") {
        const punchDuration = Number(attacker.userData.attackDuration) || 0.65;
        attacker.userData.attackAnimationUntil = now + Math.min(0.9, Math.max(0.35, punchDuration));
        setZombieMotion(attacker, "attack");
      } else if (attacker.userData.kind === "DRONE") {
        const strikeDuration = Number(attacker.userData.attackDuration) || 0.72;
        attacker.userData.attackAnimationUntil = now + Math.min(0.95, Math.max(0.4, strikeDuration));
        setDroneMotion(attacker, "attack");
      }
      playerHitCooldown.current = now + 1.05;
      const worldPos = attacker.position.clone();
      worldPos.y += attacker.userData.kind === "DRONE" ? 1.2 : 1.4;
      const projected = worldPos.project(camera);
      const dx = projected.x;
      const dy = -projected.y;
      const length = Math.hypot(dx, dy) || 1;
      const nx = dx / length;
      const ny = dy / length;
      setDamageArrow({ left: 50 + nx * 34, top: 50 + ny * 34, angle: Math.atan2(ny, nx) * 180 / Math.PI + 90 });
      if (damageTimeout.current !== null) window.clearTimeout(damageTimeout.current);
      damageTimeout.current = window.setTimeout(() => setDamageArrow(null), 900);
      const damage = attacker.userData.kind === "DRONE" ? 12 : attacker.userData.kind === "RIVAL" ? 10 : 8;
      setHp(current => Math.max(0, current - damage));
      setIncomingFlash(true);
      if (incomingFlashTimer.current !== null) window.clearTimeout(incomingFlashTimer.current);
      incomingFlashTimer.current = window.setTimeout(() => setIncomingFlash(false), 430);
      setMessage(hp <= damage ? "YOU ARE DOWN — MATCH OVER" : attacker.userData.kind === "RIVAL" ? "RIVAL STRIKE — DIRECTION MARKED" : "ENEMY ATTACK — DIRECTION MARKED");
    }, 120);
    return () => window.clearInterval(attackTimer);
  }, [mode, hp, wave]);

  useEffect(() => () => {
    stream.current?.getTracks().forEach(track => track.stop());
    if (nativeCameraActive.current) {
      void NativeAR.stopSession().catch(() => undefined);
      nativeCameraActive.current = false;
    }
    if (cameraPreviewActive.current) {
      void CameraPreview.stop().catch(() => undefined);
      cameraPreviewActive.current = false;
    }
    if (deviceOrientationHandler.current) {
      window.removeEventListener("deviceorientation", deviceOrientationHandler.current, true);
      deviceOrientationHandler.current = null;
    }
    document.documentElement.style.backgroundColor = "";
    document.body.style.backgroundColor = "";
    const root = document.getElementById("root");
    if (root) root.style.backgroundColor = "";
  }, []);

  function trackOrientation() {
    const camera = cameraRef.current;
    if (camera) {
      camera.matrixAutoUpdate = true;
      camera.position.set(0, 1.55, 6);
      camera.rotation.set(0, 0, 0);
      camera.fov = 65;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      delete camera.userData.arProjection;
      if (deviceOrientationHandler.current) {
        window.removeEventListener("deviceorientation", deviceOrientationHandler.current, true);
      }
      const zee = new THREE.Vector3(0, 0, 1);
      const euler = new THREE.Euler();
      const q0 = new THREE.Quaternion();
      const q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
      const onOrientation = (event: DeviceOrientationEvent) => {
        if (event.alpha === null || event.beta === null || event.gamma === null) return;
        const screenAngle = (window.screen.orientation?.angle ?? 0) * Math.PI / 180;
        euler.set(
          THREE.MathUtils.degToRad(event.beta),
          THREE.MathUtils.degToRad(event.alpha),
          -THREE.MathUtils.degToRad(event.gamma),
          "YXZ"
        );
        camera.quaternion.setFromEuler(euler);
        camera.quaternion.multiply(q1);
        camera.quaternion.multiply(q0.setFromAxisAngle(zee, -screenAngle));
        camera.updateMatrixWorld(true);
      };
      deviceOrientationHandler.current = onOrientation;
      window.addEventListener("deviceorientation", onOrientation, true);
    }
  }

  async function startCameraOverlayFallback() {
    await CameraPreview.start({
      position: "rear",
      toBack: true,
      width: window.screen.width,
      height: window.screen.height,
      disableAudio: true,
      lockAndroidOrientation: true
    });
    cameraPreviewActive.current = true;
    document.documentElement.style.backgroundColor = "transparent";
    document.body.style.backgroundColor = "transparent";
    const root = document.getElementById("root");
    if (root) root.style.backgroundColor = "transparent";
    trackOrientation();
    setCameraOn(true);
    setArCameraError(false);
    setMessage("CAMERA LIVE — DEVICE-ORIENTATION AR MODE");
  }

  async function switchToSimpleCamera() {
    useSimpleCamera.current = true;
    setSimpleCamera(true);
    try { localStorage.setItem("realstrike-simple-camera", "1"); } catch { /* lasts for this session */ }
    nativeCameraActive.current = false;
    try { await NativeAR.stopSession(); } catch {}
    if (cameraPreviewActive.current) {
      cameraPreviewActive.current = false;
      try { await CameraPreview.stop(); } catch {}
    }
    const camera = cameraRef.current;
    if (camera) delete camera.userData.arProjection;
    // A native start that was still pending never settles once stopped.
    startingCamera.current = false;
    setCameraOn(false);
    await enableCamera();
  }

  async function enableCamera() {
    if (startingCamera.current) return;
    startingCamera.current = true;
    setCameraStarting(true);
    try { await startCamera(); }
    finally { startingCamera.current = false; setCameraStarting(false); }
  }

  async function startCamera() {
    setArCameraError(false);
    setMessage("STARTING AR CAMERA — KEEP THE PHONE STEADY");
    try {
      if (Capacitor.getPlatform() === "android" && !useSimpleCamera.current) {
        const capability = await NativeAR.isSupported().catch(() => ({ supported: false, backend: "unavailable", targetCheck: false }));
        targetCheck.current = capability.targetCheck === true;
        if (!capability.supported) {
          await startCameraOverlayFallback();
          return;
        }
        arGroundPosition.current = null;
        arGroundLocked.current = false;
        arSpawned.current = false;
        nativeCameraActive.current = true;
        document.documentElement.style.backgroundColor = "transparent";
        document.body.style.backgroundColor = "transparent";
        const root = document.getElementById("root");
        if (root) root.style.backgroundColor = "transparent";
        await NativeAR.startSession();
      } else {
        if (!navigator.mediaDevices?.getUserMedia) {
          setArCameraError(true);
          setMessage("AR CAMERA NEEDS HTTPS AND A SUPPORTED CAMERA");
          return;
        }
        stream.current = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 30 } },
          audio: false
        });
        if (video.current) {
          video.current.srcObject = stream.current;
          await video.current.play();
        }
        if (Capacitor.getPlatform() === "android") {
          targetCheck.current = false;
          for (const element of [document.documentElement, document.body, document.getElementById("root")]) {
            if (element) element.style.backgroundColor = "";
          }
          trackOrientation();
        }
      }
      setCameraOn(true);
      setArCameraError(false);
      setMessage("AR CAMERA ACTIVE — SCANNING YOUR REAL-WORLD SPACE");
    } catch (error) {
      if (nativeCameraActive.current) {
        nativeCameraActive.current = false;
        try { await NativeAR.stopSession(); } catch {}
      }
      if (Capacitor.getPlatform() === "android" && !cameraPreviewActive.current) {
        try {
          await startCameraOverlayFallback();
          return;
        } catch (fallbackError) {
          console.error("[realstrike] camera overlay fallback failed", fallbackError);
        }
      }
      const detail = error instanceof Error ? error.message : "permission denied or camera unavailable";
      setArCameraError(true);
      setMessage("AR PAUSED — CAMERA UNAVAILABLE: " + detail.slice(0, 42).toUpperCase());
    }
  }

  weaponRef.current = weapon;
  useEffect(() => {
    for (const name of ["range-floor", "range-grid"]) {
      const object = sceneRef.current?.getObjectByName(name);
      if (object) object.visible = !cameraOn;
    }
  }, [cameraOn, playerCount]);
  const audio = useRef<AudioContext | null>(null);
  /** Short synthesized gunshot, so no audio files are needed. */
  function shotSound(kind: Weapon) {
    try {
      const ctx = (audio.current ??= new AudioContext());
      void ctx.resume();
      const length = getWeaponStats(kind).auto ? 0.09 : getWeaponStats(kind).capacity <= 8 ? 0.45 : 0.18;
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
      const source = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = getWeaponStats(kind).capacity <= 8 ? 1300 : 2600;
      source.buffer = buffer;
      source.connect(filter).connect(ctx.destination);
      source.start();
    } catch (error) { console.warn("[realstrike] sound unavailable", error); }
  }
  useEffect(() => () => { void audio.current?.close(); }, []);
  useEffect(() => {
    if (!autoCamera) return;
    const timer = window.setTimeout(() => { void enableCamera(); }, 350);
    return () => window.clearTimeout(timer);
  }, [autoCamera]);

  /** Which rival the camera-confirmed person most likely is. */
  function likelyRival(): string | null {
    if (!channel) return null;
    const now = performance.now();
    const ids = new Set<string>();
    Object.entries(channel.presenceState()).forEach(([key, entries]) => {
      (entries as Array<{ user_id?: string }>).forEach(entry => ids.add(entry.user_id ?? key));
    });
    const alive = [...ids].filter(id => id !== playerId && !processedEliminations.current.has(id) &&
      now - (lastTick.current.get(id) ?? now) <= 5000);
    if (alive.length <= 1) return alive[0] ?? null;
    // Several rivals: take the one GPS puts closest to the line of fire.
    const ray = raycaster.current.ray;
    const miss = (id: string) => {
      const avatar = remotePlayers.current.get(id);
      return avatar ? ray.distanceToPoint(avatar.position.clone().setY(ray.origin.y)) : Infinity;
    };
    return alive.sort((a, b) => miss(a) - miss(b))[0];
  }

  async function confirmHit(stats: ReturnType<typeof getWeaponStats>) {
    const point = { x: (aim.current.x + 1) / 2, y: (1 - aim.current.y) / 2 };
    const spot = { left: point.x * 100, top: point.y * 100 };
    // Automatic fire reuses a very recent answer instead of queueing checks.
    if (!lastCheck.current || performance.now() - lastCheck.current.at > 200) {
      lastCheck.current = { at: performance.now(), result: NativeAR.checkTarget(point).then(reply => reply.result, () => "none" as const) };
    }
    const result = await lastCheck.current.result;
    const victimId = result === "none" ? null : likelyRival();
    if (!channel || !victimId || hpRef.current <= 0) { setMessage("NO CLEAR SHOT — YOU MUST SEE YOUR TARGET"); return; }
    const headshot = result === "head";
    const damage = headshot ? stats.headshot : stats.damage;
    void channel.send({ type: "broadcast", event: "pvp_hit", payload: { targetPlayerId: victimId, shooterId: playerId, damage } });
    setHitNumber({ ...spot, damage, headshot, key: performance.now() });
    if (hitNumberTimer.current !== null) window.clearTimeout(hitNumberTimer.current);
    hitNumberTimer.current = window.setTimeout(() => setHitNumber(null), 850);
    setMessage(headshot ? "PLAYER HEADSHOT" : "PLAYER HIT");
  }

  const fire = useCallback(() => {
    const now = performance.now();
    const stats = getWeaponStats(weapon);
    if (reloading || now - lastShot.current < stats.cooldown) return;
    lastShot.current = now;
    const cycleClip = weapon === "pistol" || weapon === "pistolsilencer" ? "slide-open"
      : weapon === "machinegun" ? "charge-open"
      : weapon === "sniper" || weapon === "snipersand" ? "bolt-open" : null;
    if (cycleClip) {
      playGunAnimation(weaponView.current, [cycleClip]);
      const closeClip = cycleClip.replace("-open", "-close");
      window.setTimeout(() => playGunAnimation(weaponView.current, [closeClip]), weapon.startsWith("sniper") ? 150 : 75);
    }
    weaponRecoil.current = Math.min(0.17, weaponRecoil.current + (stats.recoilScale ?? 1) * (stats.scope ? 0.13 : stats.capacity <= 8 ? 0.095 : 0.065));
    if (ammo <= 0) { setMessage(reserveAmmo > 0 ? "MAGAZINE EMPTY — RELOAD" : "NO AMMUNITION — FIND AN AMMO CACHE"); return; }
    setAmmo(a => Math.max(0, a - 1));
    shotSound(weapon);
    const flash = muzzleFlashRef.current;
    if (flash) {
      flash.intensity = 5.5;
      window.setTimeout(() => { if (muzzleFlashRef.current === flash) flash.intensity = 0; }, 48);
    }
    navigator.vibrate?.(25);
    const scene = sceneRef.current;
    if (!scene) return;
    const camera = cameraRef.current;
    if (!camera) return;
    raycaster.current.setFromCamera(aim.current, camera);
    const live = targets.current.filter(t => !t.userData.dead);
    const hits = raycaster.current.intersectObjects(live, true);
    const cameraConfirms = mode === "battle" && targetCheck.current && nativeCameraActive.current;
    const playerHits = mode === "battle" && !cameraConfirms
      ? raycaster.current.intersectObjects(Array.from(remotePlayers.current.values()).filter(avatar => avatar.visible), true)
          .filter(hit => typeof hit.object.userData.remotePlayerId === "string")
      : [];
    const playerHit = playerHits[0];
    const playerHitFirst = !!playerHit && (!hits[0] || playerHit.distance < hits[0].distance);
    const firstHit = playerHitFirst ? playerHit : hits[0];
    const muzzle = weaponView.current ? muzzlePosition(weaponView.current, camera) : camera.getWorldPosition(new THREE.Vector3());
    const shotEnd = firstHit?.point.clone() ?? camera.position.clone().addScaledVector(raycaster.current.ray.direction, 22);
    shotEffects(scene, camera, muzzle, shotEnd, !!firstHit);
    // Automatic fire shares about every third round, to stay within realtime message limits.
    if (channel && playerId && now - lastShotSent.current >= 250) {
      lastShotSent.current = now;
      const enemy = hits[0]?.object.userData.target || hits[0]?.object.parent;
      void channel.send({
        type: "broadcast",
        event: "player_shot",
        payload: {
          shooterId: playerId, mode,
          targetPlayerId: playerHitFirst ? String(playerHit.object.userData.remotePlayerId) : undefined,
          targetId: !playerHitFirst && mode === "survival" ? enemy?.userData.targetId : undefined
        }
      });
    }
    if (cameraConfirms) {
      void confirmHit(stats);
      return;
    }
    if (playerHitFirst && playerHit) {
      const victimId = String(playerHit.object.userData.remotePlayerId);
      const isHeadshot = playerHit.object.userData.hitZone === "head";
      const damage = isHeadshot ? stats.headshot : stats.damage;
      if (channel && victimId !== playerId) {
        void channel.send({
          type: "broadcast",
          event: "pvp_hit",
          payload: { targetPlayerId: victimId, shooterId: playerId, damage }
        });
      }
      const projectedHit = playerHit.point.clone().project(camera);
      setHitNumber({
        left: THREE.MathUtils.clamp((projectedHit.x * 0.5 + 0.5) * 100, 5, 95),
        top: THREE.MathUtils.clamp((-projectedHit.y * 0.5 + 0.5) * 100, 8, 88),
        damage,
        headshot: isHeadshot,
        key: performance.now()
      });
      if (hitNumberTimer.current !== null) window.clearTimeout(hitNumberTimer.current);
      hitNumberTimer.current = window.setTimeout(() => setHitNumber(null), 850);
      setMessage(isHeadshot ? "PLAYER HEADSHOT" : "PLAYER HIT");
      return;
    }
    if (!hits.length) { setMessage("SHOT MISSED — ADJUST YOUR AIM"); return; }
    const target = (hits[0].object.userData.target || hits[0].object.parent) as Target;
    if (!target || target.userData.dead) return;
    const isHeadshot = hits[0].object.userData.hitZone === "head";
    const damage = isHeadshot ? stats.headshot : stats.damage;
    const hitCamera = cameraRef.current;
    if (hitCamera) {
      const hitPosition = target.position.clone();
      hitPosition.y += 2.55;
      const projectedHit = hitPosition.project(hitCamera);
      if (projectedHit.z > -1 && projectedHit.z < 1) {
        setHitNumber({
          left: THREE.MathUtils.clamp((projectedHit.x * 0.5 + 0.5) * 100, 5, 95),
          top: THREE.MathUtils.clamp((-projectedHit.y * 0.5 + 0.5) * 100, 8, 88),
          damage,
          headshot: isHeadshot,
          key: performance.now()
        });
        if (hitNumberTimer.current !== null) window.clearTimeout(hitNumberTimer.current);
        hitNumberTimer.current = window.setTimeout(() => setHitNumber(null), 850);
      }
    }
    if (stats.blast) {
      for (const other of targets.current) {
        if (other === target || other.userData.dead || other.position.distanceTo(target.position) > stats.blast) continue;
        other.userData.hp -= 80;
        if (other.userData.hp > 0 && other.userData.kind === "ZOMBIE") {
          other.userData.hitUntil = performance.now() / 1000 + 0.38;
          setZombieMotion(other, "hit");
        } else if (other.userData.hp > 0 && other.userData.kind === "DRONE") {
          other.userData.hitUntil = performance.now() / 1000 + 0.32;
          setDroneMotion(other, "hit");
        }
        if (channel && mode === "survival") void channel.send({ type: "broadcast", event: "pve_hit", payload: { targetId: other.userData.targetId, damage: 80, playerId } });
        if (other.userData.hp <= 0) {
          markTargetDead(other);
          setScore(s => s + 100);
          setKills(k => k + 1);
          onKill?.(other.userData.kind);
        }
      }
      setExplosion(true);
      window.setTimeout(() => setExplosion(false), 420);
    }
    if (channel && mode === "survival") void channel.send({ type: "broadcast", event: "pve_hit", payload: { targetId: target.userData.targetId, damage, playerId } });
    target.userData.hp -= damage;
    if (target.userData.hp > 0 && target.userData.kind === "ZOMBIE") {
      target.userData.hitUntil = performance.now() / 1000 + 0.38;
      setZombieMotion(target, "hit");
    } else if (target.userData.hp > 0 && target.userData.kind === "DRONE") {
      target.userData.hitUntil = performance.now() / 1000 + 0.32;
      setDroneMotion(target, "hit");
    }
    if (target.userData.healthFill) {
      const ratio = Math.max(0,target.userData.hp / target.userData.maxHp);
      target.userData.healthFill.scale.x = ratio;
      target.userData.healthFill.position.x = -0.36 * (1-ratio);
      (target.userData.healthFill.material as THREE.MeshBasicMaterial).color.set(ratio > 0.5 ? 0x49d17d : ratio > 0.25 ? 0xffc247 : 0xff4141);
    }
    if (target.userData.hp <= 0) {
      markTargetDead(target);
      setScore(s => s + (target.userData.kind === "DRONE" ? 150 : target.userData.kind === "RIVAL" ? 200 : 100));
      setKills(k => k + 1);
      onKill?.(target.userData.kind);
      setMessage(`${isHeadshot ? "HEADSHOT" : "ELIMINATED"} — ${target.userData.kind} DOWN`);
      const remaining = targets.current.filter(t => !t.userData.dead).length;
      if (remaining === 0 && mode === "survival") {
        setWave(w => w + 1);
        setMessage("WAVE CLEARED — NEXT WAVE INCOMING");
      } else if (remaining === 0) {
        setMessage("RANGE CLEARED — RESET TO PLAY AGAIN");
      }
    } else {
      setMessage(`${isHeadshot ? "HEADSHOT" : "BODY HIT"} — ${damage} DAMAGE · ${target.userData.hp} HP LEFT`);
    }
  }, [ammo, weapon, mode, reloading, reserveAmmo, onKill, channel, playerId]);

  selectRef.current = selectWeapon;
  fireRef.current = fire;
  const releaseTrigger = () => {
    if (trigger.current !== null) window.clearInterval(trigger.current);
    trigger.current = null;
  };
  const pullTrigger = () => {
    releaseTrigger();
    fireRef.current();
    if (getWeaponStats(weapon).auto) trigger.current = window.setInterval(() => fireRef.current(), getWeaponStats(weapon).cooldown + 5);
  };
  useEffect(() => releaseTrigger, [weapon]);

  const joystickDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    joystickMove(event);
  };
  const joystickMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const max = 43;
    const distance = Math.hypot(dx, dy) || 1;
    const scale = Math.min(1, max / distance);
    const x = Math.max(-1, Math.min(1, dx / max * scale));
    const y = Math.max(-1, Math.min(1, dy / max * scale));
    if (aimControlModeRef.current === "stick") {
      aim.current.set(x, -y);
      setAimPoint({ x: 50 + x * 42, y: 50 + y * 42 });
    }
    const knob = event.currentTarget.querySelector(".joystick-knob") as HTMLElement | null;
    if (knob) knob.style.transform = "translate(" + (dx * scale) + "px, " + (dy * scale) + "px)";
  };
  const joystickUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const knob = event.currentTarget.querySelector(".joystick-knob") as HTMLElement | null;
    if (knob) knob.style.transform = "translate(0, 0)";
    if (aimControlModeRef.current === "stick") {
      aim.current.set(0, 0);
      setAimPoint({ x: 50, y: 50 });
    }
  };

  function throwGrenade() {
    if (grenades <= 0 || grenadeThrowing || hp <= 0) return;
    setGrenades(n => n - 1);
    setGrenadeThrowing(true);
    setMessage("GRENADE OUT — CLEAR THE BLAST ZONE");
  }

  function detonateGrenade() {
    setGrenadeThrowing(false);
    setExplosion(true);
    const camera = cameraRef.current;
    if (camera) {
      const direction = new THREE.Vector3(aim.current.x, aim.current.y, 0.5).unproject(camera).sub(camera.position).normalize();
      const blastPoint = camera.position.clone().add(direction.multiplyScalar(10));
      targets.current.forEach(target => {
        if (target.userData.dead) return;
        if (target.position.distanceTo(blastPoint) < 3.2) {
          if (channel && mode === "survival") void channel.send({ type: "broadcast", event: "pve_hit", payload: { targetId: target.userData.targetId, damage: 80, playerId } });
          target.userData.hp -= 80;
          if (target.userData.hp > 0 && target.userData.kind === "ZOMBIE") {
            target.userData.hitUntil = performance.now() / 1000 + 0.38;
            setZombieMotion(target, "hit");
          } else if (target.userData.hp > 0 && target.userData.kind === "DRONE") {
            target.userData.hitUntil = performance.now() / 1000 + 0.32;
            setDroneMotion(target, "hit");
          }
          if (target.userData.healthFill) {
            const ratio = Math.max(0,target.userData.hp / target.userData.maxHp);
            target.userData.healthFill.scale.x = ratio;
            target.userData.healthFill.position.x = -0.36 * (1-ratio);
            (target.userData.healthFill.material as THREE.MeshBasicMaterial).color.set(ratio > 0.5 ? 0x49d17d : ratio > 0.25 ? 0xffc247 : 0xff4141);
          }
          if (target.userData.hp <= 0) {
            markTargetDead(target);
            setScore(value => value + (target.userData.kind === "DRONE" ? 150 : target.userData.kind === "RIVAL" ? 200 : 100));
            setKills(value => value + 1);
            onKill?.(target.userData.kind);
          }
        }
      });
    }
    setMessage("GRENADE DETONATED — BLAST DAMAGE DEALT");
    window.setTimeout(() => setExplosion(false), 420);
  }

  function reload() {
    if (reloading || ammo >= getWeaponStats(weapon).capacity || reserveAmmo <= 0 || hp <= 0) return;
    playGunAnimation(weaponView.current, ["magazine-open", "slide-open", "charge-open", "bolt-open"]);
    window.setTimeout(() => {
      playGunAnimation(weaponView.current, ["magazine-close", "slide-close", "charge-close", "bolt-close"]);
    }, Math.round(getWeaponStats(weapon).reload * 0.52));
    setReloading(true);
    setMessage("RELOADING — COVER YOURSELF");
    if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    reloadTimer.current = window.setTimeout(() => {
      const needed = getWeaponStats(weapon).capacity - ammo;
      const loaded = Math.min(needed, reserveAmmo);
      setAmmo(current => Math.min(getWeaponStats(weapon).capacity, current + loaded));
      setReserveAmmo(current => Math.max(0, current - loaded));
      setReloading(false);
      setMessage("MAGAZINE READY — " + loaded + " ROUNDS LOADED");
    }, getWeaponStats(weapon).reload);
  }

  function changeMode(next: Mode) {
    setMode(next);
    setWave(1);
    setScore(0);
    setKills(0);
    processedEliminations.current.clear();
    const activePlayerIds = new Set<string>();
    if (channel) Object.entries(channel.presenceState()).forEach(([key, entries]) => {
      (entries as Array<{ user_id?: string }>).forEach(entry => activePlayerIds.add(entry.user_id ?? key));
    });
    remotePlayers.current.forEach((avatar, id) => { avatar.visible = activePlayerIds.has(id); });
    setRemoteAliveCount(Math.max(0, [...activePlayerIds].filter(id => id !== playerId).length));
    setHp(100);
    hpRef.current = 100;
    setDamageArrow(null);
    setGrenades(2);
    magazines.current = {};
    setAmmo(getWeaponStats(weapon).capacity);
    setReserveAmmo(getWeaponStats(weapon).capacity * 4);
    setReloading(false);
    if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    setGrenadeThrowing(false);
    setExplosion(false);
    setAimMode(false);
    setMessage(next === "survival" ? "SURVIVAL — CLEAR THE ZOMBIE AND DRONE WAVES" : "BATTLE ROYALE — OUTLAST THE RIVALS");
  }

  async function toggleCamera() {
    // AR is mandatory. Retry camera startup when unavailable; never switch to a 3D range.
    if (!cameraOn) await enableCamera();
  }
  return <main data-survival-assets={zombiesReady ? "ready" : "loading"} className={(cameraOn || cameraStarting) && !simpleCamera && Capacitor.isNativePlatform() ? "app match-app native-camera-live" : "app match-app"}>
    <header className="match-header">
      <div className="brand"><span className="mark">R</span><div><b>REALSTRIKE</b><small>TACTICAL OPERATIONS</small></div></div>
      <div className="match-top-right">{onExit && <button className="match-menu" aria-label="Leave match" onClick={onExit}>✕</button>}</div>
    </header>
    <section className="arena match-arena">
      <video ref={video} autoPlay playsInline muted className={cameraOn ? "camera live" : "camera"} />
      <div ref={mount} className="three-view" />
      {Capacitor.getPlatform() === "android" && !simpleCamera && <button className="camera-switch" onClick={() => void switchToSimpleCamera()}>BLACK SCREEN? TAP HERE</button>}
      {!cameraOn && cameraStarting && <div className="camera-starting" role="status">STARTING CAMERA · POINT AT THE FLOOR AND MOVE SLOWLY</div>}
      {!cameraOn && !cameraStarting && <div className="ar-recovery-overlay" role="status" style={{ position: "absolute", inset: 0, zIndex: 10, display: "grid", placeItems: "center", padding: 24, background: "linear-gradient(180deg,rgba(3,8,13,.68),rgba(3,8,13,.9))", color: "#f2f5f5", textAlign: "center" }}><div style={{ maxWidth: 360, padding: 22, border: "1px solid rgba(225,190,98,.5)", background: "rgba(7,16,24,.94)", boxShadow: "0 12px 40px #0009" }}><div style={{ color: "#e7c15b", fontSize: 11, fontWeight: 900, letterSpacing: 2 }}>REALSTRIKE · AR SYSTEM</div><h2 style={{ margin: "12px 0 8px", fontSize: 21, letterSpacing: 1 }}>REAL-WORLD AR PAUSED</h2><p style={{ margin: "0 0 16px", color: "#c0cbd0", fontSize: 13, lineHeight: 1.6 }}>{arCameraError ? "The camera or AR tracking could not start. Allow camera permission, then retry. Your match stays in AR mode." : "Enable the camera to place enemies in your real surroundings. The match will not switch to a fake 3D range."}</p><button onClick={toggleCamera} style={{ padding: "12px 18px", border: "1px solid #e7c15b", background: "#352b17", color: "#ffe39a", fontWeight: 900, letterSpacing: 1 }}>RETRY AR CAMERA</button></div></div>}
      <div className="match-label"><b>{mode === "survival" ? "SURVIVAL OPS" : "BATTLE ROYALE"}</b><span>SECTOR 07</span></div>
      <div className="top-hud">
        <div className="health"><small>PLAYER HEALTH</small><strong>{hp} HP</strong><div className="bar"><span style={{ width: hp + "%" }} /></div></div>
        <div className="score"><small>{mode === "survival" ? "WAVE " + wave : "RIVALS ELIMINATED"}</small><strong>{mode === "survival" ? String(wave).padStart(2, "0") : kills.toString().padStart(2, "0")}</strong>{mode === "battle" && <small className="points">ALIVE {remoteAliveCount + (hp > 0 ? 1 : 0)}</small>}<small className="points">SCORE {score.toString().padStart(5, "0")}</small></div>
      </div>
      {aimMode && getWeaponStats(weapon).scope && <div className="sniper-scope" aria-label="Sniper scope, approximately four-times virtual magnification"><div className="scope-reticle"><i /><b /><em /></div><span className="scope-magnification">4× OPTIC</span><span className="scope-range">RANGE VIEW</span></div>}
      <div className="crosshair" style={{ left: aimPoint.x + "%", top: aimPoint.y + "%" }}><span /><span /></div>
      {hitNumber && <div key={"mark" + hitNumber.key} className={hitNumber.headshot ? "hit-marker headshot" : "hit-marker"} style={{ left: aimPoint.x + "%", top: aimPoint.y + "%" }} aria-hidden="true" />}
      {streakBanner && <div key={streakBanner} className="streak-banner" role="status">{streakBanner}</div>}
      {killFeed.length > 0 && <ul className="kill-feed">{killFeed.map(item => <li key={item.key}>{item.text}</li>)}</ul>}
      {incomingFlash && <div className="incoming-damage-flash" aria-label="You have been hit" />}
      {hitNumber && <div key={hitNumber.key} className={hitNumber.headshot ? "damage-number headshot" : "damage-number"} style={{left: hitNumber.left + "%", top: hitNumber.top + "%"}}><strong>{hitNumber.damage}</strong><small>{hitNumber.headshot ? "HEADSHOT" : "DAMAGE"}</small></div>}
      {damageArrow && <div className="damage-arrow" style={{ left: damageArrow.left + "%", top: damageArrow.top + "%", transform: `translate(-50%,-50%) rotate(${damageArrow.angle}deg)` }} aria-label="Incoming damage direction"><span /></div>}
      <div className="bottom-hud"><span>{message}</span><span>{cameraOn ? "AR CAMERA LIVE" : "AR CAMERA REQUIRED"} · {movementState} {movementSpeed.toFixed(1)} m/s</span></div>
      <button className="aim-control-toggle" style={{ position: "absolute", left: 14, bottom: 86, zIndex: 12, padding: "9px 12px", border: "1px solid rgba(120,190,220,.65)", borderRadius: 8, background: "rgba(7,16,24,.86)", color: "#e8f5ff", fontSize: 10, fontWeight: 800, letterSpacing: 1 }} onClick={() => { const next = aimControlMode === "stick" ? "tilt" : "stick"; setAimControlMode(next); aimControlModeRef.current = next; aim.current.set(0, 0); setAimPoint({ x: 50, y: 50 }); }}>AIM: {aimControlMode === "stick" ? "JOYSTICK" : "PHONE TILT"}</button>
      <div className="touch-joystick" style={{ opacity: aimControlMode === "stick" ? 1 : 0.35, pointerEvents: aimControlMode === "stick" ? "auto" : "none" }} onPointerDown={joystickDown} onPointerMove={joystickMove} onPointerUp={joystickUp} onPointerCancel={joystickUp} aria-label="Aim control"><div className="joystick-arrows">⌖</div><div className="joystick-knob" /></div>
      <div className="touch-actions"><button className={aimMode ? "touch-btn aim active" : "touch-btn aim"} onClick={() => setAimMode(value => !value)}><span className="aim-glyph">⌖</span><small>{aimMode ? "AIM ON" : "AIM"}</small></button><button className={cameraOn ? "touch-btn camera-toggle active" : "touch-btn camera-toggle"} onClick={toggleCamera} disabled={cameraOn}><span className="camera-glyph">◉</span><small>{cameraOn ? "AR LIVE" : "ENABLE AR"}</small></button><button className="touch-btn grenade" onClick={throwGrenade} disabled={grenades <= 0 || grenadeThrowing}><span className="grenade-glyph">●</span><small>GRENADE {grenades}</small></button><button className="touch-btn shoot" onPointerDown={pullTrigger} onPointerUp={releaseTrigger} onPointerLeave={releaseTrigger} onPointerCancel={releaseTrigger} onContextMenu={e => e.preventDefault()} disabled={hp <= 0}><span className="shoot-glyph">◎</span><small>FIRE</small></button></div>
      {grenadeThrowing && <div className="grenade-projectile" onAnimationEnd={detonateGrenade}><span /></div>}
      {explosion && <div className="grenade-blast" /> }
    </section>
    <section className="controls match-controls">
      {!modeLocked && <div className="mode-tabs match-mode-tabs">
        <button className={mode === "survival" ? "active" : ""} onClick={() => changeMode("survival")}>SURVIVAL</button>
        <button className={mode === "battle" ? "active" : ""} onClick={() => changeMode("battle")}>BATTLE ROYALE</button>
      </div>}
      <div className="weapon-row match-weapon-row">{loadout.map((w, i) => <button key={w} onClick={() => selectWeapon(w)} className={weapon === w ? "weapon selected" : "weapon"}><span className="weapon-key">{i + 1}</span> {getWeaponStats(w).label}<small>{getWeaponStats(w).damage} BODY / {getWeaponStats(w).headshot} HEAD</small></button>)}</div>
      <div className={reloading ? "ammo-row match-ammo-row is-reloading" : "ammo-row match-ammo-row"}><span>{getWeaponStats(weapon).label}</span><strong>{ammo} / {getWeaponStats(weapon).capacity}</strong><small className="reserve-count">+{reserveAmmo}</small><button className="reload" onClick={reload} disabled={reloading || ammo >= getWeaponStats(weapon).capacity || reserveAmmo <= 0}>{reloading ? "RELOADING..." : "RELOAD"}</button></div>
      <div className="action-row match-action-row"><button className="secondary" onClick={toggleCamera} disabled={cameraOn}>{cameraOn ? "AR CAMERA LIVE" : "ENABLE AR CAMERA"}</button><button className="fire" onClick={fire} disabled={hp <= 0}>FIRE</button></div>
      {hp <= 0 && <button className="restart" onClick={() => changeMode(mode)}>RESTART {mode === "survival" ? "SURVIVAL" : "BATTLE ROYALE"}</button>}
      <p className="notice">AR-only gameplay: enemies and connected rivals appear in the tracked real-world camera view. If camera permission or tracking fails, the match pauses on the AR recovery screen; it never loads a synthetic training range. Reloading transfers rounds from reserve ammunition. Shared AR anchors and server-authoritative combat validation remain release requirements.</p>
    </section>
  </main>;
}
