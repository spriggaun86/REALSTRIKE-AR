import React from "react";
import ReactDOM from "react-dom/client";
import Landing from "./Landing";
import MultiplayerGate from "./MultiplayerGate";
import "./style.css";
const isNativeApp = window.location.protocol === "capacitor:" || window.location.hostname === "localhost";
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isNativeApp ? <MultiplayerGate /> : <Landing />}</React.StrictMode>
);
