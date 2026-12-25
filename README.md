# REALSTRIKE AR

[![Build](https://github.com/spriggaun86/REALSTRIKE-AR/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/spriggaun86/REALSTRIKE-AR/actions/workflows/ci.yml)
[![Android APK](https://github.com/spriggaun86/REALSTRIKE-AR/actions/workflows/android-apk.yml/badge.svg?branch=main)](https://github.com/spriggaun86/REALSTRIKE-AR/actions/workflows/android-apk.yml)
[![Latest Release](https://img.shields.io/github/v/release/spriggaun86/REALSTRIKE-AR)](https://github.com/spriggaun86/REALSTRIKE-AR/releases/latest)
[![GitHub Stars](https://img.shields.io/github/stars/spriggaun86/REALSTRIKE-AR?style=social)](https://github.com/spriggaun86/REALSTRIKE-AR/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/spriggaun86/REALSTRIKE-AR?style=social)](https://github.com/spriggaun86/REALSTRIKE-AR/forks)
[![Open Issues](https://img.shields.io/github/issues/spriggaun86/REALSTRIKE-AR)](https://github.com/spriggaun86/REALSTRIKE-AR/issues)
[![Open Pull Requests](https://img.shields.io/github/issues-pr/spriggaun86/REALSTRIKE-AR)](https://github.com/spriggaun86/REALSTRIKE-AR/pulls)
[![Contributors](https://img.shields.io/github/contributors/spriggaun86/REALSTRIKE-AR)](https://github.com/spriggaun86/REALSTRIKE-AR/graphs/contributors)
[![Last Commit](https://img.shields.io/github/last-commit/spriggaun86/REALSTRIKE-AR/main)](https://github.com/spriggaun86/REALSTRIKE-AR/commits/main)
[![Top Language](https://img.shields.io/github/languages/top/spriggaun86/REALSTRIKE-AR)](https://github.com/spriggaun86/REALSTRIKE-AR)
[![Repository Size](https://img.shields.io/github/repo-size/spriggaun86/REALSTRIKE-AR)](https://github.com/spriggaun86/REALSTRIKE-AR)
[![Discussions](https://img.shields.io/badge/GitHub-Discussions-blue?logo=github)](https://github.com/spriggaun86/REALSTRIKE-AR/discussions)

A lightweight, landscape-first mobile shooter prototype built with React, TypeScript and Three.js. Current prototype revision: 0.3.

## Current playable slice
- Low-poly 3D target range designed to keep rendering costs low.
- Tap/click inside the arena to move the aim reticle; press FIRE to shoot.
- Pistol, AR and sniper have distinct damage, magazine capacity and fire rates.
- Targets have health; hits, eliminations and score are tracked.
- Weapon slots are selectable with the on-screen 1 / 2 / 3 tabs or keyboard keys 1, 2 and 3.
- Separate body-shot and headshot damage values: pistol 25 / 50, AR 20 / 40, sniper 75 / 150.
- Zombie and drone training targets can deal incoming damage in Survival; a red directional indicator points toward the attacking target.
- Survival training waves respawn a harder/larger target group after each clear.
- Zombie and drone targets appear in Survival, with wave scaling and incoming attacks.
- Battle Royale has a separate rival-unit practice loop, elimination scoring, remaining-alive counter and incoming attacks.
- Both modes share the same weapon, headshot, health and directional damage systems.
- Android ARCore camera passthrough with camera pose/projection and ground-plane hits fed into the Three.js scene; browser camera preview remains a non-spatial fallback.
- Landscape-first HUD with responsive compact layout.

## Run locally

```bash
npm install
npm run dev
npm run build
```

## Rebuild branch changes under validation

The `rebuild/real-ar-gameplay-foundation` branch adds:
- Frame-rate-independent zombie/drone pursuit toward the player instead of stationary targets.
- Proximity-gated enemy attacks with per-enemy cooldowns rather than random damage anywhere in the arena.
- Imported enemy model grounding/height normalization and animation blending when walk/attack clips are present.
- Replaces the skeleton placeholders with locally bundled, rigged Zombie Male/Female GLBs and separate idle, walk, run and attack-gesture animation clips. Zombie meshes are CC0; animation clips ship with their MIT license.
- Weapon aim-down-sights pose transitions, recoil, and a rigged first-person arms/hand model attached to the weapon socket.
- A per-weapon gunsmith workbench with 3D optics, muzzle devices, extended magazines, foregrips, and corresponding capacity/recoil adjustments.
- Native camera preview first-frame verification plus transparent Android WebView compositing.

These changes improve the current prototype; they do **not** make it a finished AR game.

## Honest implementation status

This is a playable local target-range slice, not yet the full multiplayer AR game.

Wired in this rebuild but still requiring physical-device validation:
- Native Android ARCore camera passthrough, world tracking matrices, horizontal/vertical plane detection and ground-relative enemy spawning.

Not implemented yet:
- Shared ARCore Cloud Anchors / cross-device spatial alignment.
- Production nearby matchmaking and authoritative synchronized player positions.
- Real player-versus-player damage, health, elimination and anti-cheat validation. Both modes currently use local training units; the damage arrow is not yet driven by networked enemy shots.
- Server-backed survival sessions, leaderboards, profiles and progression.
- Native Android packaging and physical-device performance testing.

The Android build now uses SceneView/ARCore for a tracked camera background; Three.js consumes ARCore view/projection matrices so enemies can remain fixed in the tracked room while the phone moves. This integration still needs testing on a supported phone. Cross-device shared anchors and server-authoritative multiplayer remain separate release blockers.

## Performance approach

Keep geometry low-poly, avoid real-time shadows, cap device pixel ratio, use small compressed textures, and profile on the actual low-memory Android target before increasing effects.

## Safety

Use camera/location permissions only with clear player consent. Play in a clear, agreed area away from roads, traffic, stairs and other hazards. Virtual combat must never involve real weapons or physical contact.
