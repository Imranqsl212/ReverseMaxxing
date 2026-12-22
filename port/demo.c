/* ReverseMaxxing demo for macOS. No file or network access. */
#include <stdio.h>
__attribute__((noinline)) unsigned add35(unsigned value) { return value + 35u; }
int main(void) {
    unsigned answer = add35(65);
    printf("ReverseMaxxing demo: %u\n", answer);
    return answer == 100 ? 0 : 1;
}
