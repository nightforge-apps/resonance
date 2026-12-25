#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "quickjs.h"
#include "quickjs-libc.h"

#define QJS_VERSION_STR "QuickJS-ng version 0.17.0"

typedef struct {
    char *data;
    size_t len;
    size_t cap;
} OutBuf;

static void buf_append(OutBuf *b, const char *s, size_t n) {
    if (b->len + n + 1 > b->cap) {
        size_t next = b->cap ? b->cap * 2 : 4096;
        while (next < b->len + n + 1) next *= 2;
        char *p = (char *)realloc(b->data, next);
        if (!p) return;
        b->data = p;
        b->cap = next;
    }
    memcpy(b->data + b->len, s, n);
    b->len += n;
    b->data[b->len] = '\0';
}

static JSValue js_capture_print(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
    (void)this_val;
    OutBuf *out = (OutBuf *)JS_GetContextOpaque(ctx);
    if (!out) return JS_UNDEFINED;
    for (int i = 0; i < argc; i++) {
        if (i != 0) buf_append(out, " ", 1);
        size_t len = 0;
        const char *str = JS_ToCStringLen(ctx, &len, argv[i]);
        if (!str) return JS_EXCEPTION;
        buf_append(out, str, len);
        JS_FreeCString(ctx, str);
    }
    buf_append(out, "\n", 1);
    return JS_UNDEFINED;
}

__attribute__((visibility("default")))
const char *undertone_qjs_version(void) {
    return QJS_VERSION_STR;
}

__attribute__((visibility("default")))
void undertone_qjs_free(char *ptr) {
    free(ptr);
}

/**
 * Evaluates a JavaScript challenge string in a fresh QuickJS-ng runtime, capturing `print` and
 * `console.log` output. Returns a heap-allocated string prefixed with "OK:" or "ERR:"; free with
 * `undertone_qjs_free`.
 */
__attribute__((visibility("default")))
char *undertone_qjs_eval(const char *script) {
    OutBuf out = {NULL, 0, 0};
    buf_append(&out, "OK:", 3);

    JSRuntime *rt = JS_NewRuntime();
    if (!rt) {
        free(out.data);
        return strdup("ERR:JS_NewRuntime failed");
    }
    JS_SetMaxStackSize(rt, 8 * 1024 * 1024);
    js_std_init_handlers(rt);

    JSContext *ctx = JS_NewContext(rt);
    if (!ctx) {
        js_std_free_handlers(rt);
        JS_FreeRuntime(rt);
        free(out.data);
        return strdup("ERR:JS_NewContext failed");
    }
    js_std_add_helpers(ctx, 0, NULL);
    JS_SetContextOpaque(ctx, &out);

    JSValue global = JS_GetGlobalObject(ctx);
    JSValue print_fn = JS_NewCFunction(ctx, js_capture_print, "print", 1);
    JS_SetPropertyStr(ctx, global, "print", JS_DupValue(ctx, print_fn));
    JSValue console = JS_GetPropertyStr(ctx, global, "console");
    if (JS_IsObject(console)) {
        JS_SetPropertyStr(ctx, console, "log", print_fn);
    } else {
        JS_FreeValue(ctx, print_fn);
    }
    JS_FreeValue(ctx, console);
    JS_FreeValue(ctx, global);

    JSValue val = JS_Eval(ctx, script, strlen(script), "<jsc>", JS_EVAL_TYPE_GLOBAL);
    int err = JS_IsException(val);
    JS_FreeValue(ctx, val);
    if (!err) {
        err = js_std_loop(ctx);
    }

    char *result = NULL;
    if (err) {
        JSValue exc = JS_GetException(ctx);
        const char *msg = JS_ToCString(ctx, exc);
        OutBuf err_buf = {NULL, 0, 0};
        buf_append(&err_buf, "ERR:", 4);
        if (msg) {
            buf_append(&err_buf, msg, strlen(msg));
            JS_FreeCString(ctx, msg);
        } else {
            buf_append(&err_buf, "QuickJS exception", 17);
        }
        JS_FreeValue(ctx, exc);
        free(out.data);
        result = err_buf.data;
    } else {
        result = out.data;
    }

    JS_FreeContext(ctx);
    js_std_free_handlers(rt);
    JS_FreeRuntime(rt);
    return result;
}

int main(int argc, char **argv) {
    if (argc < 2 || strcmp(argv[1], "--help") == 0 || strcmp(argv[1], "-h") == 0 || strcmp(argv[1], "--version") == 0) {
        printf("%s\n", QJS_VERSION_STR);
        return 0;
    }
    const char *file = argv[argc - 1];
    size_t len = 0;
    uint8_t *buf = js_load_file(NULL, &len, file);
    if (!buf) {
        fprintf(stderr, "Cannot read %s\n", file);
        return 1;
    }
    char *res = undertone_qjs_eval((const char *)buf);
    free(buf);
    if (!res) return 1;
    if (strncmp(res, "OK:", 3) == 0) {
        fputs(res + 3, stdout);
        undertone_qjs_free(res);
        return 0;
    } else {
        fprintf(stderr, "%s\n", res + 4);
        undertone_qjs_free(res);
        return 1;
    }
}
