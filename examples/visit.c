// SPDX-License-Identifier: MIT
// Self-contained fixture for the flow graph and DWARF viewer. No runtime required.
typedef struct Ticket {
    int adults;
    int children;
    char label[16];
    struct Ticket *next;
} Ticket;

int admission(const Ticket *ticket) {
    int adults = ticket->adults;
    int children = ticket->children;
    int price = adults * 300 + children * 150;
    if (adults + children >= 5)
        price -= 200;
    return price;
}

int main(void) {
    Ticket group = {2, 3, "Family", 0};
    return admission(&group);
}
