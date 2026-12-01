package com.travelwrapped.app

import android.app.Activity
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import java.io.File
import java.io.InputStream
import java.text.NumberFormat
import java.time.ZoneId
import kotlin.concurrent.thread

class MainActivity : Activity() {
    companion object {
        private const val PICK = 1
        private var data: TimelineData? = null
    }

    private val prefs by lazy { getSharedPreferences("app", MODE_PRIVATE) }
    private val zone: ZoneId = ZoneId.systemDefault()
    private val nf = NumberFormat.getIntegerInstance(java.util.Locale.US)

    private lateinit var status: TextView
    private lateinit var importBtn: Button
    private lateinit var optionsCard: LinearLayout
    private lateinit var yearSpinner: Spinner
    private lateinit var titleEdit: EditText
    private lateinit var durationGroup: RadioGroup
    private lateinit var styleGroup: RadioGroup
    private lateinit var privacy: CheckBox
    private lateinit var hideHomeNames: CheckBox
    private lateinit var generateBtn: Button
    private lateinit var progressCard: LinearLayout
    private lateinit var stage: TextView
    private lateinit var progress: ProgressBar
    private lateinit var preview: ImageView
    private lateinit var resultRow: LinearLayout

    private var years: List<Int> = emptyList()
    private var resultUri: Uri? = null
    @Volatile private var generator: Generator? = null

    private val durations = listOf(15, 30, 45, 60)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.TRANSPARENT
        setContentView(buildUi())

