// SPDX-License-Identifier: MIT
#ifndef CREASEPRINT_H
#define CREASEPRINT_H

#include <stdint.h>

/* libcreasegrid computes the print grid. */
uint32_t row_height(uint32_t width);
uint32_t grid_phase(uint32_t x);

/* libcreaseview selects the coordinate to pass to the grid. */
uint32_t header_height(uint32_t width);
uint32_t folded_height(uint32_t x);
uint32_t ribbon_height(uint32_t x);
uint32_t mark_column(uint32_t x);

#endif
