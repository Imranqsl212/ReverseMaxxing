// SPDX-License-Identifier: MIT
// Print one of two shades. Both input values are in the range 0 to 255.
unsigned poster(unsigned gray, unsigned cutoff) {
    if (gray >= cutoff) {
        return 255;
    }
    return 0;
}
