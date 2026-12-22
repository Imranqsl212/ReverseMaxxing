/* A self-contained invoice in cents. Compile from the repository root.
   mkdir -p build/receipt
   clang -target x86_64-pc-windows-msvc -O0 -c port/receipt.c -o build/receipt/receipt.obj
   lld-link /entry:main /nodefaultlib /subsystem:console /timestamp:0 /out:build/receipt/receipt.exe build/receipt/receipt.obj
*/
#define STEP __declspec(dllexport) __attribute__((noinline))

STEP unsigned line_total(unsigned quantity, unsigned unit_cents) {
    return quantity * unit_cents;
}

STEP unsigned discount(unsigned subtotal) {
    return subtotal >= 800 ? 100 : 0;
}

STEP unsigned shipping(unsigned net) {
    return net >= 1000 ? 0 : 45;
}

STEP unsigned handling(unsigned quantity) {
    return quantity * 3;
}

STEP unsigned invoice(unsigned quantity, unsigned unit_cents) {
    unsigned subtotal = line_total(quantity, unit_cents);
    unsigned net = subtotal - discount(subtotal);
    return net + shipping(net) + handling(quantity);
}

int main(void) {
    return (int)invoice(4, 225);
}
