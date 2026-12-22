import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type NativeARFrame = {
  viewMatrix: number[];
  projectionMatrix: number[];
  trackingState: string;
  groundPosition?: [number, number, number];
};

export type NativeARTracking = {
  state: "ready" | "limited" | "unavailable";
  message: string;
};

export interface RealStrikeARPlugin {
  isSupported(): Promise<{ supported: boolean; backend: string }>;
  startSession(): Promise<void>;
  stopSession(): Promise<void>;
  addListener(eventName: "cameraFrame", listener: (frame: NativeARFrame) => void): Promise<PluginListenerHandle>;
  addListener(eventName: "trackingChanged", listener: (event: NativeARTracking) => void): Promise<PluginListenerHandle>;
  addListener(eventName: "sessionEnded", listener: () => void): Promise<PluginListenerHandle>;
}

export const NativeAR = registerPlugin<RealStrikeARPlugin>("RealStrikeAR");
