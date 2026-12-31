#define _POSIX_C_SOURCE 200809L
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

static int64_t run(const char *name, int32_t n) {
  int64_t total = 0;
  if (strcmp(name, "sum") == 0) {
    for (int32_t i = 0; i < n; ++i) total += i % 97;
  } else if (strcmp(name, "fib") == 0) {
    int64_t a = 0, b = 1;
    for (int32_t i = 0; i < n; ++i) { int64_t next = (a + b) % 1000003; a = b; b = next; }
    return a;
  } else if (strcmp(name, "gcd") == 0) {
    for (int32_t i = 1; i <= n; ++i) {
      int32_t a = i, b = 97;
      while (b != 0) { int32_t next = a % b; a = b; b = next; }
      total += a;
    }
  } else return -1;
  return total;
}

int main(void) {
  char name[16]; int32_t n;
  while (scanf("%15s %" SCNd32, name, &n) == 2) {
    struct timespec start, end;
    clock_gettime(CLOCK_MONOTONIC, &start);
    int64_t value = run(name, n);
    clock_gettime(CLOCK_MONOTONIC, &end);
    double ms = (double)(end.tv_sec - start.tv_sec) * 1000.0 + (double)(end.tv_nsec - start.tv_nsec) / 1000000.0;
    printf("%" PRId64 " %.9f\n", value, ms);
    fflush(stdout);
  }
  return 0;
}
