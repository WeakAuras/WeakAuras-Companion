#include "shell.h"

#include <windows.h>
#include <commctrl.h>
#include <shellapi.h>
#include <shobjidl.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

extern uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b);
extern void *blood_win_hwnd_for_host(uint64_t host);

#define WAKE_EVENT 0x4002u
#define TRAY_MESSAGE (WM_APP + 1)
#define NOTICE_MESSAGE (WM_APP + 2)
#define LINK_DATA 0x57414C4Bu
#define QUEUE_CAP 32
#define TEXT_CAP 4096
#define CLASS_NAME L"WeakAurasCompanionBloodShell"
#define RUN_KEY L"Software\\Microsoft\\Windows\\CurrentVersion\\Run"
#define RUN_VALUE L"WeakAuras Companion (Blood)"

typedef struct {
    uint32_t kind;
    uint32_t len;
    char *text;
} Event;

typedef struct {
    wchar_t title[64];
    wchar_t body[256];
} Notice;

typedef struct {
    uint32_t purpose;
    uint32_t folder;
    HWND owner;
    wchar_t *start;
} Pick;

static SRWLOCK g_lock = SRWLOCK_INIT;
static Event g_events[QUEUE_CAP];
static uint32_t g_count;
static uint64_t g_host;
static HWND g_shell;
static HANDLE g_ready;
static wchar_t g_title[64];
static LONG g_picking;

static wchar_t *widen(const uint8_t *text, size_t len) {
    if (len > INT_MAX / 4) return NULL;
    int n = len ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)text, (int)len, NULL, 0) : 0;
    if (len && n <= 0) return NULL;
    wchar_t *out = calloc((size_t)n + 1, sizeof *out);
    if (out && n) (void)MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)text, (int)len, out, n);
    // A NUL inside would cut the text short after it has been checked.
    if (out && wcslen(out) != (size_t)n) {
        free(out);
        return NULL;
    }
    return out;
}

static char *narrow(const wchar_t *text, uint32_t *len) {
    int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text, -1, NULL, 0, NULL, NULL);
    *len = 0;
    if (n <= 0 || n > TEXT_CAP) return NULL;
    char *out = calloc((size_t)n, 1);
    if (!out) return NULL;
    (void)WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text, -1, out, n, NULL, NULL);
    *len = (uint32_t)(n - 1);
    return out;
}

void wac_wake(void) {
    AcquireSRWLockShared(&g_lock);
    uint64_t host = g_host;
    ReleaseSRWLockShared(&g_lock);
    if (host) (void)blood_ui_post_event(host, WAKE_EVENT, 0, 0, 0);
}

// Takes ownership of `text`.
static void push(uint32_t kind, char *text, uint32_t len) {
    AcquireSRWLockExclusive(&g_lock);
    bool room = g_count < QUEUE_CAP;
    if (room) g_events[g_count++] = (Event){.kind = kind, .len = len, .text = text};
    ReleaseSRWLockExclusive(&g_lock);
    if (!room) free(text);
    wac_wake();
}

static void push_wide(uint32_t kind, const wchar_t *text) {
    uint32_t len = 0;
    char *copy = narrow(text, &len);
    if (copy) push(kind, copy, len);
}

uint32_t wac_available(void) { return 1; }

uint32_t wac_next(uint8_t *out, size_t cap, uint32_t *len) {
    *len = 0;
    AcquireSRWLockExclusive(&g_lock);
    Event e = {0};
    bool got = g_count > 0;
    if (got) {
        e = g_events[0];
        g_count--;
        memmove(g_events, g_events + 1, g_count * sizeof *g_events);
    }
    ReleaseSRWLockExclusive(&g_lock);
    if (!got) return 0;
    if (e.text && e.len <= cap) {
        memcpy(out, e.text, e.len);
        *len = e.len;
    }
    free(e.text);
    return e.kind;
}

