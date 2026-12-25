import java.net.URI
import java.security.MessageDigest
import java.util.Properties
import java.util.zip.ZipInputStream
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

android {
    compileSdk = 37
    namespace = "app.resonance.player"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "app.resonance.player"
        // Android 14+: user-initiated download jobs need it (docs/android-design.md §5).
        minSdk = 34
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

chaquopy {
    defaultConfig {
        version = "3.13"
        pip {
            install("yt-dlp")
            install("yt-dlp-ejs")
        }
    }
}

val buildQuickJs = tasks.register("buildQuickJs") {
    val srcDir = layout.buildDirectory.dir("quickjs/src")
    val bridgeFile = file("src/main/cpp/qjs_bridge.c")
    val outSo = file("src/main/jniLibs/arm64-v8a/libqjs.so")
    mustRunAfter(tasks.matching { it.name.startsWith("rustBuild") })

    doLast {
        if (outSo.exists() && outSo.lastModified() >= bridgeFile.lastModified()) {
            return@doLast
        }
        val workDir = srcDir.get().asFile
        workDir.mkdirs()
        outSo.parentFile.mkdirs()

        val amalgamC = workDir.resolve("quickjs-amalgam.c")
        if (!amalgamC.exists()) {
            val zipUrl = "https://github.com/quickjs-ng/quickjs/releases/download/v0.17.0/quickjs-amalgam.zip"
            val expectedSha256 = "a0955463c74809173a253ff87365095e6972e8b171cfb6aa8a1e781adf35cfeb"
            val zipBytes = URI.create(zipUrl).toURL().openStream().use { it.readBytes() }
            val actualSha256 = MessageDigest.getInstance("SHA-256").digest(zipBytes)
                .joinToString("") { "%02x".format(it) }
            if (!actualSha256.equals(expectedSha256, ignoreCase = true)) {
                throw GradleException("quickjs-amalgam.zip SHA-256 mismatch: expected $expectedSha256, got $actualSha256")
            }
            ZipInputStream(zipBytes.inputStream()).use { zis ->
                var entry = zis.nextEntry
                while (entry != null) {
                    if (!entry.isDirectory) {
                        val dest = workDir.resolve(File(entry.name).name)
                        dest.outputStream().use { zis.copyTo(it) }
                    }
                    entry = zis.nextEntry
                }
            }
        }

        val ndkDir = System.getenv("NDK_HOME")
            ?: System.getenv("ANDROID_NDK_HOME")
            ?: throw GradleException("NDK_HOME / ANDROID_NDK_HOME not set")
        val prebuiltRoot = File(ndkDir, "toolchains/llvm/prebuilt")
        val hostDir = prebuiltRoot.listFiles()?.firstOrNull { it.isDirectory }
            ?: throw GradleException("No NDK LLVM toolchain found under $prebuiltRoot")
        val isWin = System.getProperty("os.name").lowercase().contains("win")
        val clangBin = File(hostDir, if (isWin) "bin/clang.exe" else "bin/clang")
        if (!clangBin.exists()) {
            throw GradleException("NDK clang not found at $clangBin")
        }

        val cmd = listOf(
            clangBin.absolutePath,
            "--target=aarch64-linux-android34",
            "-O2",
            "-shared",
            "-fPIC",
            "-D_GNU_SOURCE",
            "-I", workDir.absolutePath,
            amalgamC.absolutePath,
            bridgeFile.absolutePath,
            "-pthread",
            "-lm",
            "-ldl",
            "-Wl,-z,max-page-size=16384",
            "-o", outSo.absolutePath,
        )
        val proc = ProcessBuilder(cmd).redirectErrorStream(true).start()
        val out = proc.inputStream.bufferedReader().readText()
        val code = proc.waitFor()
        if (code != 0) {
            throw GradleException("Compiling libqjs.so failed (exit $code):\n$out")
        }
    }
}

tasks.matching {
    it.name == "preBuild" || (it.name.startsWith("merge") && it.name.endsWith("JniLibFolders"))
}.configureEach {
    dependsOn(buildQuickJs)
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // The media session the Rust engine plays through (PlaybackService.kt).
    implementation("androidx.media3:media3-session:1.11.1")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
