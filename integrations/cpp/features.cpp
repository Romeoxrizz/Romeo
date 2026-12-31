// A small C-compatible entry point for a C++ feature-processing function.
extern "C" double scale_feature(double value, double scale) {
    return value * scale;
}