uint32_t wac_claim(const uint8_t *tag, size_t tag_len, const uint8_t *link, size_t link_len) {
    wchar_t *wide = widen(tag, tag_len);
    if (!wide) return 1;
    // A lock's name can't hold a backslash, so the folder is hashed (FNV-1a), whatever its case and slashes.
    uint64_t hash = 14695981039346656037ull;
    for (const wchar_t *c = wide; *c; c++) {
        wchar_t same = *c == L'/' ? L'\\' : (wchar_t)towlower(*c);
        hash = (hash ^ same) * 1099511628211ull;
    }
    free(wide);
    (void)swprintf(g_title, ARRAYSIZE(g_title), L"WeakAuras Companion %016llx", (unsigned long long)hash);
    // Held until the process ends.
    HANDLE only = CreateMutexW(NULL, FALSE, g_title);
    if (!only || GetLastError() != ERROR_ALREADY_EXISTS) return 1;
    // The first instance may still be starting.
    for (int tries = 0; tries < 40; tries++) {
        HWND other = FindWindowW(CLASS_NAME, g_title);
        if (other) {
            DWORD pid = 0;
            (void)GetWindowThreadProcessId(other, &pid);
            (void)AllowSetForegroundWindow(pid);
            COPYDATASTRUCT data = {.dwData = LINK_DATA, .cbData = (DWORD)(link_len < TEXT_CAP ? link_len : 0), .lpData = (void *)link};
            DWORD_PTR answer = 0;
            (void)SendMessageTimeoutW(other, WM_COPYDATA, 0, (LPARAM)&data, SMTO_ABORTIFHUNG, 3000, &answer);
            break;
        }
        Sleep(50);
    }
    CloseHandle(only);
    return 0;
}

static NOTIFYICONDATAW tray_data(HWND hwnd) {
    return (NOTIFYICONDATAW){.cbSize = sizeof(NOTIFYICONDATAW), .hWnd = hwnd, .uID = 1};
}

static void add_tray(HWND hwnd) {
    NOTIFYICONDATAW nid = tray_data(hwnd);
    nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    nid.uCallbackMessage = TRAY_MESSAGE;
    nid.hIcon = (HICON)LoadImageW(GetModuleHandleW(NULL), MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED);
    if (!nid.hIcon) nid.hIcon = LoadIconW(NULL, (LPCWSTR)IDI_APPLICATION);
    (void)lstrcpynW(nid.szTip, L"WeakAuras Companion", ARRAYSIZE(nid.szTip));
    (void)Shell_NotifyIconW(NIM_ADD, &nid);
}

static void show_menu(HWND hwnd) {
    HMENU menu = CreatePopupMenu();
    if (!menu) return;
    (void)AppendMenuW(menu, MF_STRING, WAC_OPEN, L"Open WeakAuras Companion");
    (void)AppendMenuW(menu, MF_STRING, WAC_CHECK_APP, L"Check for Companion Updates");
    (void)AppendMenuW(menu, MF_SEPARATOR, 0, NULL);
    (void)AppendMenuW(menu, MF_STRING, WAC_CHECK_AURAS, L"Check for Aura Updates");
    (void)AppendMenuW(menu, MF_SEPARATOR, 0, NULL);
    (void)AppendMenuW(menu, MF_STRING, WAC_QUIT, L"Quit");
    POINT at = {0};
    (void)GetCursorPos(&at);
    // Without this the menu stays open when the user clicks elsewhere.
    (void)SetForegroundWindow(hwnd);
    int picked = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, at.x, at.y, 0, hwnd, NULL);
    (void)PostMessageW(hwnd, WM_NULL, 0, 0);
    (void)DestroyMenu(menu);
    if (picked > 0) push((uint32_t)picked, NULL, 0);
}

