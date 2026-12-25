import { lazy, Suspense, useState } from "react";

const Game = lazy(() => import("./App").then(({ Game }) => ({ default: Game })));

export default function Landing() {
  const [playing, setPlaying] = useState(false);
  if (playing) return <>
    <button className="back-to-site" onClick={() => setPlaying(false)}>← WEBSITE</button>
    <Suspense fallback={<main className="site-shell"><p>LOADING 3D GAME ENGINE…</p></main>}>
      <Game autoCamera />
    </Suspense>
  </>;

  return <main className="site-shell">
    <nav className="site-nav">
      <a className="site-brand" href="#home"><span className="site-mark">R</span><span>REALSTRIKE <i>AR</i></span></a>
      <div className="nav-links"><a href="#modes">GAME MODES</a><a href="#arsenal">ARSENAL</a><a href="#download">DOWNLOAD</a></div>
      <span className="site-status"><b /> PLAYABLE TEST BUILD</span>
    </nav>

    <section className="hero" id="home">
      <div className="hero-copy">
        <p className="eyebrow"><span /> LOCATION-BASED AR COMBAT</p>
        <h1>THE WORLD<br/>IS YOUR <em>BATTLEFIELD.</em></h1>
        <p className="hero-lead">Step into a new kind of mobile shooter. Face zombie waves or challenge nearby players in an augmented-reality arena built around your surroundings.</p>
        <div className="hero-actions">
          <a className="primary-cta" href="#download">OPEN THE TEST BUILD <span>↗</span></a>
          <button className="outline-cta" onClick={() => setPlaying(true)}>PLAY THE GAME</button>
        </div>
        <div className="hero-meta"><span>ANDROID FIRST</span><i /> <span>FREE TO DOWNLOAD</span><i /> <span>ONLINE MODES</span></div>
      </div>
      <div className="hero-art" aria-label="Abstract tactical game artwork">
        <div className="art-grid" />
        <div className="radar radar-one" /><div className="radar radar-two" />
        <div className="art-crosshair">+</div>
        <div className="art-label label-top">RS // FIELD SYSTEM 01</div>
        <div className="art-silhouette"><div className="sil-head"/><div className="sil-body"/><div className="sil-rifle"/></div>
        <div className="art-label label-bottom"><b>01</b> SURVIVE. ADAPT. STRIKE.</div>
        <div className="art-corner">AR<br/>TACTICAL<br/>UNIT</div>
      </div>
      <div className="hero-index"><span>01</span><div/><span>03</span></div>
    </section>

    <section className="mode-section" id="modes">
      <div className="section-heading"><div><p className="eyebrow">TWO WAYS TO ENTER THE FIGHT</p><h2>CHOOSE YOUR <em>MODE.</em></h2></div><p>Both modes are online. Team up nearby, stay alert, and keep moving safely inside your play area.</p></div>
      <div className="mode-cards">
        <article className="mode-card survival-card"><div className="card-number">MODE 01 / SURVIVAL</div><div className="mode-graphic zombie-graphic"><span className="target-ring"/><span className="target-dot"/> <b>HOSTILES DETECTED</b></div><div className="mode-card-copy"><h3>HOLD THE LINE.</h3><p>Survive escalating waves of zombies and attack drones. Earn points, improve your run, and see how long you last.</p><span className="mode-tag">ZOMBIE WAVES <i/> DRONE THREATS <i/> SCORE CHASE</span></div></article>
        <article className="mode-card battle-card"><div className="card-number">MODE 02 / BATTLE ROYALE</div><div className="mode-graphic battle-graphic"><span className="battle-orbit orbit-a"/><span className="battle-orbit orbit-b"/><b>LAST PLAYER STANDING</b></div><div className="mode-card-copy"><h3>OUTLAST THE REST.</h3><p>Meet up with nearby players, enter the same arena, and fight to be the last player standing.</p><span className="mode-tag">NEARBY MATCHES <i/> PLAYER ELIMINATIONS <i/> LAST ALIVE</span></div></article>
      </div>
    </section>

    <section className="arsenal-section" id="arsenal">
      <div className="section-heading"><div><p className="eyebrow">START WITH THE ESSENTIALS</p><h2>THREE WEAPONS. <em>ONE EDGE.</em></h2></div><p>Pick the tool that fits the moment. The 3D weapon models are integrated; balance and tuning continue.</p></div>
      <div className="arsenal-grid">
        <article><span className="weapon-count">01</span><div className="weapon-art pistol-art"><i/></div><h3>PISTOL</h3><p>Fast sidearm for close encounters.</p></article>
        <article><span className="weapon-count">02</span><div className="weapon-art rifle-art"><i/></div><h3>ASSAULT RIFLE</h3><p>Versatile firepower for sustained fights.</p></article>
        <article><span className="weapon-count">03</span><div className="weapon-art sniper-art"><i/></div><h3>SNIPER</h3><p>Precision damage from a distance.</p></article>
      </div>
    </section>

    <section className="download-section" id="download">
      <div className="download-panel"><div className="download-copy"><p className="eyebrow"><span/> ANDROID RELEASE</p><h2>YOUR NEXT<br/><em>DROP-IN</em> STARTS HERE.</h2><p>Download the latest Android test APK directly from the official REALSTRIKE download page. Install it, allow camera access when prompted, and test the current build. Shared AR tracking and synchronized combat are still being developed.</p><div className="download-actions"><a className="download-active" href="https://github.com/spriggaun86/REALSTRIKE-AR/releases/latest/download/REALSTRIKE-AR.apk">DOWNLOAD ANDROID APK ↧</a><span>ANDROID TEST BUILD · FREE DOWNLOAD</span></div></div><div className="phone-preview"><div className="phone-frame"><div className="phone-screen"><div className="phone-top">REALSTRIKE <b>AR</b></div><div className="phone-reticle">+</div><div className="phone-bottom"><span>SURVIVAL</span><span>100 HP</span></div></div></div><div className="phone-caption">ANDROID / MOBILE FIRST</div></div></div>
    </section>

    <section className="roadmap"><p className="eyebrow">BUILD STATUS</p><div className="roadmap-items"><div><b>01</b><span>WEBSITE</span><small>Playable prototype</small></div><div><b>02</b><span>ANDROID APK</span><small>Test APK build</small></div><div><b>03</b><span>ONLINE AR</span><small>Backend + shared AR</small></div><div><b>04</b><span>PUBLIC RELEASE</span><small>After device testing</small></div></div></section>
    <footer className="site-footer"><a className="site-brand" href="#home"><span className="site-mark">R</span><span>REALSTRIKE <i>AR</i></span></a><span>BUILT FOR THE FIELD. DESIGNED TO PLAY SAFE.</span><span>3D SOLDIER MODELS: <a href="https://vinish.dev/free-3d-models/soldiers" target="_blank" rel="noreferrer">VINISH.DEV</a> · CC BY 4.0</span><span>© 2026 REALSTRIKE AR</span></footer>
  </main>;
}
