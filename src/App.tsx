import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import * as THREE from "three";
import { Capacitor } from "@capacitor/core";
import { CameraPreview } from "@capacitor-community/camera-preview";

type Mode = "survival" | "battle";
type Weapon = "PISTOL" | "AR" | "SNIPER";
type Target = THREE.Group & { userData: { hp: number; maxHp: number; dead: boolean; kind: string } };
type DamageArrow = { left: number; top: number; angle: number };

const WEAPONS: Record<Weapon, { damage: number; headshot: number; capacity: number; cooldown: number; label: string }> = {
  PISTOL: { damage: 25, headshot: 50, capacity: 12, cooldown: 380, label: "SIDEARM" },
  AR: { damage: 20, headshot: 40, capacity: 30, cooldown: 115, label: "ASSAULT RIFLE" },
  SNIPER: { damage: 75, headshot: 150, capacity: 5, cooldown: 850, label: "SNIPER RIFLE" }
};

export function Game() {
  const mount = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const nativeCameraActive = useRef(false);
  const targets = useRef<Target[]>([]);
  const raycaster = useRef(new THREE.Raycaster());
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const damageTimeout = useRef<number | null>(null);
  const aim = useRef(new THREE.Vector2(0, 0));
  const lastShot = useRef(0);
  const [aimMode, setAimMode] = useState(false);
  const [movementSpeed, setMovementSpeed] = useState(0);
  const [movementState, setMovementState] = useState("STATIONARY");
  const [grenades, setGrenades] = useState(2);
  const [grenadeThrowing, setGrenadeThrowing] = useState(false);
  const [explosion, setExplosion] = useState(false);
  const [mode, setMode] = useState<Mode>("survival");
  const [weapon, setWeapon] = useState<Weapon>("PISTOL");
  const [cameraOn, setCameraOn] = useState(false);
  const [hp, setHp] = useState(100);
  const [damageArrow, setDamageArrow] = useState<DamageArrow | null>(null);
  const [score, setScore] = useState(0);
  const [ammo, setAmmo] = useState(WEAPONS.PISTOL.capacity);
  const [message, setMessage] = useState("RANGE HOT — TAP A TARGET, THEN FIRE");
  const [aimPoint, setAimPoint] = useState({ x: 50, y: 50 });
  const [wave, setWave] = useState(1);
  const [kills, setKills] = useState(0);

  useEffect(() => {
    if (!navigator.geolocation) { setMovementState("GPS UNAVAILABLE"); return; }
    const watchId = navigator.geolocation.watchPosition(
      position => {
        const speed = typeof position.coords.speed === "number" && Number.isFinite(position.coords.speed) ? Math.max(0, position.coords.speed) : 0;
        setMovementSpeed(speed);
        setMovementState(speed < 0.35 ? "STATIONARY" : speed < 2.0 ? "WALKING" : "RUNNING");
      },
      () => setMovementState("MOVEMENT PERMISSION NEEDED"),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);
  const spawnTargets = useCallback((scene: THREE.Scene, count: number) => {
    targets.current.forEach(t => scene.remove(t));
    targets.current = [];
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group() as Target;
      const drone = mode === "survival" && i % 3 === 2;
      const rival = mode === "battle";
      const kind = rival ? "RIVAL" : drone ? "DRONE" : "ZOMBIE";
      const maxHp = drone ? 120 : rival ? 110 : 100;
      g.userData = { hp: maxHp, maxHp, dead: false, kind };
      const bodyMat = new THREE.MeshStandardMaterial({ color: drone ? 0xc18b43 : rival ? 0xb94d59 : 0x4d9b72, roughness: 1 });
      const body = new THREE.Mesh(drone ? new THREE.OctahedronGeometry(0.48, 0) : new THREE.CapsuleGeometry(0.34, 0.75, 3, 6), bodyMat);
      body.position.y = drone ? 1.15 : 0.72;
      body.userData.target = g;
      body.userData.hitZone = "body";
      g.add(body);
      if (!drone) {
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshStandardMaterial({ color: 0xb9a18a }));
        head.position.y = 1.42;
        head.userData.target = g;
        head.userData.hitZone = "head";
        g.add(head);
      } else {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.63, 0.045, 4, 12), new THREE.MeshStandardMaterial({ color: 0xe3b35e }));
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 1.15;
        ring.userData.target = g;
        g.add(ring);
      }
      g.position.set((i - (count - 1) / 2) * 1.55, 0, -4 - (i % 2) * 1.2);
      scene.add(g);
      targets.current.push(g);
    }
  }, [mode]);

  const sceneRef = useRef<THREE.Scene | null>(null);
  useEffect(() => {
    if (!mount.current) return;
    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 80);
    cameraRef.current = camera;
    camera.position.set(0, 1.55, 6);
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "low-power" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.15));
    renderer.setSize(mount.current.clientWidth, mount.current.clientHeight);
    camera.fov = aimMode ? 43 : 65;
    camera.updateProjectionMatrix();
    renderer.domElement.style.touchAction = "none";
    mount.current.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x344455, 2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.1);
    keyLight.position.set(-3, 6, 4);
    scene.add(keyLight);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshBasicMaterial({ color: 0x18252b, transparent: true, opacity: 0.28 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.05;
    scene.add(floor);
    const grid = new THREE.GridHelper(30, 30, 0x477568, 0x30433f);
    grid.position.y = 0;
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMaterials.forEach(m => { (m as THREE.Material & { transparent?: boolean; opacity?: number }).transparent = true; (m as THREE.Material & { opacity?: number }).opacity = 0.28; });
    scene.add(grid);
    spawnTargets(scene, 5);

    const placeAim = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      aim.current.set(x * 2 - 1, -(y * 2 - 1));
      setAimPoint({ x: x * 100, y: y * 100 });
    };
    renderer.domElement.addEventListener("pointerdown", placeAim);
    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      const now = performance.now() * 0.001;
      targets.current.forEach((target, index) => {
        if (target.userData.dead) return;
        if (target.userData.kind === "DRONE") {
          target.position.y = 0.08 + Math.sin(now * 2.2 + index) * 0.09;
          target.rotation.y += 0.006;
        } else {
          target.rotation.y = Math.sin(now * 0.55 + index * 1.7) * 0.08;
        }
      });
      renderer.render(scene, camera);
    };
    animate();
    const resize = () => {
      if (!mount.current) return;
      camera.aspect = mount.current.clientWidth / mount.current.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(mount.current.clientWidth, mount.current.clientHeight);
    };
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      renderer.domElement.removeEventListener("pointerdown", placeAim);
      renderer.dispose();
      if (mount.current?.contains(renderer.domElement)) mount.current.removeChild(renderer.domElement);
      scene.traverse(o => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          const m = o.material;
          if (Array.isArray(m)) m.forEach(x => x.dispose()); else m.dispose();
        }
      });
      sceneRef.current = null;
      cameraRef.current = null;
      targets.current = [];
    };
  }, [spawnTargets, aimMode]);

  useEffect(() => {
    if (sceneRef.current) spawnTargets(sceneRef.current, mode === "survival" ? Math.min(4 + wave, 8) : 5);
  }, [mode, wave, spawnTargets]);

  useEffect(() => {
    setAmmo(WEAPONS[weapon].capacity);
  }, [weapon]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return;
      if (event.key === "1") setWeapon("PISTOL");
      if (event.key === "2") setWeapon("AR");
      if (event.key === "3") setWeapon("SNIPER");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const attackTimer = window.setInterval(() => {
      const camera = cameraRef.current;
      const active = targets.current.filter(t => !t.userData.dead);
      if (!camera || !active.length || hp <= 0) return;
      const attacker = active[Math.floor(Math.random() * active.length)];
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
      setMessage(hp <= damage ? "YOU ARE DOWN — MATCH OVER" : attacker.userData.kind === "RIVAL" ? "RIVAL ATTACK — DIRECTION MARKED" : "INCOMING HIT — DIRECTION MARKED");
    }, mode === "survival" ? 4200 : 3600);
    return () => window.clearInterval(attackTimer);
  }, [mode, hp, wave]);

  useEffect(() => () => {
    stream.current?.getTracks().forEach(track => track.stop());
    if (nativeCameraActive.current) {
      void CameraPreview.stop().catch(() => undefined);
      nativeCameraActive.current = false;
    }
    document.documentElement.style.backgroundColor = "";
    document.body.style.backgroundColor = "";
    const root = document.getElementById("root");
    if (root) root.style.backgroundColor = "";
  }, []);

  async function enableCamera() {
    try {
      if (Capacitor.isNativePlatform()) {
        await CameraPreview.start({
          position: "rear",
          width: Math.max(1, Math.round(window.innerWidth)),
          height: Math.max(1, Math.round(window.innerHeight)),
          x: 0,
          y: 0,
          enableOpacity: true,
          disableAudio: true
        });
        nativeCameraActive.current = true;
        document.documentElement.style.backgroundColor = "transparent";
        document.body.style.backgroundColor = "transparent";
        const root = document.getElementById("root");
        if (root) root.style.backgroundColor = "transparent";
      } else {
        if (!navigator.mediaDevices?.getUserMedia) {
          setMessage("CAMERA NEEDS HTTPS AND A SUPPORTED BROWSER");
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
      }
      setCameraOn(true);
      setMessage("CAMERA ACTIVE — STAY IN A CLEAR, PRIVATE PLAY AREA");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "permission denied or camera unavailable";
      setMessage("CAMERA FAILED — " + detail.slice(0, 54).toUpperCase());
    }
  }

  const fire = useCallback(() => {
    const now = performance.now();
    const stats = WEAPONS[weapon];
    if (now - lastShot.current < stats.cooldown) return;
    lastShot.current = now;
    if (ammo <= 0) { setMessage("MAGAZINE EMPTY — RELOAD"); return; }
    setAmmo(a => Math.max(0, a - 1));
    const scene = sceneRef.current;
    if (!scene) return;
    const camera = cameraRef.current;
    if (!camera) return;
    raycaster.current.setFromCamera(aim.current, camera);
    const live = targets.current.filter(t => !t.userData.dead);
    const hits = raycaster.current.intersectObjects(live, true);
    if (!hits.length) { setMessage("SHOT MISSED — ADJUST YOUR AIM"); return; }
    const target = (hits[0].object.userData.target || hits[0].object.parent) as Target;
    if (!target || target.userData.dead) return;
    const isHeadshot = hits[0].object.userData.hitZone === "head";
    const damage = isHeadshot ? stats.headshot : stats.damage;
    target.userData.hp -= damage;
    if (target.userData.hp <= 0) {
      target.userData.dead = true;
      target.visible = false;
      setScore(s => s + (target.userData.kind === "DRONE" ? 150 : target.userData.kind === "RIVAL" ? 200 : 100));
      setKills(k => k + 1);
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
  }, [ammo, weapon, mode]);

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
    aim.current.set(x, -y);
    setAimPoint({ x: 50 + x * 42, y: 50 + y * 42 });
    const knob = event.currentTarget.querySelector(".joystick-knob") as HTMLElement | null;
    if (knob) knob.style.transform = "translate(" + (dx * scale) + "px, " + (dy * scale) + "px)";
  };
  const joystickUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const knob = event.currentTarget.querySelector(".joystick-knob") as HTMLElement | null;
    if (knob) knob.style.transform = "translate(0, 0)";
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
          target.userData.hp -= 80;
          if (target.userData.hp <= 0) {
            target.userData.dead = true;
            target.visible = false;
            setScore(value => value + (target.userData.kind === "DRONE" ? 150 : target.userData.kind === "RIVAL" ? 200 : 100));
            setKills(value => value + 1);
          }
        }
      });
    }
    setMessage("GRENADE DETONATED — BLAST DAMAGE DEALT");
    window.setTimeout(() => setExplosion(false), 420);
  }

  function reload() {
    setAmmo(WEAPONS[weapon].capacity);
    setMessage("MAGAZINE RELOADED");
  }

  function changeMode(next: Mode) {
    setMode(next);
    setWave(1);
    setScore(0);
    setKills(0);
    setHp(100);
    setDamageArrow(null);
    setGrenades(2);
    setGrenadeThrowing(false);
    setExplosion(false);
    setAimMode(false);
    setMessage(next === "survival" ? "SURVIVAL — CLEAR THE ZOMBIE AND DRONE WAVES" : "BATTLE ROYALE — OUTLAST THE RIVALS");
  }

  async function toggleCamera() {
    if (!cameraOn) return enableCamera();
    try {
      if (nativeCameraActive.current) {
        await CameraPreview.stop();
        nativeCameraActive.current = false;
      }
      stream.current?.getTracks().forEach(track => track.stop());
      stream.current = null;
      if (video.current) video.current.srcObject = null;
      document.documentElement.style.backgroundColor = "";
      document.body.style.backgroundColor = "";
      const root = document.getElementById("root");
      if (root) root.style.backgroundColor = "";
      setCameraOn(false);
      setMessage("CAMERA OFF — 3D TRAINING VIEW");
    } catch {
      setMessage("CAMERA COULD NOT STOP — CLOSE AND REOPEN THE MATCH");
    }
  }
  return <main className={cameraOn && Capacitor.isNativePlatform() ? "app native-camera-live" : "app"}>
    <header>
      <div className="brand"><span className="mark">R</span><div><b>REALSTRIKE</b><small>AR COMBAT PROTOTYPE</small></div></div>
      <div className="status"><i /> BUILD 0.3 · LOCAL TEST</div>
    </header>
    <section className="arena">
      <video ref={video} autoPlay playsInline muted className={cameraOn ? "camera live" : "camera"} />
      <div ref={mount} className="three-view" />
      <div className="top-hud">
        <div className="health"><small>PLAYER HEALTH</small><strong>{hp} HP</strong><div className="bar"><span style={{ width: hp + "%" }} /></div></div>
        <div className="score"><small>{mode === "survival" ? "WAVE " + wave : "RIVALS ELIMINATED"}</small><strong>{mode === "survival" ? String(wave).padStart(2, "0") : kills.toString().padStart(2, "0")}</strong>{mode === "battle" && <small className="points">ALIVE {targets.current.filter(t => !t.userData.dead).length + (hp > 0 ? 1 : 0)}</small>}<small className="points">SCORE {score.toString().padStart(5, "0")}</small></div>
      </div>
      <div className="crosshair" style={{ left: aimPoint.x + "%", top: aimPoint.y + "%" }}><span /><span /></div>
      {damageArrow && <div className="damage-arrow" style={{ left: damageArrow.left + "%", top: damageArrow.top + "%", transform: `translate(-50%,-50%) rotate(${damageArrow.angle}deg)` }} aria-label="Incoming damage direction"><span /></div>}
      <div className="bottom-hud"><span>{message}</span><span>{cameraOn ? "CAMERA ON" : "3D RANGE"} · {movementState} {movementSpeed.toFixed(1)} m/s</span></div>
      <div className="touch-joystick" onPointerDown={joystickDown} onPointerMove={joystickMove} onPointerUp={joystickUp} onPointerCancel={joystickUp} aria-label="Movement joystick"><div className="joystick-arrows">⌖</div><div className="joystick-knob" /></div>
      <div className="touch-actions"><button className={aimMode ? "touch-btn aim active" : "touch-btn aim"} onClick={() => setAimMode(value => !value)}><span className="aim-glyph">⌖</span><small>{aimMode ? "AIM ON" : "AIM"}</small></button><button className="touch-btn grenade" onClick={throwGrenade} disabled={grenades <= 0 || grenadeThrowing}><span className="grenade-glyph">●</span><small>GRENADE {grenades}</small></button><button className="touch-btn shoot" onClick={fire} disabled={hp <= 0}><span className="shoot-glyph">◎</span><small>FIRE</small></button></div>
      {grenadeThrowing && <div className="grenade-projectile" onAnimationEnd={detonateGrenade}><span /></div>}
      {explosion && <div className="grenade-blast" /> }
    </section>
    <section className="controls">
      <div className="mode-tabs">
        <button className={mode === "survival" ? "active" : ""} onClick={() => changeMode("survival")}>SURVIVAL</button>
        <button className={mode === "battle" ? "active" : ""} onClick={() => changeMode("battle")}>BATTLE ROYALE</button>
      </div>
      <div className="weapon-row">{(["PISTOL", "AR", "SNIPER"] as Weapon[]).map((w, i) => <button key={w} onClick={() => setWeapon(w)} className={weapon === w ? "weapon selected" : "weapon"}><span className="weapon-key">{i + 1}</span> {w}<small>{WEAPONS[w].damage} BODY / {WEAPONS[w].headshot} HEAD</small></button>)}</div>
      <div className="ammo-row"><span>{WEAPONS[weapon].label}</span><strong>{ammo} / {WEAPONS[weapon].capacity}</strong><button className="reload" onClick={reload}>RELOAD</button></div>
      <div className="action-row"><button className="secondary" onClick={toggleCamera}>{cameraOn ? "TURN CAMERA OFF" : "ENABLE CAMERA"}</button><button className="fire" onClick={fire} disabled={hp <= 0}>FIRE</button></div>
      {hp <= 0 && <button className="restart" onClick={() => changeMode(mode)}>RESTART {mode === "survival" ? "SURVIVAL" : "BATTLE ROYALE"}</button>}
      <p className="notice">Both modes now have distinct target behaviour: Survival scales zombie/drone waves; Battle Royale pits you against rival training units with an alive count. These are local gameplay simulations, not connected online opponents yet. Shared AR tracking and network matchmaking remain to be built.</p>
    </section>
  </main>;
}
