// SPDX-License-Identifier: MIT
#include "thumbnail.h"

/* This local helper may disappear into the preview calculation at O2. */
static uint32_t add_border(uint32_t inner) {
    return inner == 0u ? 0u : inner + 2u;
}

uint32_t export_image(uint32_t width) {
    return thumbnail_width(width);
}

uint32_t preview_width(uint32_t width) {
    return add_border(export_image(width));
}

uint32_t export_tiles(uint32_t width) {
    return tile_columns(width);
}

uint32_t frame_span(const struct Frame *frame) {
    if (!frame) return 0u;
    uint32_t left = frame->left;
    uint32_t right = frame->right;
    return right > left ? right - left : 0u;
}

uint32_t inspect_frame(const struct Frame *frame) {
    return frame_span(frame);
}
