import React from "react";
import ReactDOM from "react-dom/client";
import Landing from "./Landing";
import MultiplayerGate from "./MultiplayerGate";
import "./style.css";
import { initializeLiveUpdates } from "./liveUpdates";

void initializeLiveUpdates();
const isNativeApp = window.location.protocol === "capacitor:" || window.location.hostname === "localhost";

if (!isNativeApp && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    void navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
      .then(registration => {
        void registration.update();
        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              worker.postMessage({ type: "SKIP_WAITING" });
            }
          });
        });
      })
      .catch(error => console.warn("[realstrike] update check unavailable", error));
  });
}
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isNativeApp ? <MultiplayerGate /> : <Landing />}</React.StrictMode>
);
