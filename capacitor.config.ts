import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.realstrike.ar",
  appName: "REALSTRIKE AR",
  webDir: "dist",
  bundledWebRuntime: false,
  android: { allowMixedContent: false },
  plugins: {
    LiveUpdate: {
      autoUpdateStrategy: "none",
      autoBlockRolledBackBundles: true,
      autoDeleteBundles: true,
      readyTimeout: 15000
    }
  }
};
export default config;
