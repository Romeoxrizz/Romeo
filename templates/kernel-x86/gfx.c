// RGB framebuffer desktop for Multiboot 2.
#include "font8x8_basic.h"
typedef __UINT32_TYPE__ u32;
typedef __INT32_TYPE__ i32;
typedef __UINT64_TYPE__ u64;
typedef __UINTPTR_TYPE__ uptr;
extern i32 k_read_key(void);
extern i32 k_mem_available(void);

static volatile unsigned char *fb;
static u32 width, height, pitch, red_shift, green_shift, blue_shift;
static u32 color(u32 rgb) {
  return (((rgb >> 16) & 255) << red_shift) |
         (((rgb >> 8) & 255) << green_shift) | ((rgb & 255) << blue_shift);
}
static u32 get32(const unsigned char *p) {
  return (u32)p[0] | (u32)p[1]<<8 | (u32)p[2]<<16 | (u32)p[3]<<24;
}
void k_gfx_init(u32 magic, u32 info) {
  if (magic != 0x36d76289 || !info) return;
  const unsigned char *base = (const unsigned char *)(uptr)info;
  u32 total = get32(base);
  if (total < 16 || total > 1024*1024) return;
  for (u32 off = 8; off + 8 <= total;) {
    const unsigned char *p = base + off;
    u32 tag = get32(p), size = get32(p+4);
    if (size < 8 || size > total - off) return;
    if (tag == 8 && size >= 38 && p[28] == 32 && p[29] == 1 &&
        p[33] == 8 && p[35] == 8 && p[37] == 8) {
      u64 address = (u64)get32(p+8) | (u64)get32(p+12)<<32;
      u32 stride = get32(p+16), w = get32(p+20), h = get32(p+24);
      if (address && address < 0x100000000ull && w >= 640 && w <= 1920 &&
          h >= 480 && h <= 1200 && stride >= w*4 && stride <= 16384 &&
          address + (u64)stride*h <= 0x100000000ull &&
          p[32] <= 24 && p[34] <= 24 && p[36] <= 24) {
        fb = (volatile unsigned char *)(uptr)address;
        width = w; height = h; pitch = stride;
        red_shift = p[32]; green_shift = p[34]; blue_shift = p[36];
      }
    }
    if (tag == 0) return;
    off += (size + 7) & ~7u;
  }
}
i32 k_gfx_available(void) { return fb != 0; }

static void rect(u32 x, u32 y, u32 w, u32 h, u32 rgb) {
  if (!fb || x >= width || y >= height) return;
  if (w > width-x) w = width-x;
  if (h > height-y) h = height-y;
  u32 pixel = color(rgb);
  for (u32 j = 0; j < h; ++j) {
    volatile u32 *line = (volatile u32 *)(fb + (y+j)*pitch) + x;
    for (u32 i = 0; i < w; ++i) line[i] = pixel;
  }
}
static void text(u32 x, u32 y, const char *s, u32 rgb, u32 scale) {
  for (; *s; ++s, x += 8*scale) {
    unsigned int c = (unsigned char)*s;
    if (c >= 128) c = '?';
    for (u32 j = 0; j < 8; ++j)
      for (u32 i = 0; i < 8; ++i)
        if (((unsigned char)font8x8_basic[c][j]) & (1u << i))
          rect(x+i*scale, y+j*scale, scale, scale, rgb);
  }
}
static void number(u32 x, u32 y, i32 value, u32 rgb) {
  char buf[16]; u32 n = 0, v = value < 0 ? 0u-(u32)value : (u32)value;
  do { buf[n++] = (char)('0' + v%10); v /= 10; } while (v);
  if (value < 0) buf[n++] = '-';
  while (n) {
    char str[2] = {buf[--n], 0};
    text(x, y, str, rgb, 2); x += 16;
  }
}
static void desktop(u32 page, i32 value, i32 pending) {
  const u32 ink=0x17283e, pale=0xdce9f5, white=0xf5f8fc, accent=0x43b7ae;
  rect(0, 0, width, height, 0x20344d);
  rect(0, 0, width, 36, 0x142338);
  text(16, 10, "ROMEO DESKTOP", white, 2);
  rect(0, height-26, width, 26, 0x142338);
  text(12, height-18, "1 Overview   2 Memory   3 Calculator   H Home   Q Console", pale, 1);
  rect(20, 58, 150, height-104, 0x192a40);
  text(32, 74, "APPLICATIONS", pale, 1);
  const char *labels[3] = {"1 Overview", "2 Memory", "3 Calculator"};
  for (u32 i = 0; i < 3; ++i) {
    rect(27, 99+i*35, 136, 28, page == i+1 ? 0x287c82 : 0x233950);
    text(35, 109+i*35, labels[i], white, 1);
  }
  rect(184, 58, width-204, height-104, white);
  rect(184, 58, width-204, 34, pale);
  rect(194, 69, 11, 11, accent);
  text(215, 71, page == 1 ? "Overview" : page == 2 ? "Memory" : "Calculator", ink, 1);
  if (page == 1) {
    text(210, 116, "Welcome to Romeo OS", ink, 2);
    text(210, 160, "A freestanding desktop preview.", ink, 1);
    text(210, 188, "Choose an app with 1, 2 or 3.", ink, 1);
  } else if (page == 2) {
    text(210, 116, "Available heap words", ink, 2);
    number(210, 158, k_mem_available(), 0x176e70);
    text(210, 204, "16,384 words total", ink, 1);
  } else {
    text(210, 116, "Integer calculator", ink, 2);
    rect(210, 152, width-250, 45, pale);
    number(222, 166, value, ink);
    text(210, 220, "Digits, +, -, * then Enter", ink, 1);
    text(210, 240, "C clears. H returns home.", ink, 1);
    if (pending) text(210, 270, pending == '+' ? "Pending: +" :
      pending == '-' ? "Pending: -" : "Pending: *", 0x176e70, 1);
  }
}
i32 k_desktop_open(void) {
  if (!fb) return 0;
  u32 page = 1;
  i32 value = 0, previous = 0, pending = 0, fresh = 1;
  desktop(page, value, pending);
  for (;;) {
    i32 key = k_read_key();
    if (key == 'q' || key == 27) return 1;
    if (key == 'h') page = 1;
    else if (page != 3 && key >= '1' && key <= '3') page = key-'0';
    else if (page == 3) {
      if (key >= '0' && key <= '9') {
        if (fresh) { value = 0; fresh = 0; }
        if (value < 1000000) value = value*10 + key-'0';
      } else if (key == 'c') { value = previous = pending = 0; fresh = 1; }
      else if (key == '+' || key == '-' || key == '*' || key == 10 || key == 13) {
        if (pending && !fresh) {
          if (pending == '+') value = (i32)((u32)previous + (u32)value);
          if (pending == '-') value = (i32)((u32)previous - (u32)value);
          if (pending == '*') value = (i32)((u32)previous * (u32)value);
        }
        previous = value; pending = key == 10 || key == 13 ? 0 : key; fresh = 1;
      }
    }
    desktop(page, value, pending);
  }
}
