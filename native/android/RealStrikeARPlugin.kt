package com.realstrike.ar

import android.Manifest
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.ar.core.ArCoreApk
import com.google.ar.core.Config
import com.google.ar.core.Plane
import com.google.ar.core.TrackingState
import io.github.sceneview.ar.ARSceneView
import org.json.JSONArray
import java.util.concurrent.atomic.AtomicBoolean

@CapacitorPlugin(
    name = "RealStrikeAR",
    permissions = [Permission(strings = [Manifest.permission.CAMERA], alias = "camera")]
)
class RealStrikeARPlugin : Plugin() {
    private var arView: ARSceneView? = null
    private val personCheck by lazy { PersonCheck() }
    private var lifecycleOwner: PluginLifecycleOwner? = null
    private var pendingStartCall: PluginCall? = null
    private var lastFrameAt = 0L
    private var lastTrackingState = ""
    private val startResolved = AtomicBoolean(false)

    private class PluginLifecycleOwner : LifecycleOwner {
        val registry = LifecycleRegistry(this)
        override val lifecycle: Lifecycle get() = registry
    }

    @PluginMethod
    fun isSupported(call: PluginCall) {
        val supported = try {
            ArCoreApk.getInstance().checkAvailability(context).isSupported
        } catch (_: Exception) {
            false
        }
        call.resolve(JSObject().apply {
            put("supported", supported)
            put("backend", if (supported) "arcore" else "unsupported")
            put("targetCheck", supported)
        })
    }

