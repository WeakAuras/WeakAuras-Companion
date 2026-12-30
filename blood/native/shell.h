// What the desktop offers beyond a window: tray icon, dialogs, links, login item.
// Text is UTF-8 with an explicit length. Every function is safe to call from any thread
// unless it says otherwise.
#ifndef COMPANION_SHELL_H
#define COMPANION_SHELL_H

#include <stddef.h>
#include <stdint.h>

// Kinds of events, in step with `companion.shell.Event`.
enum {
    WAC_OPEN = 1,
    WAC_TOGGLE = 2,
    WAC_HIDE = 3,
    WAC_CHECK_APP = 4,
    WAC_CHECK_AURAS = 5,
    WAC_QUIT = 6,
    WAC_LINK = 7,
    WAC_DROPPED = 8,
    WAC_PICKED = 16, // plus the purpose given to wac_pick
};

// 1 when this system has all of it, 0 when only wac_next and wac_wake work.
uint32_t wac_available(void);

// Claims to be the only instance for `tag`. Returns 0 after handing `link` to the one already running.
uint32_t wac_claim(const uint8_t *tag, size_t tag_len, const uint8_t *link, size_t link_len);

// Starts the tray icon. Returns 0 on failure.
uint32_t wac_start(void);

// Takes the tray icon down again. Call it before the process ends.
void wac_stop(void);

// Ties events to a window. Call it on the window's thread.
void wac_attach(uint64_t host);

// Shows the attached window in front of the others. Call it on the window's thread.
void wac_raise(void);

// Takes the next event: its kind, or 0 when there is none. `len` gets the text's length.
uint32_t wac_next(uint8_t *out, size_t cap, uint32_t *len);

// Makes the window's loop turn, so it looks at its inbox.
void wac_wake(void);

// Opens a dialog without waiting for it. The answer arrives as WAC_PICKED + purpose.
uint32_t wac_pick(uint32_t purpose, uint32_t folder, const uint8_t *start, size_t start_len);

// Opens an https address, or a folder when `folder` is set.
uint32_t wac_open(uint32_t folder, const uint8_t *target, size_t target_len);

void wac_notify(const uint8_t *title, size_t title_len, const uint8_t *body, size_t body_len);

uint32_t wac_autostart_get(void);
uint32_t wac_autostart_set(uint32_t on);

// Makes this program the handler of weakauras-companion:// links for the current user.
uint32_t wac_register_links(void);

// The folder of the installed game. Returns the length written, 0 when there is none.
uint32_t wac_find_wow(uint8_t *out, size_t cap);

#endif
