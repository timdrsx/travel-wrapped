package com.travelwrapped.app

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.location.Geocoder
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class CancelledException : Exception("Cancelled")

class Generator(
    private val ctx: Context,
    private val data: TimelineData,
    private val opts: PlanOptions,
    private val style: MapStyle,
    private val title: String,
    private val listener: Listener,
    private val debugEvery: Int = 0,
) {
    interface Listener {
        fun onStage(text: String, progress: Float)
        fun onPreview(frame: Bitmap)
    }

    @Volatile var cancelled = false

    private fun check() { if (cancelled) throw CancelledException() }

    fun run(): Uri {
        val t0 = System.currentTimeMillis()
        listener.onStage("Preparing your route…", 0f)
        val plan = Planner.build(data, opts)
        Log.i(TAG, "plan: ${plan.n} points, ${plan.strokes.size} strokes, ${plan.totalFrames} frames, ${plan.places.size} places")
        check()

        listener.onStage("Finding the cities…", 0f)
        val toGeocode = (listOfNotNull(plan.farthest) + plan.places.take(299)).distinct()
        Geocoding.resolve(ctx, toGeocode, { d, n -> listener.onStage("Finding the cities… $d / $n", d / n.toFloat()) }, { cancelled })
        plan.finalizePlaces()
        check()

        MapStyle.LEGACY_IDS.forEach { File(ctx.cacheDir, "tiles/$it").deleteRecursively() }
        val store = TileStore(ctx, style)
        val overlay = style.overlay?.let { TileStore(ctx, it) }
        val needed = HashSet<Long>()
        for (f in 0 until plan.totalFrames) {
            Tiling.visit(plan.camX[f], plan.camY[f], plan.camZ[f], style) { l, x, y, _, _, _ -> needed.add(TileStore.key(l, x, y)) }
        }
        val layers = listOfNotNull(store, overlay)
        val total = needed.size * layers.size
        var failed = 0
        listener.onStage("Downloading the map…", 0f)
        layers.forEachIndexed { i, s ->
            val base = i * needed.size
            failed += s.download(needed, { d, _ -> listener.onStage("Downloading the map… ${base + d} / $total", (base + d) / total.toFloat()) }, { cancelled })
        }
        Log.i(TAG, "tiles: ${needed.size} x ${layers.size} needed, $failed failed")
        check()

        val big = VideoEncoder.supports(1080, 1920)
        val out = File(ctx.cacheDir, "travelwrapped.mp4").apply { delete() }
        val renderer = Renderer(plan, style, store, overlay, title)
        val debugDir = if (debugEvery > 0) ctx.getExternalFilesDir("debug")?.apply { mkdirs() } else null
        val enc = if (big) VideoEncoder(out, 1080, 1920, opts.fps, 16_000_000) else VideoEncoder(out, 720, 1280, opts.fps, 9_000_000)
        val tr = System.currentTimeMillis()
        try {
            val total = plan.totalFrames
            for (f in 0 until total) {
                check()
                val bmp = renderer.draw(f)
                enc.encode(bmp, f)
                if (f % 3 == 0) {
                    listener.onStage("Rendering the video… ${100 * f / total}%", f / total.toFloat())
                    listener.onPreview(Bitmap.createScaledBitmap(bmp, 360, 640, true))
                }
                if (debugDir != null && f % debugEvery == 0) {
                    File(debugDir, "frame_%04d.jpg".format(f)).outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 88, it) }
                }
            }
        } finally {
            enc.finish()
        }
        Log.i(TAG, "render: ${System.currentTimeMillis() - tr} ms, total ${System.currentTimeMillis() - t0} ms")
        if (debugDir != null) out.copyTo(File(debugDir, "video.mp4"), overwrite = true)

        listener.onStage("Saving to your gallery…", 1f)
        return saveToGallery(out)
    }

    private fun saveToGallery(file: File): Uri {
        val resolver = ctx.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, "TravelWrapped_${opts.year}_${System.currentTimeMillis() / 1000}.mp4")
            put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
            put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/Travel Wrapped")
            put(MediaStore.Video.Media.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("Could not save the video")
        resolver.openOutputStream(uri)!!.use { o -> file.inputStream().use { it.copyTo(o) } }
        values.clear()
        values.put(MediaStore.Video.Media.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        file.delete()
        return uri
    }

    companion object { const val TAG = "TravelWrapped" }
}

object Geocoding {
    fun resolve(ctx: Context, places: List<Place>, progress: (Int, Int) -> Unit, cancelled: () -> Boolean) {
        if (places.isEmpty() || !Geocoder.isPresent()) return
        val cacheFile = File(ctx.filesDir, "geocache_en.tsv")
        val cache = ConcurrentHashMap<String, String>()
        if (cacheFile.exists()) cacheFile.forEachLine { l ->
            val i = l.indexOf('\t')
            if (i > 0) cache[l.substring(0, i)] = l.substring(i + 1)
        }
        val pool = Executors.newFixedThreadPool(4)
        val done = AtomicInteger()
        try {
            places.map { p ->
                pool.submit {
                    if (cancelled()) return@submit
                    val key = "%.2f,%.2f".format(Locale.US, p.lat, p.lng)
                    val v = cache[key] ?: lookup(ctx, p)?.also { cache[key] = it }
                    v?.split('\t')?.let { parts ->
                        p.locality = parts.getOrNull(0)?.takeIf { it.isNotBlank() }
                        p.countryCode = parts.getOrNull(1)?.takeIf { it.isNotBlank() }
                        p.country = parts.getOrNull(2)?.takeIf { it.isNotBlank() }
                    }
                    progress(done.incrementAndGet(), places.size)
                }
            }.forEach { runCatching { it.get() } }
        } finally {
            pool.shutdownNow()
        }
        runCatching { cacheFile.writeText(cache.entries.joinToString("") { "${it.key}\t${it.value}\n" }) }
    }

    @Suppress("DEPRECATION")
    private fun lookup(ctx: Context, p: Place): String? = try {
        val a = Geocoder(ctx, Locale.ENGLISH).getFromLocation(p.lat, p.lng, 1)?.firstOrNull()
        a?.let { "${it.locality ?: it.subAdminArea ?: it.adminArea ?: ""}\t${it.countryCode ?: ""}\t${it.countryName ?: ""}" }
    } catch (e: Exception) {
        null
    }
}
