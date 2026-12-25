package com.realstrike.ar

import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.PointF
import android.graphics.RectF
import android.media.Image
import com.google.ar.core.Coordinates2d
import com.google.ar.core.Frame
import com.google.ar.core.exceptions.NotYetAvailableException
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.pose.Pose
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.PoseLandmark
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Answers "is a visible person under the crosshair?" from the ARCore camera
 * image. It runs on the phone, only when a shot is fired; no frame leaves it.
 */
class PersonCheck {
    private val detector = PoseDetection.getClient(
        PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.SINGLE_IMAGE_MODE).build()
    )
    private val waiting = mutableListOf<(String) -> Unit>()
    private var aimX = 0f
    private var aimY = 0f
    private var busy = false
    private var misses = 0

    /** x and y are the crosshair position as fractions of the camera view. */
    fun request(x: Float, y: Float, done: (String) -> Unit) {
        if (waiting.isEmpty()) {
            aimX = x
            aimY = y
            misses = 0
        }
        waiting.add(done)
    }

    fun cancel() = finish("none")

    private fun finish(result: String) {
        busy = false
        val calls = waiting.toList()
        waiting.clear()
        calls.forEach { it(result) }
    }

    /** Call for every ARCore frame, on the thread that delivers it. */
    fun onFrame(frame: Frame, viewWidth: Int, viewHeight: Int) {
        if (waiting.isEmpty() || busy) return
        val image = try {
            frame.acquireCameraImage()
        } catch (_: NotYetAvailableException) {
            if (++misses > 10) finish("none")
            return
        } catch (_: Exception) {
            finish("none")
            return
        }
        busy = true
        try {
            // The crosshair, and a point just above it, in camera image pixels.
            val view = floatArrayOf(
                aimX * viewWidth, aimY * viewHeight,
                aimX * viewWidth, aimY * viewHeight - 100f
            )
            val pixels = FloatArray(4)
            frame.transformCoordinates2d(Coordinates2d.VIEW, view, Coordinates2d.IMAGE_PIXELS, pixels)
            val upX = pixels[2] - pixels[0]
            val upY = pixels[3] - pixels[1]
            val rotation = if (abs(upX) > abs(upY)) {
                if (upX > 0) 270f else 90f
            } else {
                if (upY > 0) 180f else 0f
            }

            // Look only around the crosshair, so other people in view do not count.
            val side = min(image.width, image.height) * 3 / 4
            val left = (pixels[0].toInt() - side / 2).coerceIn(0, image.width - side)
            val top = (pixels[1].toInt() - side / 2).coerceIn(0, image.height - side)
            val crop = toBitmap(image, left, top, side)

            val turn = Matrix().apply { postRotate(rotation) }
            val bounds = RectF(0f, 0f, side.toFloat(), side.toFloat()).also { turn.mapRect(it) }
            val upright = Bitmap.createBitmap(crop, 0, 0, side, side, turn, true)
            val aim = floatArrayOf(pixels[0] - left, pixels[1] - top)
            turn.mapPoints(aim)
            val point = PointF(aim[0] - bounds.left, aim[1] - bounds.top)

            detector.process(InputImage.fromBitmap(upright, 0))
                .addOnSuccessListener { pose -> finish(classify(pose, point)) }
                .addOnFailureListener { finish("none") }
        } catch (_: Exception) {
            finish("none")
        } finally {
            image.close()
        }
    }

    private fun toBitmap(image: Image, left: Int, top: Int, side: Int): Bitmap {
        val (yPlane, uPlane, vPlane) = image.planes
        val colors = IntArray(side * side)
        for (row in 0 until side) {
            val y = top + row
            for (column in 0 until side) {
                val x = left + column
                val luma = yPlane.buffer.get(y * yPlane.rowStride + x * yPlane.pixelStride).toInt() and 255
                val chroma = (y / 2) * uPlane.rowStride + (x / 2) * uPlane.pixelStride
                val u = (uPlane.buffer.get(chroma).toInt() and 255) - 128
                val v = (vPlane.buffer.get((y / 2) * vPlane.rowStride + (x / 2) * vPlane.pixelStride).toInt() and 255) - 128
                val r = (luma + 1.402f * v).toInt().coerceIn(0, 255)
                val g = (luma - 0.344f * u - 0.714f * v).toInt().coerceIn(0, 255)
                val b = (luma + 1.772f * u).toInt().coerceIn(0, 255)
                colors[row * side + column] = -0x1000000 or (r shl 16) or (g shl 8) or b
            }
        }
        return Bitmap.createBitmap(colors, side, side, Bitmap.Config.ARGB_8888)
    }

    /**
     * "head", "body" or "none". Only landmarks the model can actually see count,
     * so body parts it merely guesses behind a wall or cover cannot be hit.
     */
    private fun classify(pose: Pose, aim: PointF): String {
        fun seen(type: Int): PointF? =
            pose.getPoseLandmark(type)?.takeIf { it.inFrameLikelihood >= 0.8f }?.position
        fun gap(a: PointF, b: PointF) = hypot(a.x - b.x, a.y - b.y)

        val nose = seen(PoseLandmark.NOSE)
        val leftShoulder = seen(PoseLandmark.LEFT_SHOULDER)
        val rightShoulder = seen(PoseLandmark.RIGHT_SHOULDER)
        val shoulder = leftShoulder ?: rightShoulder ?: return "none"
        val width = max(
            if (leftShoulder != null && rightShoulder != null) gap(leftShoulder, rightShoulder) else 0f,
            if (nose != null) gap(nose, shoulder) else 24f
        )
        if (nose != null && gap(aim, nose) <= max(width * 0.35f, 12f)) return "head"

        val limbs = listOf(
            PoseLandmark.LEFT_SHOULDER to PoseLandmark.RIGHT_SHOULDER,
            PoseLandmark.LEFT_SHOULDER to PoseLandmark.LEFT_HIP,
            PoseLandmark.RIGHT_SHOULDER to PoseLandmark.RIGHT_HIP,
            PoseLandmark.LEFT_HIP to PoseLandmark.RIGHT_HIP,
            PoseLandmark.LEFT_SHOULDER to PoseLandmark.RIGHT_HIP,
            PoseLandmark.RIGHT_SHOULDER to PoseLandmark.LEFT_HIP,
            PoseLandmark.LEFT_SHOULDER to PoseLandmark.LEFT_ELBOW,
            PoseLandmark.RIGHT_SHOULDER to PoseLandmark.RIGHT_ELBOW,
            PoseLandmark.LEFT_HIP to PoseLandmark.LEFT_KNEE,
            PoseLandmark.RIGHT_HIP to PoseLandmark.RIGHT_KNEE
        )
        val onBody = limbs.any { (from, to) ->
            val a = seen(from)
            val b = seen(to)
            if (a == null || b == null) return@any false
            val dx = b.x - a.x
            val dy = b.y - a.y
            val along = (((aim.x - a.x) * dx + (aim.y - a.y) * dy) / max(dx * dx + dy * dy, 1f)).coerceIn(0f, 1f)
            gap(aim, PointF(a.x + dx * along, a.y + dy * along)) <= width * 0.3f
        }
        return if (onBody) "body" else "none"
    }

    fun close() {
        cancel()
        detector.close()
    }
}
