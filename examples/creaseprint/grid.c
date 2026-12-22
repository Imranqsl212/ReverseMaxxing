// SPDX-License-Identifier: MIT
#include "creaseprint.h"

/* Position within one 32-column print block. */
uint32_t grid_phase(uint32_t x) {
    return x & 31u;
}
