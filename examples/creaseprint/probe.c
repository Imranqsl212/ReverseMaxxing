// SPDX-License-Identifier: MIT
#include "creaseprint.h"
#include <inttypes.h>
#include <stdio.h>

#if defined(CREASE_CHECK_IMAGES)
#  include <mach-o/dyld.h>
#  include <sys/stat.h>

static int loaded_once(const char *path) {
    struct stat expected;
    if (stat(path, &expected) != 0) return 0;
    const uint32_t count = _dyld_image_count();
    uint32_t found = 0;
    for (uint32_t i = 0; i < count; ++i) {
        const char *name = _dyld_get_image_name(i);
        struct stat current;
        if (name && stat(name, &current) == 0 && current.st_dev == expected.st_dev &&
                current.st_ino == expected.st_ino) ++found;
    }
    return found == 1;
}
#endif

int main(int argc, char **argv) {
#if defined(CREASE_CHECK_IMAGES)
    if (argc != 3 || !loaded_once(argv[1]) || !loaded_once(argv[2])) return 2;
#else
    (void)argv;
    if (argc != 1) return 2;
#endif
    const uint32_t inputs[] = {
        0, 1, 2, 3, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 25,
        26, 27, 28, 29, 30, 31, 32, 33, 42, 43, 63, 64, 65, 255, 256, UINT32_MAX
    };
    puts("input,row_height,header_height,folded_height,ribbon_height,grid_phase,mark_column");
    for (size_t i = 0; i < sizeof inputs / sizeof inputs[0]; ++i) {
        uint32_t x = inputs[i];
        printf("%" PRIu32 ",%" PRIu32 ",%" PRIu32 ",%" PRIu32 ",%" PRIu32 ",%" PRIu32 ",%" PRIu32 "\n",
               x, row_height(x), header_height(x), folded_height(x), ribbon_height(x),
               grid_phase(x), mark_column(x));
    }
    return fflush(stdout) == 0 ? 0 : 3;
}
