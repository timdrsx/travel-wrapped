package com.travelwrapped.app

import android.graphics.Bitmap
import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import java.text.NumberFormat
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

class Renderer(
    private val plan: Plan,
    private val style: MapStyle,
    private val tiles: TileStore,
    private val overlayTiles: TileStore?,
    title: String,
) {
    private val W = Frame.W
    private val H = Frame.H
    val bitmap: Bitmap = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
    private val c = Canvas(bitmap)
    private val title = title.uppercase(Locale.ENGLISH)
    private val fps = plan.fps

    private val black = Typeface.create(Typeface.DEFAULT, 900, false)
    private val bold = Typeface.create(Typeface.DEFAULT, 700, false)
    private val medium = Typeface.create(Typeface.DEFAULT, 500, false)

    private val tilePaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val txt = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textAlign = Paint.Align.CENTER }
    private val path = Path()
    private val src = Rect()
    private val dst = RectF()
    private val rect = RectF()

    private val dateFmt = DateTimeFormatter.ofPattern("MMMM d", Locale.ENGLISH)
    private val nf = NumberFormat.getIntegerInstance(Locale.US)
    private val overlayPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG).apply { alpha = 210 }

    private val topShade = LinearGradient(0f, 0f, 0f, 620f, 0xD0000000.toInt(), 0, Shader.TileMode.CLAMP)
    private val bottomShade = LinearGradient(0f, 1150f, 0f, H.toFloat(), 0, 0xF0000000.toInt(), Shader.TileMode.CLAMP)
    private val vignette = RadialGradient(
        W / 2f, H / 2f, H * 0.72f, intArrayOf(0, 0, 0x8C000000.toInt()), floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP,
    )
    private val brand = intArrayOf(0xFF36C8FF.toInt(), 0xFFA57CFF.toInt(), 0xFFFFB938.toInt())

    private var cx = 0.0
    private var cy = 0.0
    private var z = 0.0
    private var scale = 1.0

    private fun sx(x: Double) = ((x - cx) * scale + W / 2.0).toFloat()
    private fun sy(y: Double) = ((y - cy) * scale + H / 2.0).toFloat()

    fun draw(f: Int): Bitmap {
        cx = plan.camX[f]; cy = plan.camY[f]; z = plan.camZ[f]
        scale = 512.0 * 2.0.pow(z)
        c.drawColor(style.bg)
        drawTiles(tiles, tilePaint)
        if (style.dim > 0) c.drawColor(Color.argb(style.dim, 0, 0, 0))
        if (style.tint != 0) c.drawColor(style.tint)
        overlayTiles?.let { drawTiles(it, overlayPaint) }

        val h = plan.head[f]
        if (h >= 0) {
            drawStrokes(h)
            drawDots(f)
            if (f < plan.outroStart) drawTrail(f, h)
        }
        fill.shader = vignette; c.drawRect(0f, 0f, W.toFloat(), H.toFloat(), fill)
        fill.shader = topShade; c.drawRect(0f, 0f, W.toFloat(), 620f, fill)
        fill.shader = bottomShade; c.drawRect(0f, 1150f, W.toFloat(), H.toFloat(), fill)
        fill.shader = null
        if (h >= 0 && f < plan.outroStart) {
            drawLabels(f)
            drawHead(f, h)
        }
        drawHud(f, h)
        if (f < plan.introFrames + fps) drawIntro(f)
        if (f >= plan.outroStart) drawOutro(f)
        return bitmap
    }

    // ---------------------------------------------------------------- map

    private fun drawTiles(store: TileStore, paint: Paint) {
        Tiling.visit(cx, cy, z, style) { l, x, y, left, top, size ->
            dst.set(floor(left).toFloat(), floor(top).toFloat(), ceil(left + size).toFloat(), ceil(top + size).toFloat())
            drawTile(store, paint, l, x, y)
        }
    }

    private fun drawTile(store: TileStore, paint: Paint, l: Int, x: Int, y: Int) {
        store.get(l, x, y)?.let { c.drawBitmap(it, null, dst, paint); return }
        for (up in 1..min(l, 6)) {
            val b = store.get(l - up, x shr up, y shr up) ?: continue
            val sub = 1 shl up
            val sz = b.width / sub
            val ox = (x and (sub - 1)) * sz
            val oy = (y and (sub - 1)) * sz
            src.set(ox, oy, ox + sz, oy + sz)
            c.drawBitmap(b, src, dst, paint)
            return
        }
    }

    // ---------------------------------------------------------------- paths

    private fun lineScale() = (0.55 + 0.45 * smooth(2.0, 9.0, z)).toFloat()

    private fun drawStrokes(h: Double) {
        val lvl = Planner.lodLevel(z)
        val m = 80 / scale
        val vx0 = cx - W / 2.0 / scale - m; val vx1 = cx + W / 2.0 / scale + m
        val vy0 = cy - H / 2.0 / scale - m; val vy1 = cy + H / 2.0 / scale + m
        val ls = lineScale()
        val hi = floor(h).toInt()
        for (s in plan.strokes) {
            if (s.from >= h) break
            if (s.maxX < vx0 || s.minX > vx1 || s.maxY < vy0 || s.minY > vy1) continue
            path.rewind()
            var first = true
            for (idx in s.lods[lvl]) {
                if (idx > hi) break
                val px = sx(plan.x[idx]); val py = sy(plan.y[idx])
                if (first) { path.moveTo(px, py); first = false } else path.lineTo(px, py)
            }
            if (h < s.to) path.lineTo(sx(plan.hx(h)), sy(plan.hy(h)))
            neon(s.mode.color, ls, s.fresh)
        }
    }

    private fun neon(color: Int, ls: Float, fresh: Boolean) {
        if (fresh) {
            line.blendMode = BlendMode.PLUS
            line.color = color; line.alpha = 30; line.strokeWidth = 26f * ls
            c.drawPath(path, line)
            line.alpha = 70; line.strokeWidth = 10f * ls
            c.drawPath(path, line)
        } else {
            // already-travelled route: a glow that does not accumulate (LIGHTEN = max)
            line.blendMode = BlendMode.LIGHTEN
            line.color = color; line.alpha = 80; line.strokeWidth = 10f * ls
            c.drawPath(path, line)
        }
        line.blendMode = null
        line.color = lighten(color, 0.55f); line.strokeWidth = 3.4f * ls
        c.drawPath(path, line)
    }

    /** Bright comet tail on the last ~1.2 s of travel. */
    private fun drawTrail(f: Int, h: Double) {
        val f0 = max(plan.introFrames, f - (1.2 * fps).toInt())
        val h0 = plan.head[f0]
        if (h - h0 < 1e-6) return
        val ls = lineScale()
        val alphas = intArrayOf(60, 130, 235)
        for (part in 0 until 3) {
            val a = h0 + (h - h0) * part / 3
            val b = h0 + (h - h0) * (part + 1) / 3
            path.rewind()
            var lx = sx(plan.hx(a)); var ly = sy(plan.hy(a))
            path.moveTo(lx, ly)
            val i0 = floor(a).toInt() + 1
            val i1 = floor(b).toInt()
            val stride = max(1, (i1 - i0) / 1500)
            var i = i0
            while (i <= i1) {
                val px = sx(plan.x[i]); val py = sy(plan.y[i])
                if ((px - lx) * (px - lx) + (py - ly) * (py - ly) > 2.5f) { path.lineTo(px, py); lx = px; ly = py }
                i += stride
            }
            path.lineTo(sx(plan.hx(b)), sy(plan.hy(b)))
            line.blendMode = BlendMode.PLUS
            line.color = Color.WHITE; line.alpha = alphas[part] / 4; line.strokeWidth = 14f * ls
            c.drawPath(path, line)
            line.blendMode = null
            line.alpha = alphas[part]; line.strokeWidth = 4.2f * ls
            c.drawPath(path, line)
        }
    }

    private fun drawDots(f: Int) {
        for (d in plan.dots) {
            if (d.frame > f) break
            val px = sx(d.x); val py = sy(d.y)
            if (px < -60 || px > W + 60 || py < -60 || py > H + 60) continue
            val r = 3.2f + min(3f, (ln(d.count.toDouble()) / ln(2.0)).toFloat() * 0.7f)
            fill.blendMode = BlendMode.PLUS
            fill.color = Color.WHITE; fill.alpha = 34
            c.drawCircle(px, py, r * 3f, fill)
            fill.blendMode = null
            fill.alpha = 225
            c.drawCircle(px, py, r, fill)
            val age = f - d.frame
            val life = 0.9 * fps
            if (age < life && f < plan.outroStart) {
                val p = (age / life).toFloat()
                line.color = Color.WHITE; line.alpha = ((1 - p) * 200).toInt(); line.strokeWidth = 3f
                c.drawCircle(px, py, r + easeOut(p) * 48f, line)
            }
        }
    }

    private fun drawHead(f: Int, h: Double) {
        val px = sx(plan.hx(h)); val py = sy(plan.hy(h))
        val col = plan.modeAt(h).color
        fill.shader = RadialGradient(px, py, 70f, intArrayOf(withAlpha(col, 170), withAlpha(col, 0)), null, Shader.TileMode.CLAMP)
        fill.blendMode = BlendMode.PLUS
        c.drawCircle(px, py, 70f, fill)
        fill.shader = null; fill.blendMode = null
        val p = (f % fps) / fps.toFloat()
        line.color = col; line.alpha = ((1 - p) * 190).toInt(); line.strokeWidth = 3f
        c.drawCircle(px, py, 11f + easeOut(p) * 34f, line)
        fill.color = col; fill.alpha = 255
        c.drawCircle(px, py, 11f, fill)
        fill.color = Color.WHITE
        c.drawCircle(px, py, 6.5f, fill)
    }

    private fun drawLabels(f: Int) {
        val dur = 2.4 * fps
        for (lb in plan.labels) {
            if (lb.frame > f) break
            val age = f - lb.frame
            if (age > dur) continue
            val a = (min(1.0, age / (0.3 * fps)) * min(1.0, (dur - age) / (0.4 * fps))).toFloat()
            val px = sx(lb.x); val py = sy(lb.y)
            if (px < 0 || px > W || py < 380 || py > 1480) continue
            val rise = (1 - easeOut(min(1f, age / (0.4f * fps)))) * 18f
            txt.typeface = bold; txt.textSize = 46f; txt.letterSpacing = 0f
            val w = max(txt.measureText(lb.title), lb.subtitle?.let { txt.textSize = 28f; txt.measureText(it.uppercase(Locale.ENGLISH)) } ?: 0f)
            val right = px + 28 + w > W - 50
            txt.textAlign = if (right) Paint.Align.RIGHT else Paint.Align.LEFT
            val tx = if (right) px - 28 else px + 28
            txt.setShadowLayer(14f, 0f, 2f, withAlpha(Color.BLACK, (a * 220).toInt()))
            txt.textSize = 46f; txt.alpha = (a * 255).toInt()
            c.drawText(lb.title, tx, py - 14 + rise, txt)
            lb.subtitle?.let {
                txt.typeface = medium; txt.textSize = 28f; txt.letterSpacing = 0.18f; txt.alpha = (a * 200).toInt()
                c.drawText(it.uppercase(Locale.ENGLISH), tx, py + 26 + rise, txt)
            }
            txt.clearShadowLayer(); txt.textAlign = Paint.Align.CENTER; txt.letterSpacing = 0f; txt.alpha = 255
        }
    }

    // ---------------------------------------------------------------- HUD

    private fun drawHud(f: Int, h: Double) {
        val a = when {
            f < plan.introFrames -> smooth(plan.introFrames - 0.7 * fps, plan.introFrames.toDouble(), f.toDouble())
            f >= plan.outroStart -> 1 - smooth(plan.outroStart.toDouble(), plan.outroStart + 0.45 * fps, f.toDouble())
            else -> 1.0
        }.toFloat()
        if (a <= 0.01f) return
        val al = (a * 255).toInt()
        val hh = if (h < 0) 0.0 else h

        txt.typeface = medium; txt.textSize = 30f; txt.letterSpacing = 0.3f; txt.alpha = (al * 0.8f).toInt()
        c.drawText(title, W / 2f, 300f, txt)
        val date = Instant.ofEpochMilli(plan.timeAt(hh)).atZone(plan.zone).toLocalDate()
        txt.typeface = black; txt.textSize = 100f; txt.letterSpacing = 0.02f; txt.alpha = al
        c.drawText(date.format(dateFmt).uppercase(Locale.ENGLISH), W / 2f, 408f, txt)

        val km = if (f >= plan.outroStart) plan.totalKm else plan.kmAt(hh)
        val cols = if (plan.hasGeo) listOf(
            nf.format(km.toLong()) to "KILOMETERS",
            plan.countriesAt[f].toString() to if (plan.countriesAt[f] == 1) "COUNTRY" else "COUNTRIES",
            plan.citiesAt[f].toString() to if (plan.citiesAt[f] == 1) "CITY" else "CITIES",
        ) else listOf(
            nf.format(km.toLong()) to "KILOMETERS",
            plan.dots.count { it.frame <= f }.toString() to "PLACES",
            "${(100 * date.dayOfYear / date.lengthOfYear())}%" to "OF THE YEAR",
        )
        for ((i, col) in cols.withIndex()) {
            val x = W * (1 + 2 * i) / 6f
            txt.typeface = black; txt.textSize = 74f; txt.letterSpacing = 0f; txt.alpha = al
            c.drawText(col.first, x, 1512f, txt)
            txt.typeface = medium; txt.textSize = 22f; txt.letterSpacing = 0.22f; txt.alpha = (al * 0.6f).toInt()
            c.drawText(col.second, x, 1556f, txt)
        }
        // legend
        val modes = plan.modesUsed
        txt.typeface = medium; txt.textSize = 24f; txt.letterSpacing = 0.05f
        val widths = modes.map { txt.measureText(it.label) + 30f }
        var x = W / 2f - (widths.sum() + 26f * (modes.size - 1)) / 2f
        for ((i, m) in modes.withIndex()) {
            fill.color = m.color; fill.alpha = al
            c.drawCircle(x + 7f, 1611f, 7f, fill)
            txt.textAlign = Paint.Align.LEFT; txt.alpha = (al * 0.75f).toInt()
            c.drawText(m.label, x + 22f, 1619f, txt)
            x += widths[i] + 26f
        }
        txt.textAlign = Paint.Align.CENTER
        txt.typeface = medium; txt.textSize = 17f; txt.letterSpacing = 0.05f; txt.alpha = (al * 0.4f).toInt()
        c.drawText("$CREDIT  ·  ${style.attribution}", W / 2f, 1668f, txt)
        txt.alpha = 255; txt.letterSpacing = 0f
    }

    private fun drawIntro(f: Int) {
        val I = plan.introFrames.toDouble()
        val ff = f.toDouble()
        val dim = 1 - smooth(I - 0.8 * fps, I, ff)
        if (dim > 0) c.drawColor(Color.argb((dim * 140).toInt(), 0, 0, 0))
        val a = (smooth(0.0, 0.5 * fps, ff) * (1 - smooth(I - 0.7 * fps, I, ff))).toFloat()
        if (a <= 0.01f) return
        val grow = 0.94f + 0.06f * easeOut((ff / I).toFloat().coerceIn(0f, 1f))
        c.save()
        c.scale(grow, grow, W / 2f, 900f)
        txt.typeface = black; txt.textSize = 290f; txt.letterSpacing = -0.02f; txt.alpha = 255
        val yw = txt.measureText(plan.year.toString())
        txt.shader = LinearGradient(W / 2f - yw / 2, 0f, W / 2f + yw / 2, 0f, brand, null, Shader.TileMode.CLAMP)
        txt.alpha = (a * 255).toInt()
        c.drawText(plan.year.toString(), W / 2f, 980f, txt)
        txt.shader = null
        txt.typeface = medium; txt.textSize = 36f; txt.letterSpacing = 0.32f; txt.alpha = (a * 230).toInt()
        c.drawText(title, W / 2f, 1070f, txt)
        c.restore()
        txt.letterSpacing = 0f; txt.alpha = 255
    }

    private fun drawOutro(f: Int) {
        val t = (f - plan.outroStart) / fps.toDouble()
        fun appear(i: Int): Float = easeOut(((t - 0.5 - i * 0.22) / 0.5).toFloat().coerceIn(0f, 1f))

        val card = appear(0)
        if (card <= 0f) return
        rect.set(60f, 820f, W - 60f, 1640f)
        fill.color = 0xFF0B0E14.toInt(); fill.alpha = (card * 205).toInt()
        c.drawRoundRect(rect, 44f, 44f, fill)
        line.color = Color.WHITE; line.alpha = (card * 38).toInt(); line.strokeWidth = 2f
        c.drawRoundRect(rect, 44f, 44f, line)

        fun text(i: Int, s: String, y: Float, size: Float, face: Typeface, spacing: Float, alpha: Float, gradient: Boolean = false) {
            val a = appear(i)
            if (a <= 0f) return
            txt.typeface = face; txt.textSize = size; txt.letterSpacing = spacing
            if (gradient) {
                val w = txt.measureText(s)
                txt.shader = LinearGradient(W / 2f - w / 2, 0f, W / 2f + w / 2, 0f, brand, null, Shader.TileMode.CLAMP)
            }
            txt.alpha = (a * alpha * 255).toInt()
            c.drawText(s, W / 2f, y + (1 - a) * 26f, txt)
            txt.shader = null
        }

        text(0, plan.year.toString(), 975f, 150f, black, 0f, 1f, gradient = true)
        text(1, title, 1030f, 28f, medium, 0.3f, 0.75f)
        val kmShown = plan.totalKm * easeOut(((t - 0.9) / 1.2).toFloat().coerceIn(0f, 1f))
        text(2, "${nf.format(kmShown.toLong())} km", 1150f, 96f, black, 0f, 1f)
        val tours = plan.totalKm / Geo.EARTH_KM
        val toursTxt = if (tours >= 1) "that's %.1f times around the Earth".format(Locale.US, tours)
        else "that's %.0f%% of the way around the Earth".format(Locale.US, tours * 100)
        text(3, toursTxt, 1203f, 32f, medium, 0.02f, 0.75f)
        plan.farthest?.let { p ->
            val city = p.locality?.takeIf { it.isNotBlank() }
            val country = p.country?.takeIf { it.isNotBlank() }
            val name = when {
                city != null && country != null -> "$city, $country"
                else -> city ?: country
            }
            if (name != null && plan.farthestKm > 30) {
                val s = "Farthest: $name · ${nf.format(plan.farthestKm.toLong())} km from home"
                // shrink long names (e.g. "United States") so the line stays inside the card
                txt.typeface = medium; txt.textSize = 27f; txt.letterSpacing = 0.02f
                val size = (27f * 860f / txt.measureText(s)).coerceAtMost(27f)
                text(3, s, 1250f, size, medium, 0.02f, 0.6f)
            }
        }

        val stats = ArrayList<Pair<String, String>>()
        if (plan.hasGeo) {
            stats.add(plan.countries.toString() to if (plan.countries == 1) "COUNTRY" else "COUNTRIES")
            stats.add(plan.cities.toString() to if (plan.cities == 1) "CITY" else "CITIES")
        } else stats.add(plan.dots.size.toString() to "PLACES")
        stats.add(plan.flights.toString() to if (plan.flights == 1) "FLIGHT" else "FLIGHTS")
        val sa = appear(4)
        if (sa > 0f) for ((i, s) in stats.withIndex()) {
            val x = W * (2 * i + 1) / (2f * stats.size)
            txt.typeface = black; txt.textSize = 62f; txt.letterSpacing = 0f; txt.alpha = (sa * 255).toInt()
            c.drawText(s.first, x, 1345f + (1 - sa) * 26f, txt)
            txt.typeface = medium; txt.textSize = 21f; txt.letterSpacing = 0.22f; txt.alpha = (sa * 150).toInt()
            c.drawText(s.second, x, 1383f + (1 - sa) * 26f, txt)
        }

        val modes = plan.modesUsed.sortedByDescending { plan.kmByMode[it.ordinal] }.take(5)
        val maxKm = modes.maxOfOrNull { plan.kmByMode[it.ordinal] } ?: 1.0
        val top = 1440f
        val step = if (modes.size > 4) 38f else 44f
        // bars stop before the widest km value so the numbers never overlap them
        txt.typeface = bold; txt.textSize = 26f; txt.letterSpacing = 0.02f
        val kmW = modes.maxOfOrNull { txt.measureText("${nf.format(plan.kmByMode[it.ordinal].toLong())} km") } ?: 0f
        val barX = 270f
        val barMax = (W - 120f - kmW - 30f) - barX
        for ((i, m) in modes.withIndex()) {
            val a = appear(5 + i)
            if (a <= 0f) continue
            val y = top + i * step
            txt.textAlign = Paint.Align.LEFT; txt.typeface = medium; txt.textSize = 26f; txt.letterSpacing = 0.02f
            txt.alpha = (a * 220).toInt()
            c.drawText(m.label, 120f, y + 9f, txt)
            val bw = (barMax * (plan.kmByMode[m.ordinal] / maxKm).toFloat() * a).coerceAtLeast(10f)
            rect.set(barX, y - 6f, barX + bw, y + 8f)
            fill.color = m.color; fill.alpha = (a * 255).toInt()
            c.drawRoundRect(rect, 7f, 7f, fill)
            txt.textAlign = Paint.Align.RIGHT; txt.typeface = bold
            c.drawText("${nf.format(plan.kmByMode[m.ordinal].toLong())} km", W - 120f, y + 9f, txt)
        }
        txt.textAlign = Paint.Align.CENTER
        // credits under the recap card (the HUD line has faded out by now)
        val ca = appear(5 + modes.size)
        if (ca > 0f) {
            txt.typeface = medium; txt.textSize = 22f; txt.letterSpacing = 0.12f; txt.alpha = (ca * 150).toInt()
            c.drawText(CREDIT.uppercase(Locale.ENGLISH), W / 2f, 1690f, txt)
            txt.textSize = 16f; txt.letterSpacing = 0.05f; txt.alpha = (ca * 90).toInt()
            c.drawText(style.attribution, W / 2f, 1720f, txt)
        }
        txt.alpha = 255; txt.letterSpacing = 0f
    }

    companion object {
        const val CREDIT = "Travel Wrapped by @timdrsx"
    }

    // ---------------------------------------------------------------- utils

    private fun smooth(e0: Double, e1: Double, v: Double): Double {
        val t = ((v - e0) / (e1 - e0)).coerceIn(0.0, 1.0)
        return t * t * (3 - 2 * t)
    }

    private fun easeOut(p: Float) = 1 - (1 - p) * (1 - p) * (1 - p)

    private fun withAlpha(c: Int, a: Int) = (c and 0x00FFFFFF) or (a.coerceIn(0, 255) shl 24)

    private fun lighten(c: Int, f: Float): Int {
        val r = Color.red(c); val g = Color.green(c); val b = Color.blue(c)
        return Color.rgb((r + (255 - r) * f).toInt(), (g + (255 - g) * f).toInt(), (b + (255 - b) * f).toInt())
    }
}
