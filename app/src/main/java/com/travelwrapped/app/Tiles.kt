package com.travelwrapped.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

class MapStyle(
    val id: String,
    val label: String,
    private val url: String,
    /** optional transparent layer drawn on top (place names), same tiling as the base */
    val overlay: MapStyle?,
    val tilePx: Int,
    val maxZ: Int,
    /** black overlay alpha (0-255) to make neon lines pop */
    val dim: Int,
    /** ARGB colour wash on top of tiles (0 = none) */
    val tint: Int,
    val bg: Int,
    val attribution: String,
) {
    fun level(z: Double): Int = floor(z + ln(512.0 / tilePx) / ln(2.0) + 0.5).toInt().coerceIn(0, maxZ)

    fun url(z: Int, x: Int, y: Int): String = url
        .replace("{s}", "abcd"[(x + y) and 3].toString())
        .replace("{z}", z.toString()).replace("{x}", x.toString()).replace("{y}", y.toString())

    companion object {
        private const val ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services"
        private const val DARK_ATTR = "© Esri, HERE, Garmin, OpenStreetMap contributors"
        private val NIGHT_LABELS = MapStyle(
            "night_ref", "", "$ESRI/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
            null, 256, 16, 0, 0, 0, "",
        )
        val ALL = listOf(
            MapStyle(
                "night", "Night", "$ESRI/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
                null, 256, 16, 125, 0x220A2A6A, 0xFF0B0F17.toInt(), DARK_ATTR,
            ),
            MapStyle(
                "night_labels", "Night + names", "$ESRI/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
                NIGHT_LABELS, 256, 16, 125, 0x220A2A6A, 0xFF0B0F17.toInt(), DARK_ATTR,
            ),
            MapStyle(
                "sat", "Satellite", "$ESRI/World_Imagery/MapServer/tile/{z}/{y}/{x}",
                null, 256, 18, 105, 0x1A001830, 0xFF04070C.toInt(), "© Esri, Maxar, Earthstar Geographics",
            ),
        )

        /** Tile caches of styles that no longer exist (CARTO now serves "API key required" images). */
        val LEGACY_IDS = listOf("dark", "darklabels")
    }
}

object Tiling {
    /** Calls [fn] for every tile covering the frame: level, wrapped x, y, left, top, size (screen px). */
    fun visit(cx: Double, cy: Double, z: Double, style: MapStyle, fn: (Int, Int, Int, Double, Double, Double) -> Unit) {
        val l = style.level(z)
        val n = 1 shl l
        val scale = 512.0 * 2.0.pow(z)
        val size = scale / n
        val left = cx * scale - Frame.W / 2.0
        val top = cy * scale - Frame.H / 2.0
        val x0 = floor(left / size).toInt()
        val x1 = floor((left + Frame.W) / size).toInt()
        val y0 = max(0, floor(top / size).toInt())
        val y1 = min(n - 1, floor((top + Frame.H) / size).toInt())
        for (ty in y0..y1) for (tx in x0..x1) {
            val wx = ((tx % n) + n) % n
            fn(l, wx, ty, tx * size - left, ty * size - top, size)
        }
    }
}

class TileStore(ctx: Context, private val style: MapStyle) {
    private val dir = File(ctx.cacheDir, "tiles/${style.id}")
    private val mem = object : LruCache<Long, Bitmap>((Runtime.getRuntime().maxMemory() / 4).toInt()) {
        override fun sizeOf(key: Long, value: Bitmap) = value.byteCount
    }

    companion object {
        fun key(z: Int, x: Int, y: Int): Long = (z.toLong() shl 50) or (x.toLong() shl 25) or y.toLong()
        private fun kz(k: Long) = (k ushr 50).toInt()
        private fun kx(k: Long) = ((k ushr 25) and 0x1FFFFFF).toInt()
        private fun ky(k: Long) = (k and 0x1FFFFFF).toInt()
    }

    private fun file(k: Long) = File(dir, "${kz(k)}/${kx(k)}/${ky(k)}.img")

    fun get(z: Int, x: Int, y: Int): Bitmap? {
        val k = key(z, x, y)
        mem.get(k)?.let { return it }
        val f = file(k)
        if (!f.exists()) return null
        val b = BitmapFactory.decodeFile(f.path) ?: return null
        mem.put(k, b)
        return b
    }

    /** Downloads the missing tiles; returns the number of failures. */
    fun download(keys: Collection<Long>, progress: (Int, Int) -> Unit, cancelled: () -> Boolean): Int {
        val todo = keys.filter { !file(it).exists() }
        if (todo.isEmpty()) return 0
        val pool = Executors.newFixedThreadPool(8)
        val done = AtomicInteger()
        val failed = AtomicInteger()
        try {
            todo.map { k ->
                pool.submit {
                    if (!cancelled() && !fetch(k)) failed.incrementAndGet()
                    val d = done.incrementAndGet()
                    if (d % 8 == 0 || d == todo.size) progress(d, todo.size)
                }
            }.forEach { runCatching { it.get() } }
        } finally {
            pool.shutdownNow()
        }
        return failed.get()
    }

    private fun fetch(k: Long): Boolean {
        val f = file(k)
        repeat(3) { attempt ->
            try {
                val conn = URL(style.url(kz(k), kx(k), ky(k))).openConnection() as HttpURLConnection
                conn.connectTimeout = 15_000
                conn.readTimeout = 20_000
                conn.setRequestProperty("User-Agent", "TravelWrapped/1.0 (Android)")
                val code = conn.responseCode
                if (code == 200) {
                    f.parentFile?.mkdirs()
                    val tmp = File(f.path + ".part")
                    conn.inputStream.use { i -> tmp.outputStream().use { i.copyTo(it) } }
                    return tmp.renameTo(f)
                }
                conn.disconnect()
                if (code == 404) return false
            } catch (e: IOException) {
                // retry
            }
            Thread.sleep(600L * (attempt + 1))
        }
        return false
    }
}