static LRESULT CALLBACK shell_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    static UINT taskbar_created;
    if (msg == WM_CREATE) taskbar_created = RegisterWindowMessageW(L"TaskbarCreated");
    // Explorer restarted and lost every icon.
    if (taskbar_created && msg == taskbar_created) {
        add_tray(hwnd);
        return 0;
    }
    switch (msg) {
    case TRAY_MESSAGE:
        if (LOWORD(lp) == WM_LBUTTONUP) push(WAC_TOGGLE, NULL, 0);
        if (LOWORD(lp) == WM_RBUTTONUP) show_menu(hwnd);
        if (LOWORD(lp) == NIN_BALLOONUSERCLICK) push(WAC_OPEN, NULL, 0);
        return 0;
    case NOTICE_MESSAGE: {
        Notice *notice = (Notice *)lp;
        NOTIFYICONDATAW nid = tray_data(hwnd);
        nid.uFlags = NIF_INFO;
        nid.dwInfoFlags = NIIF_USER;
        (void)lstrcpynW(nid.szInfoTitle, notice->title, ARRAYSIZE(nid.szInfoTitle));
        (void)lstrcpynW(nid.szInfo, notice->body, ARRAYSIZE(nid.szInfo));
        (void)Shell_NotifyIconW(NIM_MODIFY, &nid);
        free(notice);
        return 0;
    }
    case WM_COPYDATA: {
        const COPYDATASTRUCT *data = (const COPYDATASTRUCT *)lp;
        if (!data || data->dwData != LINK_DATA || data->cbData > TEXT_CAP) return FALSE;
        if (data->cbData) {
            char *text = malloc(data->cbData);
            if (text) {
                memcpy(text, data->lpData, data->cbData);
                push(WAC_LINK, text, data->cbData);
            }
        }
        push(WAC_OPEN, NULL, 0);
        return TRUE;
    }
    case WM_DESTROY: {
        NOTIFYICONDATAW nid = tray_data(hwnd);
        (void)Shell_NotifyIconW(NIM_DELETE, &nid);
        PostQuitMessage(0);
        return 0;
    }
    default:
        return DefWindowProcW(hwnd, msg, wp, lp);
    }
}

static DWORD WINAPI shell_main(void *unused) {
    (void)unused;
    WNDCLASSEXW wc = {.cbSize = sizeof wc, .lpfnWndProc = shell_proc, .hInstance = GetModuleHandleW(NULL), .lpszClassName = CLASS_NAME};
    (void)RegisterClassExW(&wc);
    HWND hwnd = CreateWindowExW(0, CLASS_NAME, g_title, WS_OVERLAPPED, 0, 0, 0, 0, NULL, NULL, wc.hInstance, NULL);
    if (hwnd) add_tray(hwnd);
    g_shell = hwnd;
    (void)SetEvent(g_ready);
    MSG msg;
    while (hwnd && GetMessageW(&msg, NULL, 0, 0) > 0) {
        (void)TranslateMessage(&msg);
        (void)DispatchMessageW(&msg);
    }
    return 0;
}

// Windows keeps a dead icon in the tray until the mouse passes over it, so take it down on the way out.
void wac_stop(void) {
    if (!g_shell) return;
    NOTIFYICONDATAW nid = tray_data(g_shell);
    (void)Shell_NotifyIconW(NIM_DELETE, &nid);
}

uint32_t wac_start(void) {
    g_ready = CreateEventW(NULL, TRUE, FALSE, NULL);
    if (!g_ready) return 0;
    HANDLE thread = CreateThread(NULL, 0, shell_main, NULL, 0, NULL);
    if (!thread) return 0;
    CloseHandle(thread);
    (void)WaitForSingleObject(g_ready, 5000);

    return g_shell != NULL;
}

// Minimising hides the window in the tray, and dropped files become events.
static LRESULT CALLBACK window_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR unused) {
    (void)unused;
    if (msg == WM_SYSCOMMAND && (wp & 0xFFF0) == SC_MINIMIZE && g_shell) {
        push(WAC_HIDE, NULL, 0);
        return 0;
    }
    if (msg == WM_DROPFILES) {
        HDROP drop = (HDROP)wp;
        wchar_t path[1024];
        UINT n = DragQueryFileW(drop, 0, path, ARRAYSIZE(path));
        if (n > 0 && n < ARRAYSIZE(path) - 1) push_wide(WAC_DROPPED, path);
        DragFinish(drop);
        return 0;
    }
    if (msg == WM_NCDESTROY) (void)RemoveWindowSubclass(hwnd, window_proc, id);
    return DefSubclassProc(hwnd, msg, wp, lp);
}

