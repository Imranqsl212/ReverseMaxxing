// SPDX-License-Identifier: MIT
// A classroom filter for RGB channels in the range 0 to 255.
unsigned grayscale(unsigned red, unsigned green, unsigned blue) {
    unsigned red_part = red * 3;
    unsigned green_part = green * 6;
    unsigned weighted = red_part + green_part + blue;
    return weighted / 10;
}
