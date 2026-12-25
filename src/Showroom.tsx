import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { setupGunLighting } from "./gunfx";
import { loadGun, WEAPONS, type Weapon } from "./weapons";

/** The lobby centrepiece: the selected weapon, lit and turning. Drag to spin it. */
export default function Showroom({ weapon }: { weapon: Weapon }) {
  const mount = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const host = mount.current;
    if (!host) return;
    setState("loading");
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    } catch (error) {
      console.warn("[realstrike] lobby 3D preview unavailable", error);
      setState("failed");
      return;
    }
    let disposed = false;
    let frame = 0;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    setupGunLighting(renderer, scene);
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
    camera.position.set(0, 0.25, 4);
    camera.lookAt(0, 0, 0);
    const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
    key.position.set(2, 3, 4);
    const rim = new THREE.DirectionalLight(0xff8a3d, 3);
    rim.position.set(-3, 1, -2);
    scene.add(key, rim, new THREE.HemisphereLight(0xdfeaff, 0x1a1410, 1.2));
    const turntable = new THREE.Group();
    scene.add(turntable);

    const resize = () => {
      const width = host.clientWidth || 1;
      const height = host.clientHeight || 1;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      // Pull back on narrow stages so the barrel is never cropped.
      camera.position.z = Math.max(3.2, 4.6 / camera.aspect);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    let drag: number | null = null;
    let dragged = 0;
    const down = (event: PointerEvent) => { drag = event.clientX; host.setPointerCapture(event.pointerId); };
    const move = (event: PointerEvent) => {
      if (drag === null) return;
      dragged += (event.clientX - drag) * 0.012;
      drag = event.clientX;
    };
    const up = () => { drag = null; };
    host.addEventListener("pointerdown", down);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerup", up);
    host.addEventListener("pointercancel", up);

    void loadGun(weapon, 1.9).then(gun => {
      if (disposed) return;
      turntable.add(gun);
      setState("ready");
    }).catch(error => {
      console.warn("[realstrike] lobby weapon failed to load", error);
      if (!disposed) setState("failed");
    });

    const tick = (time: number) => {
      // Sway around the side profile, so the weapon never points straight at the viewer.
      turntable.rotation.y = Math.PI / 2 + Math.sin(time / 2200) * 0.45 + dragged;
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      host.removeEventListener("pointerdown", down);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerup", up);
      host.removeEventListener("pointercancel", up);
      scene.environment?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [weapon]);

  return <div className="rs-showroom" data-showroom={state}>
    <div className="rs-showroom-stage" ref={mount} />
    {state !== "ready" && <p>{state === "loading" ? "LOADING WEAPON…" : "3D PREVIEW UNAVAILABLE"}</p>}
    <strong>{WEAPONS[weapon].label}</strong>
  </div>;
}