static HWND attached(void) {
    AcquireSRWLockShared(&g_lock);
    uint64_t host = g_host;
    ReleaseSRWLockShared(&g_lock);
    return host ? (HWND)blood_win_hwnd_for_host(host) : NULL;
}

void wac_attach(uint64_t host) {
    AcquireSRWLockExclusive(&g_lock);
    g_host = host;
    ReleaseSRWLockExclusive(&g_lock);
    HWND hwnd = attached();
    if (!hwnd) return;
    (void)SetWindowSubclass(hwnd, window_proc, 1, 0);
    DragAcceptFiles(hwnd, TRUE);
}

void wac_raise(void) {
    HWND hwnd = attached();
    if (!hwnd) return;
    (void)ShowWindow(hwnd, IsIconic(hwnd) ? SW_RESTORE : SW_SHOW);
    (void)SetForegroundWindow(hwnd);
}

static DWORD WINAPI pick_main(void *arg) {
    Pick *pick = arg;
    HRESULT com = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    IFileOpenDialog *dialog = NULL;
    if (SUCCEEDED(CoCreateInstance(&CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, &IID_IFileOpenDialog, (void **)&dialog))) {
        DWORD options = 0;
        (void)IFileOpenDialog_GetOptions(dialog, &options);
        (void)IFileOpenDialog_SetOptions(dialog, options | FOS_FORCEFILESYSTEM | (pick->folder ? FOS_PICKFOLDERS : FOS_FILEMUSTEXIST));
        if (!pick->folder) {
            COMDLG_FILTERSPEC gif = {L"Animation", L"*.gif"};
            (void)IFileOpenDialog_SetFileTypes(dialog, 1, &gif);
        }
        IShellItem *item = NULL;
        if (pick->start && pick->start[0] && SUCCEEDED(SHCreateItemFromParsingName(pick->start, NULL, &IID_IShellItem, (void **)&item))) {
            (void)IFileOpenDialog_SetFolder(dialog, item);
            IShellItem_Release(item);
        }
        if (SUCCEEDED(IFileOpenDialog_Show(dialog, pick->owner)) && SUCCEEDED(IFileOpenDialog_GetResult(dialog, &item))) {
            wchar_t *path = NULL;
            if (SUCCEEDED(IShellItem_GetDisplayName(item, SIGDN_FILESYSPATH, &path))) {
                push_wide(WAC_PICKED + pick->purpose, path);
                CoTaskMemFree(path);
            }
            IShellItem_Release(item);
        }
        IFileOpenDialog_Release(dialog);
    }
    if (SUCCEEDED(com)) CoUninitialize();
    free(pick->start);
    free(pick);
    (void)InterlockedExchange(&g_picking, 0);
    return 0;
}

uint32_t wac_pick(uint32_t purpose, uint32_t folder, const uint8_t *start, size_t start_len) {
    // One dialog at a time.
    if (InterlockedCompareExchange(&g_picking, 1, 0) != 0) return 0;
    Pick *pick = calloc(1, sizeof *pick);
    if (pick) {
        *pick = (Pick){.purpose = purpose, .folder = folder, .owner = attached(), .start = widen(start, start_len)};
        // The shell wants backslashes.
        for (wchar_t *c = pick->start; c && *c; c++) {
            if (*c == L'/') *c = L'\\';
        }
        HANDLE thread = CreateThread(NULL, 0, pick_main, pick, 0, NULL);
        if (thread) {
            CloseHandle(thread);
            return 1;
        }
        free(pick->start);
        free(pick);
    }
    (void)InterlockedExchange(&g_picking, 0);
    return 0;
}

uint32_t wac_open(uint32_t folder, const uint8_t *target, size_t target_len) {
    wchar_t *wide = widen(target, target_len);
    if (!wide) return 0;
    bool ok = false;
    if (folder) {
        for (wchar_t *c = wide; *c; c++) {
            if (*c == L'/') *c = L'\\';
        }
        // Checked here, so a path from the settings can never start a program.
        DWORD attributes = GetFileAttributesW(wide);
        ok = attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY);
    } else {
        ok = wcsncmp(wide, L"https://", 8) == 0;
    }
    if (ok) ok = (INT_PTR)ShellExecuteW(NULL, folder ? L"explore" : L"open", wide, NULL, NULL, SW_SHOWNORMAL) > 32;
    free(wide);
    return ok;
}

