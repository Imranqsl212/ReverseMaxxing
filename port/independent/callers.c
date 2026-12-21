/* Static-only sample for checking recovered parameters, with no debug names. */
__attribute__((noinline)) int scale(int points) {
    return 3 * points;
}

__attribute__((noinline)) int offset_pair(int x, int y) {
    return x + y;
}

__attribute__((noinline)) int from_counter(int count) {
    return offset_pair(count, 19);
}

int main(int count, char **args) {
    (void)args;
    int base = 27;
    int a = scale(base);
    int b = scale(61);
    return from_counter(count) + a + b;
}
