"""In-process yt-dlp + QuickJS-ng (libqjs.so) runner for Undertone on Android."""

import ctypes
import io
import os
import sys
import threading

_tls = threading.local()
_cancelled = set()
_cancel_lock = threading.Lock()
_init_lock = threading.Lock()
_initialized = False
_loaded_zip = None
_qjs = None


class _ThreadStream(io.TextIOBase):
    def __init__(self, fallback, attr):
        self._fallback = fallback
        self._attr = attr

    @property
    def encoding(self):
        return getattr(self._fallback, "encoding", "utf-8") or "utf-8"

    def isatty(self):
        return False

    def writable(self):
        return True

    def write(self, s):
        if not isinstance(s, str):
            s = str(s)
        target = getattr(_tls, self._attr, None)
        if target is not None:
            return target.write(s)
        if self._fallback is not None:
            return self._fallback.write(s)
        return len(s)

    def flush(self):
        target = getattr(_tls, self._attr, None)
        if target is not None:
            target.flush()
        elif self._fallback is not None:
            self._fallback.flush()


def _emit_line(on_line, line):
    if on_line is None:
        return
    if hasattr(on_line, "onLine"):
        on_line.onLine(line)
    elif hasattr(on_line, "invoke"):
        on_line.invoke(line)
    else:
        on_line(line)


class _CaptureStream:
    def __init__(self, job_id, on_line, check_cancel):
        self.job_id = job_id
        self.on_line = on_line
        self.check_cancel = check_cancel
        self.buf = []
        self.line_buf = ""

    def write(self, s):
        if self.check_cancel is not None:
            self.check_cancel()
        self.buf.append(s)
        if self.on_line is not None and s:
            self.line_buf += s.replace("\r\n", "\n").replace("\r", "\n")
            while "\n" in self.line_buf:
                line, self.line_buf = self.line_buf.split("\n", 1)
                _emit_line(self.on_line, line)
        return len(s)

    def flush(self):
        if self.on_line is not None and self.line_buf:
            line = self.line_buf
            self.line_buf = ""
            _emit_line(self.on_line, line)

    def getvalue(self):
        self.flush()
        return "".join(self.buf)


sys.stdout = _ThreadStream(sys.stdout, "out")
sys.stderr = _ThreadStream(sys.stderr, "err")


def _load_qjs():
    global _qjs
    if _qjs is not None:
        return _qjs
    lib = ctypes.CDLL("libqjs.so")
    lib.undertone_qjs_eval.argtypes = [ctypes.c_char_p]
    lib.undertone_qjs_eval.restype = ctypes.c_void_p
    lib.undertone_qjs_free.argtypes = [ctypes.c_void_p]
    lib.undertone_qjs_free.restype = None
    lib.undertone_qjs_version.argtypes = []
    lib.undertone_qjs_version.restype = ctypes.c_char_p
    _qjs = lib
    return lib


def eval_js(code):
    lib = _load_qjs()
    ptr = lib.undertone_qjs_eval(code.encode("utf-8"))
    if not ptr:
        raise RuntimeError("QuickJS-ng returned null")
    try:
        raw = ctypes.string_at(ptr).decode("utf-8", errors="replace")
    finally:
        lib.undertone_qjs_free(ptr)
    if raw.startswith("ERR:"):
        raise RuntimeError(raw[4:].strip())
    if raw.startswith("OK:"):
        return raw[3:]
    return raw


def qjs_self_test():
    return eval_js("console.log(20 + 22)").strip()


def _is_cancelled(job_id):
    if job_id <= 0:
        return False
    with _cancel_lock:
        return job_id in _cancelled


def cancel(job_id):
    with _cancel_lock:
        _cancelled.add(int(job_id))


def _ensure_ytdlp(tools_dir):
    global _initialized, _loaded_zip
    with _init_lock:
        zip_path = os.path.join(tools_dir, "yt-dlp") if tools_dir else None
        if zip_path and os.path.isfile(zip_path) and _loaded_zip != zip_path:
            if zip_path not in sys.path:
                sys.path.insert(0, zip_path)
            for mod in list(sys.modules.keys()):
                if mod == "yt_dlp" or mod.startswith("yt_dlp."):
                    del sys.modules[mod]
            _loaded_zip = zip_path
            _initialized = False

        import yt_dlp
        from yt_dlp.utils._jsruntime import JsRuntimeInfo, QuickJsRuntime
        from yt_dlp.extractor.youtube.jsc._builtin.quickjs import QuickJSJCP
        from yt_dlp.extractor.youtube.jsc.provider import JsChallengeProviderError

        if not _initialized:
            def _patched_info(self):
                return JsRuntimeInfo(
                    name="quickjs-ng",
                    path="libqjs.so",
                    version="0.17.0",
                    version_tuple=(0, 17, 0),
                    supported=True,
                )

            def _patched_run_js(self, stdin):
                try:
                    return eval_js(stdin)
                except Exception as e:
                    raise JsChallengeProviderError(f"QuickJS-ng error: {e}") from e

            QuickJsRuntime._info = _patched_info
            QuickJSJCP._run_js_runtime = _patched_run_js

            orig_init = yt_dlp.YoutubeDL.__init__

            def _patched_ydl_init(self, *args, **kwargs):
                orig_init(self, *args, **kwargs)
                check = getattr(_tls, "check_cancel", None)
                if check is not None:
                    self.add_progress_hook(lambda _d: check())

            yt_dlp.YoutubeDL.__init__ = _patched_ydl_init
            _initialized = True

        return yt_dlp


def version(tools_dir=""):
    yt_dlp = _ensure_ytdlp(tools_dir)
    return yt_dlp.version.__version__


def run_args(tools_dir, args_list, job_id=0, on_line=None):
    job_id = int(job_id)
    yt_dlp = _ensure_ytdlp(tools_dir)

    def _check_cancel():
        if _is_cancelled(job_id):
            raise yt_dlp.utils.DownloadCancelled("Cancelled.")

    out_stream = _CaptureStream(job_id, on_line, _check_cancel)
    err_stream = _CaptureStream(job_id, None, _check_cancel)
    _tls.out = out_stream
    _tls.err = err_stream
    _tls.check_cancel = _check_cancel

    argv = [
        "--ignore-config",
        "--no-warnings",
        "--no-playlist",
        "--js-runtimes",
        "quickjs:libqjs.so",
    ] + [str(a) for a in args_list]

    code = 0
    try:
        _check_cancel()
        ret = yt_dlp._real_main(argv)
        if isinstance(ret, int):
            code = ret
    except SystemExit as e:
        if e.code is None:
            code = 0
        elif isinstance(e.code, int):
            code = e.code
        else:
            err_stream.write(str(e.code) + "\n")
            code = 1
    except Exception as e:
        if _is_cancelled(job_id):
            err_stream.write("ERROR: Cancelled.\n")
        else:
            err_stream.write(f"ERROR: {e}\n")
        code = 1
    finally:
        _tls.out = None
        _tls.err = None
        _tls.check_cancel = None
        if job_id > 0:
            with _cancel_lock:
                _cancelled.discard(job_id)

    return [code, out_stream.getvalue(), err_stream.getvalue()]
