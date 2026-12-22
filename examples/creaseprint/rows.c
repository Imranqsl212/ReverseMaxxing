// SPDX-License-Identifier: MIT
#include "creaseprint.h"

/* Wider headers need a taller row. B starts the tall style four units later. */
#ifdef CREASE_WIDE
#  define TALL_AT 14u
#else
#  define TALL_AT 10u
#endif

uint32_t row_height(uint32_t width) {
    return width < TALL_AT ? 18u : 24u;
}
