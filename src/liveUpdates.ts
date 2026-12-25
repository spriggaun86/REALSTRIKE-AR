import { Capacitor } from "@capacitor/core";

const RELEASES_URL = "https://api.github.com/repos/spriggaun86/REALSTRIKE-AR/releases/latest";

type Release = { tag_name?: string; assets?: Array<{ name?: string; browser_download_url?: string }> };
type OtaManifest = { bundleId?: string; checksum?: string; artifactType?: "zip" };

let started = false;

/**
 * Self-hosted OTA: each Android build publishes a web bundle plus a SHA-256
 * manifest as GitHub Release assets. Web-layer updates are staged automatically
 * and applied on the next cold app launch; native/plugin changes still need APK.
 */
export async function initializeLiveUpdates() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android" || started) return;
  started = true;
  try {
    const { LiveUpdate } = await import("@capawesome/capacitor-live-update");
    const ready = await LiveUpdate.ready();
    console.info("[realstrike:ota] current bundle ready", ready.currentBundleId ?? "built-in");

    const releaseResponse = await fetch(RELEASES_URL, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store"
    });
    if (!releaseResponse.ok) throw new Error("release check returned " + releaseResponse.status);
    const release = await releaseResponse.json() as Release;
    const assets = release.assets ?? [];
    const bundleAsset = assets.find(asset => asset.name === "realstrike-web.zip");
    const manifestAsset = assets.find(asset => asset.name === "ota-manifest.json");
    if (!release.tag_name || !bundleAsset?.browser_download_url || !manifestAsset?.browser_download_url) return;

    const manifestResponse = await fetch(manifestAsset.browser_download_url, { cache: "no-store" });
    if (!manifestResponse.ok) throw new Error("OTA manifest unavailable");
    const manifest = await manifestResponse.json() as OtaManifest;
    if (!manifest.bundleId || !manifest.checksum || manifest.artifactType !== "zip") {
      throw new Error("OTA manifest is invalid");
    }

    const current = await LiveUpdate.getCurrentBundle();
    const next = await LiveUpdate.getNextBundle();
    if (current.bundleId === manifest.bundleId || next.bundleId === manifest.bundleId) return;

    const downloaded = await LiveUpdate.getDownloadedBundles();
    if (!downloaded.bundleIds.includes(manifest.bundleId)) {
      await LiveUpdate.downloadBundle({
        url: bundleAsset.browser_download_url,
        bundleId: manifest.bundleId,
        checksum: manifest.checksum,
        artifactType: "zip"
      });
    }
    await LiveUpdate.setNextBundle({ bundleId: manifest.bundleId });
    console.info("[realstrike:ota] update staged for next app launch", manifest.bundleId);
  } catch (error) {
    // Offline/rate-limited update checks must never prevent the game from opening.
    console.warn("[realstrike:ota] check skipped; keeping current bundle", error);
  }
}