    @PluginMethod
    fun startSession(call: PluginCall) {
        startResolved.set(false)
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            ensureArCore(call)
        } else {
            requestPermissionForAlias("camera", call, "cameraPermissionCallback")
        }
    }

    @PermissionCallback
    private fun cameraPermissionCallback(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            ensureArCore(call)
        } else {
            call.reject("Camera permission denied")
        }
    }

    private fun ensureArCore(call: PluginCall) {
        val host = activity ?: run {
            call.reject("No Android activity available")
            return
        }
        try {
            when (ArCoreApk.getInstance().requestInstall(host, true)) {
                ArCoreApk.InstallStatus.INSTALL_REQUESTED -> pendingStartCall = call
                ArCoreApk.InstallStatus.INSTALLED -> beginSession(call)
            }
        } catch (error: Exception) {
            call.reject("ARCore unavailable: ${error.message ?: error.javaClass.simpleName}")
        }
    }

    private fun beginSession(call: PluginCall) {
        bridge.executeOnMainThread {
            try {
                detachSession()
                val host = activity as? ComponentActivity
                    ?: throw IllegalStateException("Activity lifecycle is unavailable")
                val webView = bridge.webView
                webView.setBackgroundColor(Color.TRANSPARENT)
                webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)
                var parent: android.view.ViewParent? = webView.parent
                while (parent is View) {
                    parent.setBackgroundColor(Color.TRANSPARENT)
                    parent = parent.parent
                }
                val container = webView.parent as? ViewGroup
                    ?: throw IllegalStateException("WebView parent is unavailable")
                val childIndex = container.indexOfChild(webView)
                val scene = ARSceneView(
                    context = host,
                    sharedActivity = null,
                    sharedLifecycle = null,
                    onSessionFailed = { error ->
                        bridge.executeOnMainThread {
                            notifyTracking("unavailable", error.message ?: "ARCore session failed")
                            pendingStartCall?.reject("ARCore session failed: ${error.message}")
                            pendingStartCall = null
                            detachSession()
                        }
                    }
                )
                scene.arCore.checkCameraPermission = false
                scene.arCore.checkAvailability = false
                scene.keepScreenOn = true
                scene.planeRenderer.isEnabled = false
                scene.planeRenderer.isVisible = false
                scene.configureSession { session, config ->
                    config.planeFindingMode = Config.PlaneFindingMode.HORIZONTAL_AND_VERTICAL
                    config.updateMode = Config.UpdateMode.LATEST_CAMERA_IMAGE
                    config.focusMode = Config.FocusMode.AUTO
                    // The game draws its own lighting and never uses depth, so skip
                    // both: they cost frame time and heat on mid-range phones.
                    config.lightEstimationMode = Config.LightEstimationMode.DISABLED
                    config.depthMode = Config.DepthMode.DISABLED
                }
                scene.onSessionUpdated = { _, frame ->
                    personCheck.onFrame(frame, scene.width, scene.height)
                    val camera = frame.camera
                    val state = camera.trackingState.name
                    if (state != lastTrackingState) {
                        lastTrackingState = state
                        notifyTracking(if (camera.trackingState == TrackingState.TRACKING) "ready" else "limited", state)
                    }
                    if (camera.trackingState == TrackingState.TRACKING) {
                        val now = android.os.SystemClock.elapsedRealtime()
                        if (now - lastFrameAt >= 33L) {
                            lastFrameAt = now
                            val viewMatrix = FloatArray(16)
                            val projectionMatrix = FloatArray(16)
                            camera.getViewMatrix(viewMatrix, 0)
                            camera.getProjectionMatrix(projectionMatrix, 0, 0.05f, 100f)
                            val payload = JSObject().apply {
                                put("viewMatrix", JSONArray(viewMatrix.map { it.toDouble() }))
                                put("projectionMatrix", JSONArray(projectionMatrix.map { it.toDouble() }))
                                put("trackingState", state)
                            }
                            val screenX = scene.width * 0.5f
                            val screenY = scene.height * 0.78f
                            val groundHit = try {
                                frame.hitTest(screenX, screenY).firstOrNull { hit ->
                                    val plane = hit.trackable
                                    plane is Plane &&
                                        plane.trackingState == TrackingState.TRACKING &&
                                        plane.isPoseInPolygon(hit.hitPose)
                                }
                            } catch (_: Exception) {
                                null
                            }
                            groundHit?.hitPose?.let { pose ->
                                payload.put("groundPosition", JSONArray(listOf(pose.tx().toDouble(), pose.ty().toDouble(), pose.tz().toDouble())))
                            }
                            notifyListeners("cameraFrame", payload)
                            if (startResolved.compareAndSet(false, true)) {
                                pendingStartCall?.resolve()
                                pendingStartCall = null
                                notifyTracking("ready", "ARCore world tracking active")
                            }
                        }
                    }
                }

                val owner = PluginLifecycleOwner()
                owner.registry.currentState = Lifecycle.State.INITIALIZED
                scene.lifecycle = owner.lifecycle
                lifecycleOwner = owner
                arView = scene
                container.addView(scene, childIndex, FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                ))
                webView.bringToFront()
                scene.post {
                    try {
                        owner.registry.handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
                        owner.registry.handleLifecycleEvent(Lifecycle.Event.ON_START)
                        owner.registry.handleLifecycleEvent(Lifecycle.Event.ON_RESUME)
                        if (scene.session == null) {
                            scene.arCore.createSession(host)
                            scene.arCore.resume(host, null)
                        }
                    } catch (error: Exception) {
                        pendingStartCall?.reject("Could not start ARCore: ${error.message}")
                        pendingStartCall = null
                        detachSession()
                    }
                }
                pendingStartCall = call
                Handler(Looper.getMainLooper()).postDelayed({
                    if (!startResolved.get() && pendingStartCall === call) {
                        pendingStartCall?.reject("ARCore could not establish tracking. Move the phone slowly and point it at a textured surface.")
                        pendingStartCall = null
                        detachSession()
                    }
                }, 15000L)
            } catch (error: Exception) {
                call.reject("Could not create AR camera: ${error.message ?: error.javaClass.simpleName}")
                detachSession()
            }
        }
    }

    @PluginMethod
    fun checkTarget(call: PluginCall) {
        val x = call.getFloat("x") ?: 0.5f
        val y = call.getFloat("y") ?: 0.5f
        bridge.executeOnMainThread {
            if (arView == null) {
                call.resolve(JSObject().apply { put("result", "none") })
                return@executeOnMainThread
            }
            var answered = false
            val answer: (String) -> Unit = { result ->
                if (!answered) {
                    answered = true
                    call.resolve(JSObject().apply { put("result", result) })
                }
            }
            personCheck.request(x, y, answer)
            Handler(Looper.getMainLooper()).postDelayed({ answer("none") }, 1500L)
        }
    }

    @PluginMethod
    fun stopSession(call: PluginCall) {
        bridge.executeOnMainThread {
            pendingStartCall = null
            detachSession()
            notifyListeners("sessionEnded", JSObject())
            call.resolve()
        }
    }

    private fun notifyTracking(state: String, message: String) {
        notifyListeners("trackingChanged", JSObject().apply {
            put("state", state)
            put("message", message)
        })
    }

    private fun detachSession() {
        val scene = arView
        arView = null
        if (scene != null) personCheck.cancel()
        val owner = lifecycleOwner
        lifecycleOwner = null
        if (owner != null) {
            try {
                if (owner.registry.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                    owner.registry.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
                }
                if (owner.registry.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                    owner.registry.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
                }
            } catch (_: Exception) {}
        }
        if (scene != null) {
            (scene.parent as? ViewGroup)?.removeView(scene)
            try { scene.lifecycle = null } catch (_: Exception) {}
            try { scene.destroy() } catch (_: Exception) {}
        }
        lastFrameAt = 0L
        lastTrackingState = ""
    }

    override fun handleOnPause() {
        super.handleOnPause()
        val registry = lifecycleOwner?.registry ?: return
        try {
            if (registry.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                registry.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
            }
        } catch (_: Exception) {}
    }

    override fun handleOnResume() {
        super.handleOnResume()
        pendingStartCall?.let { ensureArCore(it); return }
        val registry = lifecycleOwner?.registry ?: return
        try {
            if (registry.currentState.isAtLeast(Lifecycle.State.STARTED) &&
                !registry.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                registry.handleLifecycleEvent(Lifecycle.Event.ON_RESUME)
            }
        } catch (_: Exception) {}
    }

    override fun handleOnDestroy() {
        pendingStartCall = null
        detachSession()
        super.handleOnDestroy()
    }
}
