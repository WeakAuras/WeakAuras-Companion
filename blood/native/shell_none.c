// macOS and Linux: the window works, but there is no tray, dialog or login item yet.
#include "shell.h"

#include <stdatomic.h>

extern uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b);

static _Atomic uint64_t g_host;

uint32_t wac_available(void) { return 0; }
uint32_t wac_claim(const uint8_t *tag, size_t tag_len, const uint8_t *link, size_t link_len) {
    (void)tag, (void)tag_len, (void)link, (void)link_len;
    return 1;
}
uint32_t wac_start(void) { return 0; }
void wac_stop(void) {}
void wac_attach(uint64_t host) { atomic_store(&g_host, host); }
void wac_raise(void) {}
uint32_t wac_next(uint8_t *out, size_t cap, uint32_t *len) {
    (void)out, (void)cap;
    *len = 0;
    return 0;
}
void wac_wake(void) {
    uint64_t host = atomic_load(&g_host);
    if (host) (void)blood_ui_post_event(host, 0x4002u, 0, 0, 0);
}
uint32_t wac_pick(uint32_t purpose, uint32_t folder, const uint8_t *start, size_t start_len) {
    (void)purpose, (void)folder, (void)start, (void)start_len;
    return 0;
}
uint32_t wac_open(uint32_t folder, const uint8_t *target, size_t target_len) {
    (void)folder, (void)target, (void)target_len;
    return 0;
}
void wac_notify(const uint8_t *title, size_t title_len, const uint8_t *body, size_t body_len) {
    (void)title, (void)title_len, (void)body, (void)body_len;
}
uint32_t wac_autostart_get(void) { return 0; }
uint32_t wac_autostart_set(uint32_t on) {
    (void)on;
    return 0;
}
uint32_t wac_register_links(void) { return 0; }
uint32_t wac_find_wow(uint8_t *out, size_t cap) {
    (void)out, (void)cap;
    return 0;
}
