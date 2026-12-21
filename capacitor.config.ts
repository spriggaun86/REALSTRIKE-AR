import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.realstrike.ar",
  appName: "REALSTRIKE AR",
  webDir: "dist",
  bundledWebRuntime: false,
  android: { allowMixedContent: false }
};
export default config;
