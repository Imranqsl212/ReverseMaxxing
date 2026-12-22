/* A tiny museum ticket desk. All prices are in cents. No runtime imports. */
#define STEP __attribute__((noinline))
STEP unsigned child_fare(unsigned count) { return count * 150; }
STEP unsigned adult_fare(unsigned count) { return count * 300; }
STEP unsigned group_saving(unsigned people) { return people >= 5 ? 200 : 0; }
STEP unsigned admission(unsigned adults, unsigned children) {
    return adult_fare(adults) + child_fare(children) - group_saving(adults + children);
}
int main(void) { return admission(2, 3); }

