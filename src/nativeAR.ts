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
  isSupported(): Promise<{ supported: boolean; backend: string; targetCheck?: boolean }>;
  /** Is a visible person under this point of the camera view? */
  checkTarget(point: { x: number; y: number }): Promise<{ result: "head" | "body" | "none" }>;
  startSession(): Promise<void>;
  stopSession(): Promise<void>;
  addListener(eventName: "cameraFrame", listener: (frame: NativeARFrame) => void): Promise<PluginListenerHandle>;
  addListener(eventName: "trackingChanged", listener: (event: NativeARTracking) => void): Promise<PluginListenerHandle>;
  addListener(eventName: "sessionEnded", listener: () => void): Promise<PluginListenerHandle>;
}

export const NativeAR = registerPlugin<RealStrikeARPlugin>("RealStrikeAR");
