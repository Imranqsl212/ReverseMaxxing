// SPDX-License-Identifier: MIT
#include "thumbnail.h"

#ifndef ROUND_NEAREST
#  define ROUND_NEAREST 0
#endif
#if ROUND_NEAREST != 0 && ROUND_NEAREST != 1
#  error ROUND_NEAREST must be 0 or 1
#endif

uint32_t thumbnail_width(uint32_t width) {
#if ROUND_NEAREST
    /* Round half up without overflowing width + 2 at the top of uint32_t. */
    uint32_t whole = width >> 2;
    uint32_t remainder = width & 3u;
    return whole + (remainder >= 2u);
#else
    return width / 4u;
#endif
}
