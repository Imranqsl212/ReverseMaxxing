/* SPDX-License-Identifier: MIT */
/* Small, original Studio comparison fixtures. Input is one record per line. */
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#ifndef STUDIO_CHANGED
#define STUDIO_CHANGED 0
#endif

static unsigned pixel(unsigned value) {
    unsigned result = value + 16u + STUDIO_CHANGED;
    return result > 255u ? 255u : result;
}

static int32_t audio_mean(int32_t a, int32_t b) {
    return (a + b) / 2;
}

static unsigned vowels(const char *text) {
    unsigned count = 0;
    for (; *text; ++text)
        if (strchr("aeiouAEIOU", *text)) ++count;
    return count;
}

static uint32_t scale(uint32_t value) {
    return (value * UINT32_C(11) + UINT32_C(6)) / UINT32_C(16);
}

int main(int argc, char **argv) {
    char line[256];
    if (argc != 2) return 2;
    while (fgets(line, sizeof line, stdin)) {
        if (!strcmp(argv[1], "image")) {
            unsigned value;
            if (sscanf(line, "%u", &value) != 1 || value > 255u) return 2;
            printf("%u\n", pixel(value));
        } else if (!strcmp(argv[1], "audio")) {
            int32_t a, b;
            if (sscanf(line, "%" SCNd32 " %" SCNd32, &a, &b) != 2 ||
                a < -32768 || a > 32767 || b < -32768 || b > 32767) return 2;
            printf("%" PRId32 "\n", audio_mean(a, b));
        } else if (!strcmp(argv[1], "text")) {
            printf("%u\n", vowels(line));
        } else if (!strcmp(argv[1], "number")) {
            uint32_t value;
            if (sscanf(line, "%" SCNu32, &value) != 1) return 2;
            printf("%" PRIu32 "\n", scale(value));
        } else return 2;
    }
    return ferror(stdin) || ferror(stdout) ? 1 : 0;
}
