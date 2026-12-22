// SPDX-License-Identifier: MIT
#include "creaseprint.h"

uint32_t header_height(uint32_t width) {
    return row_height(width);
}

uint32_t folded_height(uint32_t x) {
    /* Each fold has four columns. */
    return row_height(x & 3u);
}

uint32_t ribbon_height(uint32_t x) {
    /* A ribbon repeats every 16 columns. */
    return row_height(x & 15u);
}

uint32_t mark_column(uint32_t x) {
    return grid_phase(x);
}
