import React from "react";
import ReactDOM from "react-dom/client";
import Landing from "./Landing";
import { Game } from "./App";
import "./style.css";
const isNativeApp = window.location.protocol === "capacitor:" || window.location.hostname === "localhost";
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isNativeApp ? <Game /> : <Landing />}</React.StrictMode>
);
