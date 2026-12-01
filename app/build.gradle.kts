import java.util.Properties

plugins { id("com.android.application") }

// Release signing. Never commit the keystore or its passwords.
//  - locally: a properties file (storeFile, storePassword, keyAlias, keyPassword), by default
//    ~/AndroidDev/keys/travelwrapped.properties, or the path in TW_SIGNING_PROPS
//  - on CI: environment variables TW_KEYSTORE (path), TW_STORE_PASSWORD, TW_KEY_ALIAS, TW_KEY_PASSWORD
val signing: Map<String, String>? = run {
    val path = System.getenv("TW_SIGNING_PROPS")
        ?: "${System.getProperty("user.home")}/AndroidDev/keys/travelwrapped.properties"
    val f = file(path)
    if (f.exists()) {
        val p = Properties().apply { f.inputStream().use { load(it) } }
        p.stringPropertyNames().associateWith { p.getProperty(it) }
    } else System.getenv("TW_KEYSTORE")?.let {
        mapOf(
            "storeFile" to it,
            "storePassword" to System.getenv("TW_STORE_PASSWORD").orEmpty(),
            "keyAlias" to System.getenv("TW_KEY_ALIAS").orEmpty(),
            "keyPassword" to System.getenv("TW_KEY_PASSWORD").orEmpty(),
        )
    }
}

android {
    namespace = "com.travelwrapped.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.travelwrapped.app"
        minSdk = 29
        targetSdk = 36
        versionCode = 2
        versionName = "1.1.0"
    }

    signingConfigs {
        if (signing != null) create("release") {
            storeFile = file(signing.getValue("storeFile"))
            storePassword = signing["storePassword"]
            keyAlias = signing["keyAlias"]
            keyPassword = signing["keyPassword"]
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            if (signing != null) signingConfig = signingConfigs.getByName("release")
        }
    }
}
