import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

type Mode = "survival" | "battle";
export default function App() {
  const mount = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [mode,setMode] = useState<Mode>("survival");
  const [weapon,setWeapon] = useState("PISTOL");
  const [cameraOn,setCameraOn] = useState(false);
  const [hp,setHp] = useState(100);
  const [score,setScore] = useState(0);
  const [message,setMessage] = useState("TRAINING RANGE READY");
  const stream = useRef<MediaStream|null>(null);

  useEffect(() => {
    if (!mount.current) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x101923);
    const camera = new THREE.PerspectiveCamera(65,1,0.1,100);
    camera.position.set(0,1.6,6);
    const renderer = new THREE.WebGLRenderer({antialias:false,powerPreference:"low-power"});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.25));
    renderer.setSize(mount.current.clientWidth,mount.current.clientHeight);
    mount.current.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff,0x344455,2));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30,30),new THREE.MeshStandardMaterial({color:0x26333c,roughness:1}));
    floor.rotation.x=-Math.PI/2; floor.position.y=-0.05; scene.add(floor);
    const grid = new THREE.GridHelper(30,30,0x466070,0x293b48); grid.position.y=0; scene.add(grid);
    const targets:THREE.Group[]=[];
    for(let i=0;i<5;i++){
      const g=new THREE.Group();
      const body=new THREE.Mesh(new THREE.CapsuleGeometry(0.35,0.8,3,6),new THREE.MeshStandardMaterial({color:i%2?0x48b7a2:0xb7a65a,roughness:1}));
      body.position.y=0.75; g.add(body);
      const head=new THREE.Mesh(new THREE.SphereGeometry(0.22,8,6),new THREE.MeshStandardMaterial({color:0xd1b49a}));
      head.position.y=1.45; g.add(head);
      g.position.set((i-2)*1.8,0,-3-(i%2)*1.5); scene.add(g); targets.push(g);
    }
    let frame=0;
    const animate=()=>{frame=requestAnimationFrame(animate); renderer.render(scene,camera);};
    animate();
    const resize=()=>{if(!mount.current)return;camera.aspect=mount.current.clientWidth/mount.current.clientHeight;camera.updateProjectionMatrix();renderer.setSize(mount.current.clientWidth,mount.current.clientHeight);};
    window.addEventListener("resize",resize);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener("resize",resize);renderer.dispose();mount.current?.removeChild(renderer.domElement);scene.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const m=o.material;if(Array.isArray(m))m.forEach(x=>x.dispose());else m.dispose();}});};
  },[]);

  async function enableCamera(){
    try { stream.current=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment",width:{ideal:640},height:{ideal:360},frameRate:{ideal:24,max:30}},audio:false}); if(video.current)video.current.srcObject=stream.current; setCameraOn(true);setMessage("CAMERA READY — PLAY SAFELY"); }
    catch {setMessage("CAMERA UNAVAILABLE — USE 3D TRAINING VIEW");}
  }
  function hit(){setScore(s=>s+10);setMessage("TARGET HIT  +10");}
  function changeMode(m:Mode){setMode(m);setMessage(m==="survival"?"SURVIVAL LOBBY — ONLINE MATCH REQUIRED":"BATTLE ROYALE LOBBY — NEARBY PLAYERS");}
  return <main className="app">
    <header><div className="brand"><span className="mark">R</span><div><b>REALSTRIKE</b><small>AR COMBAT PROTOTYPE</small></div></div><div className="status"><i/> PROTOTYPE BUILD 0.1</div></header>
    <section className="arena">
      <video ref={video} autoPlay playsInline muted className={cameraOn?"camera live":"camera"} />
      <div ref={mount} className="three-view"/>
      <div className="top-hud"><div className="health"><small>PLAYER HEALTH</small><strong>{hp} HP</strong><div className="bar"><span style={{width:hp+"%"}}/></div></div><div className="score"><small>POINTS</small><strong>{score.toString().padStart(5,"0")}</strong></div></div>
      <div className="crosshair"><span/><span/></div>
      <div className="bottom-hud"><span>{message}</span><span>CAMERA {cameraOn?"ON":"OFF"}</span></div>
    </section>
    <section className="controls">
      <div className="mode-tabs"><button className={mode==="survival"?"active":""} onClick={()=>changeMode("survival")}>SURVIVAL</button><button className={mode==="battle"?"active":""} onClick={()=>changeMode("battle")}>BATTLE ROYALE</button></div>
      <div className="weapon-row">{["PISTOL","AR","SNIPER"].map(w=><button key={w} onClick={()=>setWeapon(w)} className={weapon===w?"weapon selected":"weapon"}>{w}</button>)}</div>
      <div className="action-row"><button className="secondary" onClick={enableCamera}>ENABLE CAMERA</button><button className="fire" onClick={hit}>TEST HIT</button></div>
      <p className="notice">Prototype only: local 3D training targets and camera preview. Online matchmaking, shared AR tracking and damage validation are not implemented yet.</p>
    </section>
  </main>;
}
