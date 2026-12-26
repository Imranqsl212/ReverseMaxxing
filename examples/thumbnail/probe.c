// SPDX-License-Identifier: MIT
#include "thumbnail.h"
#include <inttypes.h>
#include <stdio.h>

#if defined(VERIFY_DYLIBS)
#  include <mach-o/dyld.h>
#  include <sys/stat.h>

/* Check the actual process images before taking the first measurement. */
static int loaded_once(const char *path) {
    struct stat expected;
    if (stat(path, &expected) != 0) return 0;
    uint32_t found = 0;
    uint32_t count = _dyld_image_count();
    for (uint32_t i = 0; i < count; ++i) {
        const char *name = _dyld_get_image_name(i);
        struct stat current;
        if (name && stat(name, &current) == 0 &&
            current.st_dev == expected.st_dev && current.st_ino == expected.st_ino) {
            ++found;
        }
    }
    return found == 1;
}
#endif

int main(int argc, char **argv) {
#if defined(VERIFY_DYLIBS)
    if (argc != 3 || !loaded_once(argv[1]) || !loaded_once(argv[2])) return 2;
#else
    (void)argv;
    if (argc != 1) return 2;
#endif
    static const uint32_t widths[] = {
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
        62, 63, 64, 65, 66, 67, 255, 256, 257, 1023, 1024, 1025,
        UINT32_C(2147483647), UINT32_C(2147483648),
        UINT32_MAX - 3u, UINT32_MAX - 2u, UINT32_MAX - 1u, UINT32_MAX
    };
    static const struct Frame frames[] = {
        {0, 0}, {0, 1}, {5, 11}, {13, 8}, {10, 10}, {0, UINT32_MAX},
        {UINT32_MAX - 1u, UINT32_MAX}, {UINT32_MAX, 0}
    };
    for (size_t i = 0; i < sizeof widths / sizeof widths[0]; ++i) {
        uint32_t w = widths[i];
        printf("w %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu32 "\n",
               w, thumbnail_width(w), export_image(w), preview_width(w), tile_columns(w), export_tiles(w));
    }
    for (size_t i = 0; i < sizeof frames / sizeof frames[0]; ++i) {
        const struct Frame *f = &frames[i];
        printf("f %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu32 "\n",
               f->left, f->right, frame_span(f), inspect_frame(f));
    }
    printf("n %" PRIu32 " %" PRIu32 "\n", frame_span(NULL), inspect_frame(NULL));
    return fflush(stdout) == 0 ? 0 : 3;
}
