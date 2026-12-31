#include <cmath>
#include <iostream>
#include <iomanip>

int main() {
    char open, comma, close;
    double x, y;
    if (!(std::cin >> open >> x >> comma >> y >> close)) return 1;
    std::cout << std::setprecision(17) << std::hypot(x, y) << '\n';
}
