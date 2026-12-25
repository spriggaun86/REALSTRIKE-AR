import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const manifestPath = "android/app/src/main/AndroidManifest.xml";
let manifest = await readFile(manifestPath, "utf8");
if (!manifest.includes("android.permission.CAMERA")) {
  manifest = manifest.replace(
    "</manifest>",
    '    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera.ar" android:required="false" />\n</manifest>'
  );
}
manifest = manifest.replace(/<activity\b/, '<activity android:screenOrientation="sensorLandscape"');
manifest = manifest
  .replace(/android:icon="@mipmap\/ic_launcher"/g, 'android:icon="@drawable/ic_launcher"')
  .replace(/android:roundIcon="@mipmap\/ic_launcher_round"/g, 'android:roundIcon="@drawable/ic_launcher"');
manifest = manifest.replace(
  "</application>",
  '        <meta-data android:name="com.google.ar.core" android:value="optional" />\n</application>'
);
await writeFile(manifestPath, manifest);

const icon = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#080B10" android:pathData="M0,0h108v108h-108z"/>
    <path android:fillColor="#151A22" android:strokeColor="#343B46" android:strokeWidth="1.5"
        android:pathData="M54,7 A47,47 0,1 0,54 101 A47,47 0,1 0,54 7"/>
    <path android:fillColor="#00000000" android:strokeColor="#E51B2B" android:strokeWidth="2.6"
        android:pathData="M54,15 A39,39 0,1 0,54 93 A39,39 0,1 0,54 15"/>
    <path android:fillColor="#E51B2B" android:pathData="M51,4h6v17h-6zM51,87h6v17h-6zM4,51h17v6h-17zM87,51h17v6h-17z"/>
    <path android:fillColor="#272D36" android:strokeColor="#F04452" android:strokeWidth="2.2"
        android:pathData="M27,27h42l12,12 -14,14h-16l22,24h-17l-17,-19 -12,19h-10z"/>
    <path android:fillColor="#E51B2B" android:pathData="M28,27h41l-8,8h-25v12h25l-8,8h-17v11h-8z"/>
    <path android:fillColor="#E51B2B" android:pathData="M57,56h14l17,20h-14z"/>
</vector>`;
const drawablePath = "android/app/src/main/res/drawable/ic_launcher.xml";
await mkdir(dirname(drawablePath), { recursive: true });
await writeFile(drawablePath, icon);
console.log("Applied REALSTRIKE launcher icon and manifest references.");

// True fullscreen: hide the status and navigation bars and draw into the camera cutout.
await writeFile("android/app/src/main/java/com/realstrike/ar/MainActivity.java", `package com.realstrike.ar;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RealStrikeARPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams params = getWindow().getAttributes();
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(params);
        }
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }
}
`);


// Native ARCore camera + world tracking. SceneView renders the camera stream
// underneath the transparent Capacitor WebView; Three.js consumes its matrices.
const rootGradlePath = "android/build.gradle";
let rootGradle = await readFile(rootGradlePath, "utf8");
rootGradle = rootGradle.replace(/com\.android\.tools\.build:gradle:[^'"]+/g, "com.android.tools.build:gradle:8.13.0");
if (!rootGradle.includes("kotlin-gradle-plugin:2.1.0")) {
  rootGradle = rootGradle.replace(
    /dependencies \{/,
    "dependencies {\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.1.0'"
  );
}
await writeFile(rootGradlePath, rootGradle);

const appGradlePath = "android/app/build.gradle";
let appGradle = await readFile(appGradlePath, "utf8");
if (!appGradle.includes("apply plugin: 'kotlin-android'")) {
  appGradle = appGradle.replace(
    "apply plugin: 'com.android.application'",
    "apply plugin: 'com.android.application'\napply plugin: 'kotlin-android'"
  );
}
if (appGradle.includes("compileOptions {")) {
  appGradle = appGradle.replace(
    /compileOptions \{[\s\S]*?\}/,
    "compileOptions {\n        sourceCompatibility JavaVersion.VERSION_21\n        targetCompatibility JavaVersion.VERSION_21\n    }"
  );
} else {
  appGradle = appGradle.replace(
    "android {",
    "android {\n    compileOptions {\n        sourceCompatibility JavaVersion.VERSION_21\n        targetCompatibility JavaVersion.VERSION_21\n    }"
  );
}
if (appGradle.includes("kotlinOptions {")) {
  appGradle = appGradle.replace(
    /kotlinOptions \{[\s\S]*?\}/,
    "kotlinOptions { jvmTarget = '21' }"
  );
} else {
  appGradle = appGradle.replace("android {", "android {\n    kotlinOptions { jvmTarget = '21' }");
}
if (!appGradle.includes("io.github.sceneview:arsceneview:2.3.0")) {
  appGradle = appGradle.replace(
    "dependencies {",
    "dependencies {\n    implementation 'io.github.sceneview:arsceneview:2.3.0'"
  );
}
if (!appGradle.includes("com.google.mlkit:pose-detection")) {
  appGradle = appGradle.replace(
    "dependencies {",
    "dependencies {\n    implementation 'com.google.mlkit:pose-detection:18.0.0-beta5'"
  );
}
await writeFile(appGradlePath, appGradle);

const wrapperPath = "android/gradle/wrapper/gradle-wrapper.properties";
let wrapper = await readFile(wrapperPath, "utf8");
wrapper = wrapper.replace(/distributionUrl=.*\n/, "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-all.zip\n");
await writeFile(wrapperPath, wrapper);

const variablesPath = "android/variables.gradle";
let variables = await readFile(variablesPath, "utf8");
variables = variables
  .replace(/minSdkVersion = \d+/, "minSdkVersion = 24")
  .replace(/compileSdkVersion = \d+/, "compileSdkVersion = 36")
  .replace(/targetSdkVersion = \d+/, "targetSdkVersion = 36");
await writeFile(variablesPath, variables);

const pluginSource = "native/android/RealStrikeARPlugin.kt";
const pluginDestination = "android/app/src/main/java/com/realstrike/ar/RealStrikeARPlugin.kt";
await mkdir(dirname(pluginDestination), { recursive: true });
await copyFile(pluginSource, pluginDestination);
await copyFile("native/android/PersonCheck.kt", "android/app/src/main/java/com/realstrike/ar/PersonCheck.kt");
console.log("Applied native ARCore/SceneView integration and Android toolchain.");
