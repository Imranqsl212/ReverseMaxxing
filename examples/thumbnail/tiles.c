// SPDX-License-Identifier: MIT
#include "thumbnail.h"

/* Count the final partial tile without adding 63 to the source width. */
uint32_t tile_columns(uint32_t width) {
    return width / 64u + (width % 64u != 0u);
}
