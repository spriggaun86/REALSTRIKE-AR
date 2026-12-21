import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";

type Mode = "survival" | "battle";
type Weapon = "PISTOL" | "AR" | "SNIPER";
type Target = THREE.Group & { userData: { hp: number; maxHp: number; dead: boolean; kind: string } };

const WEAPONS: Record<Weapon, { damage: number; capacity: number; cooldown: number; label: string }> = {
  PISTOL: { damage: 1, capacity: 12, cooldown: 380, label: "SIDEARM" },
  AR: { damage: 1, capacity: 30, cooldown: 115, label: "ASSAULT RIFLE" },
  SNIPER: { damage: 3, capacity: 5, cooldown: 850, label: "SNIPER RIFLE" }
};

export default function App() {
  const mount = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const targets = useRef<Target[]>([]);
  const raycaster = useRef(new THREE.Raycaster());
  const aim = useRef(new THREE.Vector2(0, 0));
  const lastShot = useRef(0);
  const [mode, setMode] = useState<Mode>("survival");
  const [weapon, setWeapon] = useState<Weapon>("PISTOL");
  const [cameraOn, setCameraOn] = useState(false);
  const [hp, setHp] = useState(100);
  const [score, setScore] = useState(0);
  const [ammo, setAmmo] = useState(WEAPONS.PISTOL.capacity);
  const [message, setMessage] = useState("RANGE HOT — TAP A TARGET, THEN FIRE");
  const [aimPoint, setAimPoint] = useState({ x: 50, y: 50 });
  const [wave, setWave] = useState(1);
  const [kills, setKills] = useState(0);

  const spawnTargets = useCallback((scene: THREE.Scene, count: number) => {
    targets.current.forEach(t => scene.remove(t));
    targets.current = [];
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group() as Target;
      const drone = mode === "survival" && i % 3 === 2;
      g.userData = { hp: drone ? 2 : 3, maxHp: drone ? 2 : 3, dead: false, kind: drone ? "DRONE" : "ZOMBIE" };
      const bodyMat = new THREE.MeshStandardMaterial({ color: drone ? 0xc18b43 : 0x4d9b72, roughness: 1 });
      const body = new THREE.Mesh(drone ? new THREE.OctahedronGeometry(0.48, 0) : new THREE.CapsuleGeometry(0.34, 0.75, 3, 6), bodyMat);
      body.position.y = drone ? 1.15 : 0.72;
      body.userData.target = g;
      g.add(body);
      if (!drone) {
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshStandardMaterial({ color: 0xb9a18a }));
        head.position.y = 1.42;
        head.userData.target = g;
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
    camera.position.set(0, 1.55, 6);
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "low-power" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.15));
    renderer.setSize(mount.current.clientWidth, mount.current.clientHeight);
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
    const animate = () => { frame = requestAnimationFrame(animate); renderer.render(scene, camera); };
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
      targets.current = [];
    };
  }, [spawnTargets]);

  useEffect(() => {
    if (sceneRef.current) spawnTargets(sceneRef.current, mode === "survival" ? Math.min(4 + wave, 8) : 5);
  }, [mode, wave, spawnTargets]);

  useEffect(() => {
    setAmmo(WEAPONS[weapon].capacity);
  }, [weapon]);

  useEffect(() => () => {
    stream.current?.getTracks().forEach(track => track.stop());
  }, []);

  async function enableCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage("CAMERA NEEDS HTTPS AND A SUPPORTED BROWSER");
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } },
        audio: false
      });
      if (video.current) video.current.srcObject = stream.current;
      setCameraOn(true);
      setMessage("CAMERA ACTIVE — STAY IN A SAFE PLAY AREA");
    } catch {
      setMessage("CAMERA PERMISSION DENIED OR UNAVAILABLE");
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
    raycaster.current.setFromCamera(aim.current, new THREE.PerspectiveCamera());
    const camera = new THREE.PerspectiveCamera(65, mount.current ? mount.current.clientWidth / mount.current.clientHeight : 1, 0.1, 80);
    camera.position.set(0, 1.55, 6);
    camera.lookAt(0, 1.55, 0);
    camera.updateProjectionMatrix();
    raycaster.current.setFromCamera(aim.current, camera);
    const live = targets.current.filter(t => !t.userData.dead);
    const hits = raycaster.current.intersectObjects(live, true);
    if (!hits.length) { setMessage("SHOT MISSED — ADJUST YOUR AIM"); return; }
    const target = (hits[0].object.userData.target || hits[0].object.parent) as Target;
    if (!target || target.userData.dead) return;
    target.userData.hp -= stats.damage;
    if (target.userData.hp <= 0) {
      target.userData.dead = true;
      target.visible = false;
      setScore(s => s + (target.userData.kind === "DRONE" ? 150 : 100));
      setKills(k => k + 1);
      setMessage(`${target.userData.kind} ELIMINATED  +${target.userData.kind === "DRONE" ? 150 : 100}`);
      const remaining = targets.current.filter(t => !t.userData.dead).length;
      if (remaining === 0 && mode === "survival") {
        setWave(w => w + 1);
        setMessage("WAVE CLEARED — NEXT WAVE INCOMING");
      } else if (remaining === 0) {
        setMessage("RANGE CLEARED — RESET TO PLAY AGAIN");
      }
    } else {
      setMessage(`HIT CONFIRMED — ${target.userData.hp} HP LEFT`);
    }
  }, [ammo, weapon, mode]);

  function reload() {
    setAmmo(WEAPONS[weapon].capacity);
    setMessage("MAGAZINE RELOADED");
  }

  function changeMode(next: Mode) {
    setMode(next);
    setWave(1);
    setScore(0);
    setKills(0);
    setMessage(next === "survival" ? "SURVIVAL TRAINING — CLEAR EACH WAVE" : "BATTLE ROYALE PRACTICE RANGE — LOCAL ONLY");
  }

  return <main className="app">
    <header>
      <div className="brand"><span className="mark">R</span><div><b>REALSTRIKE</b><small>AR COMBAT PROTOTYPE</small></div></div>
      <div className="status"><i /> BUILD 0.2 · LOCAL TEST</div>
    </header>
    <section className="arena">
      <video ref={video} autoPlay playsInline muted className={cameraOn ? "camera live" : "camera"} />
      <div ref={mount} className="three-view" />
      <div className="top-hud">
        <div className="health"><small>PLAYER HEALTH</small><strong>{hp} HP</strong><div className="bar"><span style={{ width: hp + "%" }} /></div></div>
        <div className="score"><small>{mode === "survival" ? "WAVE " + wave : "ELIMINATIONS"}</small><strong>{mode === "survival" ? String(wave).padStart(2, "0") : kills.toString().padStart(2, "0")}</strong><small className="points">SCORE {score.toString().padStart(5, "0")}</small></div>
      </div>
      <div className="crosshair" style={{ left: aimPoint.x + "%", top: aimPoint.y + "%" }}><span /><span /></div>
      <div className="bottom-hud"><span>{message}</span><span>{cameraOn ? "CAMERA ON" : "3D RANGE"}</span></div>
    </section>
    <section className="controls">
      <div className="mode-tabs">
        <button className={mode === "survival" ? "active" : ""} onClick={() => changeMode("survival")}>SURVIVAL</button>
        <button className={mode === "battle" ? "active" : ""} onClick={() => changeMode("battle")}>BATTLE ROYALE</button>
      </div>
      <div className="weapon-row">{(["PISTOL", "AR", "SNIPER"] as Weapon[]).map(w => <button key={w} onClick={() => setWeapon(w)} className={weapon === w ? "weapon selected" : "weapon"}>{w}<small>{WEAPONS[w].damage} DMG</small></button>)}</div>
      <div className="ammo-row"><span>{WEAPONS[weapon].label}</span><strong>{ammo} / {WEAPONS[weapon].capacity}</strong><button className="reload" onClick={reload}>RELOAD</button></div>
      <div className="action-row"><button className="secondary" onClick={enableCamera}>{cameraOn ? "CAMERA ACTIVE" : "ENABLE CAMERA"}</button><button className="fire" onClick={fire}>FIRE</button></div>
      <p className="notice">Playable local target-range slice: tap the arena to aim, then FIRE. Survival waves and scoring work locally. Online matchmaking, shared AR positioning, player combat and account saves are still not connected.</p>
    </section>
  </main>;
}