void wac_notify(const uint8_t *title, size_t title_len, const uint8_t *body, size_t body_len) {
    if (!g_shell) return;
    wchar_t *t = widen(title, title_len);
    wchar_t *b = widen(body, body_len);
    Notice *notice = calloc(1, sizeof *notice);
    if (t && b && notice) {
        (void)lstrcpynW(notice->title, t, ARRAYSIZE(notice->title));
        (void)lstrcpynW(notice->body, b, ARRAYSIZE(notice->body));
        if (PostMessageW(g_shell, NOTICE_MESSAGE, 0, (LPARAM)notice)) notice = NULL;
    }
    free(notice);
    free(t);
    free(b);
}

// `"C:\path\companion.exe"`, followed by `tail`.
static bool command_line(wchar_t *out, size_t cap, const wchar_t *tail) {
    wchar_t exe[1024];
    DWORD n = GetModuleFileNameW(NULL, exe, ARRAYSIZE(exe));
    if (n == 0 || n >= ARRAYSIZE(exe)) return false;
    return swprintf(out, cap, L"\"%ls\"%ls", exe, tail) > 0;
}

uint32_t wac_autostart_get(void) {
    return RegGetValueW(HKEY_CURRENT_USER, RUN_KEY, RUN_VALUE, RRF_RT_REG_SZ, NULL, NULL, NULL) == ERROR_SUCCESS;
}

uint32_t wac_autostart_set(uint32_t on) {
    if (!on) {
        LSTATUS st = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN_KEY, RUN_VALUE);
        return st == ERROR_SUCCESS || st == ERROR_FILE_NOT_FOUND;
    }
    wchar_t command[1100];
    if (!command_line(command, ARRAYSIZE(command), L"")) return 0;
    return RegSetKeyValueW(HKEY_CURRENT_USER, RUN_KEY, RUN_VALUE, REG_SZ, command, (DWORD)((wcslen(command) + 1) * sizeof *command)) == ERROR_SUCCESS;
}

static bool set_text(const wchar_t *key, const wchar_t *name, const wchar_t *text) {
    return RegSetKeyValueW(HKEY_CURRENT_USER, key, name, REG_SZ, text, (DWORD)((wcslen(text) + 1) * sizeof *text)) == ERROR_SUCCESS;
}

uint32_t wac_register_links(void) {
    wchar_t command[1100];
    if (!command_line(command, ARRAYSIZE(command), L" \"%1\"")) return 0;
    return set_text(L"Software\\Classes\\weakauras-companion", NULL, L"URL:weakauras-companion")
        && set_text(L"Software\\Classes\\weakauras-companion", L"URL Protocol", L"")
        && set_text(L"Software\\Classes\\weakauras-companion\\shell\\open\\command", NULL, command);
}

uint32_t wac_find_wow(uint8_t *out, size_t cap) {
    wchar_t path[1024];
    DWORD size = sizeof path;
    if (RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\WOW6432Node\\Blizzard Entertainment\\World of Warcraft", L"InstallPath", RRF_RT_REG_SZ, NULL, path, &size) != ERROR_SUCCESS) return 0;
    // The value names a version folder, such as `C:\World of Warcraft\_retail_\`.
    size_t n = wcslen(path);
    while (n && (path[n - 1] == L'\\' || path[n - 1] == L'/')) path[--n] = 0;
    while (n && path[n - 1] != L'\\' && path[n - 1] != L'/') path[--n] = 0;
    while (n > 3 && (path[n - 1] == L'\\' || path[n - 1] == L'/')) path[--n] = 0;
    uint32_t len = 0;
    char *text = narrow(path, &len);
    if (!text || len > cap) {
        free(text);
        return 0;
    }
    memcpy(out, text, len);
    free(text);
    return len;
}