        val debuggable = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        val auto = intent.getStringExtra("auto_file")
        when {
            debuggable && auto != null -> autoRun(File(auto))
            intent.action == Intent.ACTION_SEND -> {
                @Suppress("DEPRECATION")
                (intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))?.let { load(it, false) }
            }
            intent.action == Intent.ACTION_VIEW -> intent.data?.let { load(it, false) }
            data != null -> onData(data!!)
            else -> prefs.getString("uri", null)?.let { s ->
                val uri = Uri.parse(s)
                if (contentResolver.persistedUriPermissions.any { it.uri == uri }) load(uri, false)
            }
        }
    }

    // ------------------------------------------------------------------ UI

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun card(title: String): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply { setColor(0xFF141A24.toInt()); cornerRadius = dp(22).toFloat() }
        setPadding(dp(20), dp(18), dp(20), dp(20))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(16) }
        addView(TextView(context).apply {
            text = title; textSize = 13f; letterSpacing = 0.15f; setTextColor(0xFF8A96AA.toInt())
            typeface = Typeface.create(Typeface.DEFAULT, 700, false)
        })
    }

    private fun label(s: String) = TextView(this).apply {
        text = s; textSize = 14f; setTextColor(0xFFB7C0CF.toInt())
        setPadding(0, dp(14), 0, dp(4))
    }

    private fun primary(text: String) = Button(this).apply {
        this.text = text; isAllCaps = false; textSize = 16f
        typeface = Typeface.create(Typeface.DEFAULT, 800, false)
        setTextColor(0xFF06121C.toInt())
        background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(0xFF36C8FF.toInt(), 0xFFA57CFF.toInt())).apply { cornerRadius = dp(16).toFloat() }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54)).apply { topMargin = dp(14) }
        stateListAnimator = null
    }

    private fun secondary(text: String) = Button(this).apply {
        this.text = text; isAllCaps = false; textSize = 15f; setTextColor(Color.WHITE)
        background = GradientDrawable().apply { setColor(0xFF232B38.toInt()); cornerRadius = dp(16).toFloat() }
        layoutParams = LinearLayout.LayoutParams(0, dp(50), 1f).apply { topMargin = dp(14); marginEnd = dp(6); marginStart = dp(6) }
        stateListAnimator = null
    }

    private fun radios(base: Int, options: List<String>, checked: Int) = RadioGroup(this).apply {
        orientation = RadioGroup.HORIZONTAL
        options.forEachIndexed { i, s ->
            addView(RadioButton(context).apply { id = base + i; text = s; setTextColor(Color.WHITE); textSize = 14f; setPadding(0, 0, dp(6), 0) })
        }
        check(base + checked)
    }

    @Suppress("DEPRECATION")
    private fun buildUi(): View {
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(20), dp(20), dp(28)) }
        val scroll = ScrollView(this).apply { setBackgroundColor(0xFF0B0E14.toInt()); addView(root); isFillViewport = true }
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            v.setPadding(0, insets.systemWindowInsetTop, 0, insets.systemWindowInsetBottom); insets
        }

        root.addView(TextView(this).apply {
            text = "Travel Wrapped"; textSize = 34f; setTextColor(Color.WHITE)
            typeface = Typeface.create(Typeface.DEFAULT, 900, false)
            setPadding(0, dp(12), 0, 0)
        })
        root.addView(TextView(this).apply {
            text = "Your year of travel, as a video for your stories and reels."
            textSize = 15f; setTextColor(0xFF8A96AA.toInt())
        })

        val c1 = card("1 · YOUR DATA")
        c1.addView(TextView(this).apply {
            text = "On your phone: Settings → Location → Location services → Timeline → Export Timeline data. Then import the Timeline.json file here.\n\nYour trips are processed on your phone. Only map tiles are downloaded, and the places you visited are looked up through Android's geocoding service to show city names."
            textSize = 14f; setTextColor(0xFFB7C0CF.toInt()); setLineSpacing(0f, 1.15f); setPadding(0, dp(8), 0, 0)
        })
        importBtn = primary("Import Timeline.json").apply { setOnClickListener { pick() } }
        c1.addView(importBtn)
        status = TextView(this).apply { textSize = 14f; setTextColor(0xFF3DFFB0.toInt()); setPadding(0, dp(12), 0, 0); visibility = View.GONE }
        c1.addView(status)
        root.addView(c1)

        optionsCard = card("2 · YOUR VIDEO").apply { visibility = View.GONE }
        optionsCard.addView(label("Year"))
        yearSpinner = Spinner(this)
        optionsCard.addView(yearSpinner)
        optionsCard.addView(label("Title"))
        titleEdit = EditText(this).apply {
            setText(prefs.getString("title_en", "My year in motion")); setTextColor(Color.WHITE)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES; maxLines = 1
        }
        optionsCard.addView(titleEdit)
        optionsCard.addView(label("Length"))
        durationGroup = radios(1000, durations.map { "$it s" }, durations.indexOf(prefs.getInt("duration", 30)).coerceAtLeast(0))
        optionsCard.addView(durationGroup)
        optionsCard.addView(label("Map style"))
        styleGroup = radios(2000, MapStyle.ALL.map { it.label }, prefs.getInt("style", 0).coerceIn(0, MapStyle.ALL.size - 1))
        optionsCard.addView(styleGroup)
        privacy = CheckBox(this).apply {
            text = "Don't zoom in close on my home"; setTextColor(0xFFB7C0CF.toInt()); isChecked = prefs.getBoolean("privacy", true)
            setPadding(0, dp(4), 0, 0)
        }
        optionsCard.addView(privacy.apply { (layoutParams as? LinearLayout.LayoutParams)?.topMargin = dp(10) })
        hideHomeNames = CheckBox(this).apply {
            text = "Hide the names of towns near my home"; setTextColor(0xFFB7C0CF.toInt()); isChecked = prefs.getBoolean("hideHomeNames", true)
        }
        optionsCard.addView(hideHomeNames)
        optionsCard.addView(TextView(this).apply {
            text = "Towns within 20 km of your home are still counted, but their names never appear in the video. The “Night + names” map style shows every town name, so prefer “Night” or “Satellite” if you live in a small place."
            textSize = 12f; setTextColor(0xFF6E7A8E.toInt()); setLineSpacing(0f, 1.1f); setPadding(dp(32), 0, 0, 0)
        })
        generateBtn = primary("Create video").apply { setOnClickListener { if (generator == null) generate() else cancel() } }
        optionsCard.addView(generateBtn)
        root.addView(optionsCard)

        progressCard = card("3 · RENDERING").apply { visibility = View.GONE }
        stage = TextView(this).apply { textSize = 15f; setTextColor(Color.WHITE); setPadding(0, dp(8), 0, dp(6)) }
        progressCard.addView(stage)
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { max = 1000 }
        progressCard.addView(progress)
        preview = ImageView(this).apply {
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = LinearLayout.LayoutParams(dp(220), dp(391)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(14) }
            background = GradientDrawable().apply { setColor(Color.BLACK); cornerRadius = dp(14).toFloat() }
            clipToOutline = true
        }
        progressCard.addView(preview)
        resultRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; visibility = View.GONE }
        resultRow.addView(secondary("Watch").apply { setOnClickListener { open() } })
        resultRow.addView(secondary("Share").apply { setOnClickListener { share() } })
        progressCard.addView(resultRow)
        root.addView(progressCard)

        root.addView(TextView(this).apply {
            text = "Travel Wrapped ${packageManager.getPackageInfo(packageName, 0).versionName} · © 2026 timdrsx\ngithub.com/timdrsx"
            textSize = 12f; setTextColor(0xFF5E6A7E.toInt()); gravity = Gravity.CENTER
            setLineSpacing(0f, 1.2f); setPadding(0, dp(24), 0, dp(8))
            setOnClickListener {
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/timdrsx"))) }
            }
        })
        return scroll
    }

    // ------------------------------------------------------------------ import

    private fun pick() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        @Suppress("DEPRECATION")
        startActivityForResult(i, PICK)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, intent: Intent?) {
        super.onActivityResult(requestCode, resultCode, intent)
        if (requestCode == PICK && resultCode == RESULT_OK) intent?.data?.let { load(it, true) }
    }

    private fun load(uri: Uri, persist: Boolean) {
        if (persist) runCatching {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            prefs.edit().putString("uri", uri.toString()).apply()
        }
        val size = runCatching {
            contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { if (it.moveToFirst()) it.getLong(0) else -1L } ?: -1L
        }.getOrDefault(-1L)
        parse({ contentResolver.openInputStream(uri) ?: throw IllegalStateException("unreadable file") }, size)
    }

    private fun parse(open: () -> InputStream, size: Long, then: (() -> Unit)? = null) {
        status.visibility = View.VISIBLE
        status.setTextColor(0xFFB7C0CF.toInt())
        status.text = "Reading the file…"
        importBtn.isEnabled = false
        thread {
            try {
                val d = open().use { TimelineParser.parse(it, size) { p -> runOnUiThread { status.text = "Reading the file… ${(p * 100).toInt()}%" } } }
                runOnUiThread { onData(d); then?.invoke() }
            } catch (e: Throwable) {
                runOnUiThread {
                    status.setTextColor(0xFFFF6B6B.toInt())
                    status.text = "Could not read this file (${e.message ?: e.javaClass.simpleName})."
                    importBtn.isEnabled = true
                }
            }
        }
    }

    private fun onData(d: TimelineData) {
        data = d
        importBtn.isEnabled = true
        importBtn.text = "Import another file"
        val counts = d.yearCounts(zone)
        status.visibility = View.VISIBLE
        if (counts.isEmpty()) {
            status.setTextColor(0xFFFF6B6B.toInt())
            status.text = "No trips found in this file. Make sure it is your Timeline export."
            optionsCard.visibility = View.GONE
            return
        }
        years = counts.map { it.first }
        status.setTextColor(0xFF3DFFB0.toInt())
        status.text = "✓ ${nf.format(d.count)} points · ${nf.format(d.activities.size)} trips · ${nf.format(d.visits.size)} visits"
        yearSpinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, counts.map { "${it.first}" })
        optionsCard.visibility = View.VISIBLE
    }

    // ------------------------------------------------------------------ generation

    private fun generate(
        year: Int = years[yearSpinner.selectedItemPosition.coerceAtLeast(0)],
        sec: Int = durations[durationGroup.checkedRadioButtonId - 1000],
        styleIdx: Int = styleGroup.checkedRadioButtonId - 2000,
        debugEvery: Int = 0,
    ) {
        val d = data ?: return
        val title = titleEdit.text.toString().trim().ifEmpty { "My year in motion" }
        prefs.edit().putString("title_en", title).putInt("duration", sec).putInt("style", styleIdx).putBoolean("privacy", privacy.isChecked)
            .putBoolean("hideHomeNames", hideHomeNames.isChecked).apply()

        val g = Generator(applicationContext, d, PlanOptions(year, sec, 30, privacy.isChecked, zone, hideHomeNames.isChecked), MapStyle.ALL[styleIdx], title,
            object : Generator.Listener {
                private var last = 0L
                override fun onStage(text: String, progress: Float) {
                    val now = System.currentTimeMillis()
                    if (now - last < 120 && progress < 1f) return
                    last = now
                    runOnUiThread { stage.text = text; this@MainActivity.progress.progress = (progress * 1000).toInt() }
                }
                override fun onPreview(frame: Bitmap) { runOnUiThread { preview.setImageBitmap(frame) } }
            }, debugEvery)
        generator = g
        resultUri = null
        progressCard.visibility = View.VISIBLE
        resultRow.visibility = View.GONE
        generateBtn.text = "Cancel"
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        thread {
            val res = runCatching { g.run() }
            runOnUiThread {
                generator = null
                generateBtn.text = "Create video"
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                res.onSuccess {
                    resultUri = it
                    stage.text = "✓ Saved to Movies › Travel Wrapped"
                    progress.progress = 1000
                    resultRow.visibility = View.VISIBLE
                }.onFailure { e ->
                    android.util.Log.e(Generator.TAG, "generation failed", e)
                    stage.text = when (e) {
                        is CancelledException -> "Rendering cancelled."
                        is NoDataException -> e.message
                        else -> "Error: ${e.message ?: e.javaClass.simpleName}"
                    }
                }
            }
        }
    }

    private fun cancel() { generator?.cancelled = true }

    private fun open() {
        val u = resultUri ?: return
        startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(u, "video/mp4").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    }

    private fun share() {
        val u = resultUri ?: return
        val send = Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        startActivity(Intent.createChooser(send, "Share video"))
    }

    /** Debug builds only: adb shell am start ... --es auto_file <path> [--ei year N --ei sec N --ei style N --ei debug_every N] */
    private fun autoRun(file: File) {
        parse({ file.inputStream() }, file.length()) {
            val year = intent.getIntExtra("year", years.firstOrNull() ?: return@parse)
            generate(year, intent.getIntExtra("sec", 30), intent.getIntExtra("style", 0), intent.getIntExtra("debug_every", 15))
        }
    }
}
