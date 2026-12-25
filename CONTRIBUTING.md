# Contributing to REALSTRIKE AR

Thanks for helping test and improve the prototype.

## Understand the current scope

Read the README before starting. REALSTRIKE AR is an evolving mobile shooter prototype. A local training loop, camera preview, or locally simulated opponent must not be described as production multiplayer or shared spatial AR unless that behavior has been implemented and verified.

## Development workflow

```sh
npm install
npm run dev
npm run build
```

Use the repository's configured test and validation scripts when available. Keep pull requests focused and explain the exact behavior changed.

## Device validation

Browser success is not proof that the Android experience works. For changes involving camera access, AR tracking, touch controls, rendering, or packaging:

1. Record the Android device and OS version used.
2. Test permission grant and denial paths.
3. Test returning to the app after backgrounding it.
4. Check landscape layout, touch targets, frame pacing, and memory use.
5. Report features that still need physical-device testing.

Do not claim cross-device anchors, matchmaking, synchronized positions, or authoritative PvP until those flows have been tested across separate devices.

## Assets and licensing

- Preserve the license and attribution requirements for every imported model, texture, animation, and sound.
- Prefer assets with clear redistribution rights.
- Record the source and license in the repository.
- Avoid committing huge duplicate exports or unrelated asset files.

## Safe playtesting

Camera and location features must be explained and used with player consent. Test only in a clear, agreed area away from roads, traffic, stairs, and hazards. Virtual combat must never involve real weapons or physical contact.

## Pull request checklist

- [ ] The change is scoped and its user impact is explained.
- [ ] Build and relevant tests pass, or failures are documented.
- [ ] Device-specific behavior has been tested on real hardware where relevant.
- [ ] Asset licenses and attributions are preserved.
- [ ] Permissions and safe-play implications are considered.
- [ ] README/status claims remain accurate.

Please be constructive and include reproducible steps for reported bugs.