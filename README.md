# REALSTRIKE AR

A lightweight, landscape-first browser prototype for a camera-assisted augmented-reality game.

## Current prototype
- Three.js low-detail training scene with capped pixel ratio and no real-time shadows.
- Optional rear-camera preview (requires HTTPS and user permission).
- Survival / Battle Royale mode-selection UI.
- Pistol, AR and Sniper selection UI.
- Prototype health, score and hit-feedback controls.

## Run locally

```bash
npm install
npm run dev
npm run build
```

## Important status
This is a foundation prototype, not a finished AR or multiplayer game. Shared spatial alignment, robust hit validation, matchmaking, authentication, persistent progression, native Android packaging and device-specific performance testing remain to be implemented. The current targets are local visual placeholders. Camera access requires HTTPS or localhost.

## Performance approach
Keep geometry low-poly, avoid dynamic shadows, cap device pixel ratio, use compressed small textures, and test on physical low-memory Android devices before increasing effects.
