typedef __INT32_TYPE__ i32;
typedef __UINT16_TYPE__ u16;
typedef __UINT32_TYPE__ u32;

static void port_out(u16 port, unsigned char value) {
  __asm__ volatile("outb %0, %1" : : "a"(value), "Nd"(port));
}
static unsigned char port_in(u16 port) {
  unsigned char value;
  __asm__ volatile("inb %1, %0" : "=a"(value) : "Nd"(port));
  return value;
}
static void serial_init(void) {
  port_out(0x3f9, 0);
  port_out(0x3fb, 0x80);
  port_out(0x3f8, 1);
  port_out(0x3f9, 0);
  port_out(0x3fb, 3);
  port_out(0x3fa, 0xc7);
  port_out(0x3fc, 0x0b);
}
static volatile u16 *const video = (volatile u16 *)0xb8000;
static unsigned int row, col;
static void video_char(unsigned char c) {
  if (c == '\n') { col = 0; row++; }
  else if (c == '\r') { col = 0; }
  else if (c == 8) {
    if (col) col--;
    else if (row) { row--; col = 79; }
  }
  else {
    video[row * 80 + col] = (u16)(0x0700 | c);
    if (++col == 80) { col = 0; row++; }
  }
  if (row == 25) {
    for (unsigned int i = 0; i < 24 * 80; ++i) video[i] = video[i + 80];
    for (unsigned int i = 24 * 80; i < 25 * 80; ++i) video[i] = 0x0720;
    row = 24;
  }
}
void k_write_char(i32 c) {
  unsigned char b = (unsigned char)c;
  video_char(b);
  if (b == '\n') {
    while (!(port_in(0x3fd) & 0x20)) {}
    port_out(0x3f8, '\r');
  }
  while (!(port_in(0x3fd) & 0x20)) {}
  port_out(0x3f8, b);
}
static i32 keyboard_poll(void) {
  static unsigned int shifts, caps, extended;
  static const unsigned char keys[128] = {
    [0x01]=27,
    [0x02]='1',[0x03]='2',[0x04]='3',[0x05]='4',[0x06]='5',[0x07]='6',
    [0x08]='7',[0x09]='8',[0x0a]='9',[0x0b]='0',[0x0c]='-',[0x0d]='=',
    [0x0e]=8,[0x0f]=9,[0x10]='q',[0x11]='w',[0x12]='e',[0x13]='r',
    [0x14]='t',[0x15]='y',[0x16]='u',[0x17]='i',[0x18]='o',[0x19]='p',
    [0x1a]='[',[0x1b]=']',[0x1c]=10,[0x1e]='a',[0x1f]='s',[0x20]='d',
    [0x21]='f',[0x22]='g',[0x23]='h',[0x24]='j',[0x25]='k',[0x26]='l',
    [0x27]=';',[0x28]=39,[0x29]='`',[0x2b]=92,[0x2c]='z',[0x2d]='x',
    [0x2e]='c',[0x2f]='v',[0x30]='b',[0x31]='n',[0x32]='m',[0x33]=',',
    [0x34]='.',[0x35]='/',[0x39]=' '
  };
  if (!(port_in(0x64) & 1)) return -1;
  unsigned int status = port_in(0x64);
  if (status & 0x20) { (void)port_in(0x60); return -1; }
  unsigned int scan = port_in(0x60);
  if (scan == 0xe0 || scan == 0xe1) { extended = 1; return -1; }
  if (extended) { extended = 0; return -1; }
  unsigned int released = scan & 0x80;
  scan &= 0x7f;
  if (scan == 0x2a || scan == 0x36) {
    unsigned int bit = scan == 0x2a ? 1 : 2;
    if (released) shifts &= ~bit; else shifts |= bit;
    return -1;
  }
  if (released) return -1;
  if (scan == 0x3a) { caps ^= 1; return -1; }
  unsigned int c = keys[scan];
  if (c >= 'a' && c <= 'z' && ((shifts != 0) ^ caps)) c -= 32;
  else if (shifts && scan >= 2 && scan <= 0x0b) {
    static const char shifted[] = "!@#$%^&*()";
    c = shifted[scan - 2];
  }
  else if (shifts && scan == 0x0c) c = '_';
  else if (shifts && scan == 0x0d) c = '+';
  else if (shifts && scan == 0x1a) c = '{';
  else if (shifts && scan == 0x1b) c = '}';
  else if (shifts && scan == 0x27) c = ':';
  else if (shifts && scan == 0x28) c = '"';
  else if (shifts && scan == 0x2b) c = '|';
  else if (shifts && scan == 0x33) c = '<';
  else if (shifts && scan == 0x34) c = '>';
  else if (shifts && scan == 0x35) c = '?';
  return c ? (i32)c : -1;
}
i32 k_poll_key(void) {
  static int after_cr;
  if (port_in(0x3fd) & 1) {
    int c = port_in(0x3f8);
    if (after_cr && c == 10) { after_cr = 0; return -1; }
    after_cr = c == 13;
    return c;
  }
  return keyboard_poll();
}
i32 k_read_key(void) {
  i32 c;
  do { c = k_poll_key(); } while (c < 0);
  return c;
}
void k_write(const char *text, unsigned int n) {
  for (unsigned int i = 0; i < n; ++i) k_write_char((unsigned char)text[i]);
}
static void print_unsigned(u32 v) {
  if (v >= 10) print_unsigned(v / 10);
  k_write_char('0' + v % 10);
}
void k_print_i32(i32 v) {
  if (v < 0) { k_write_char('-'); print_unsigned(0u - (u32)v); }
  else print_unsigned((u32)v);
}
void k_print_bool(i32 v) {
  if (v) k_write("true", 4);
  else k_write("false", 5);
  k_write_char(10);
}
__attribute__((noreturn)) void k_halt(void) {
  for (;;) __asm__ volatile("hlt");
}
extern i32 rf_main(void);
extern void k_gfx_init(u32 magic, u32 info);
void kernel_start(u32 magic, u32 info) {
  k_gfx_init(magic, info);
  serial_init();
  for (unsigned int i = 0; i < 80 * 25; ++i) video[i] = 0x0720;
  (void)rf_main();
  k_halt();
}
