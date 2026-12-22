// SPDX-License-Identifier: MIT
#ifndef THUMBNAIL_H
#define THUMBNAIL_H

#include <stdint.h>

#if defined(_MSC_VER)
#  define KEEP_FUNCTION __declspec(noinline)
#elif defined(__clang__) || defined(__GNUC__)
#  define KEEP_FUNCTION __attribute__((noinline))
#else
#  define KEEP_FUNCTION
#endif

struct Frame {
    uint32_t left;
    uint32_t right;
};

/* Sizing library. */
KEEP_FUNCTION uint32_t thumbnail_width(uint32_t width);
KEEP_FUNCTION uint32_t tile_columns(uint32_t width);

/* Editor library. */
KEEP_FUNCTION uint32_t export_image(uint32_t width);
KEEP_FUNCTION uint32_t preview_width(uint32_t width);
KEEP_FUNCTION uint32_t export_tiles(uint32_t width);
KEEP_FUNCTION uint32_t frame_span(const struct Frame *frame);
KEEP_FUNCTION uint32_t inspect_frame(const struct Frame *frame);

#endif
