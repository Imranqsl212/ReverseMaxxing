/* Static analysis fixture. A non-involutive permutation with two repeated bytes. */
unsigned char palette[6] = {'M', '!', 'R', 'X', 'A', '!'};

int main(int argc, char **argv) {
    if (argc != 2)
        return 1;
    unsigned char row[6];
    for (int i = 0; i < 6; ++i) {
        if (!argv[1][i])
            return 1;
        row[i] = argv[1][i];
    }
    if (row[0] == palette[2] && row[1] == palette[0] &&
        row[2] == palette[4] && row[3] == palette[3] &&
        row[4] == palette[5] && row[5] == palette[1])
        return 0;
    return 1;
}
