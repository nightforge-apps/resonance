package app.resonance.player

import android.content.Context
import android.content.Intent
import android.net.Uri
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform

/**
 * In-process YouTube metadata and audio extraction on Android via Chaquopy (yt-dlp + yt-dlp-ejs)
 * and QuickJS-ng (libqjs.so).
 */
object YouTube {
  class LineReceiver(private val jobId: Int) {
    fun onLine(line: String) {
      NativeBridge.onYouTubeLine(jobId, line)
    }
  }

  @Synchronized
  private fun ensurePython(context: Context): Python {
    if (!Python.isStarted()) {
      Python.start(AndroidPlatform(context.applicationContext))
    }
    return Python.getInstance()
  }

  private fun runner(context: Context): PyObject =
    ensurePython(context).getModule("ytdlp_runner")

  fun version(context: Context, toolsDir: String): String? =
    runCatching {
      runner(context).callAttr("version", toolsDir).toString()
    }.getOrNull()

  fun run(
    context: Context,
    toolsDir: String,
    args: Array<String>,
    jobId: Int,
  ): Array<String> =
    runCatching {
      val receiver = if (jobId > 0) LineReceiver(jobId) else null
      val res = runner(context).callAttr("run_args", toolsDir, args, jobId, receiver).asList()
      val code = res[0].toInt()
      val stdout = res[1].toString()
      val stderr = res[2].toString()
      arrayOf(code.toString(), stdout, stderr)
    }.getOrElse { e ->
      arrayOf("1", "", "ERROR: ${e.message ?: e.toString()}")
    }

  fun cancel(context: Context, jobId: Int) {
    runCatching {
      runner(context).callAttr("cancel", jobId)
    }
  }

  fun openUrl(context: Context, url: String) {
    runCatching {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
    }
  }
}
