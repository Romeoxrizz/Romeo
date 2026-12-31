// Small freestanding services for the Romeo OS kernel.
typedef __INT32_TYPE__ i32;
typedef __UINT32_TYPE__ u32;
typedef __UINT16_TYPE__ u16;
typedef __UINT8_TYPE__ u8;

#define HEAP_WORDS 16384
#define HEAP_SLOTS 32
static i32 heap[HEAP_WORDS];
static struct { i32 start, length; } allocations[HEAP_SLOTS];
i32 k_mem_alloc(i32 words) {
  if (words <= 0 || words > HEAP_WORDS) return 0;
  i32 slot = -1;
  for (i32 i = 0; i < HEAP_SLOTS; ++i)
    if (!allocations[i].length) { slot = i; break; }
  if (slot < 0) return 0;
  i32 start = 0;
  for (;;) {
    if (start > HEAP_WORDS - words) return 0;
    i32 next = start;
    for (i32 i = 0; i < HEAP_SLOTS; ++i) {
      i32 a = allocations[i].start, n = allocations[i].length;
      if (n && start < a + n && a < start + words && a + n > next) next = a + n;
    }
    if (next == start) break;
    start = next;
  }
  allocations[slot].start = start;
  allocations[slot].length = words;
  for (i32 i = 0; i < words; ++i) heap[start + i] = 0;
  return slot + 1;
}
static int valid_alloc(i32 handle) {
  return handle > 0 && handle <= HEAP_SLOTS && allocations[handle-1].length > 0;
}
i32 k_mem_free(i32 handle) {
  if (!valid_alloc(handle)) return 0;
  allocations[handle-1].length = 0;
  return 1;
}
i32 k_mem_get(i32 handle, i32 index) {
  if (!valid_alloc(handle) || index < 0 || index >= allocations[handle-1].length) return 0;
  return heap[allocations[handle-1].start + index];
}
i32 k_mem_set(i32 handle, i32 index, i32 value) {
  if (!valid_alloc(handle) || index < 0 || index >= allocations[handle-1].length) return 0;
  heap[allocations[handle-1].start + index] = value;
  return 1;
}
i32 k_mem_available(void) {
  i32 n = HEAP_WORDS;
  for (i32 i = 0; i < HEAP_SLOTS; ++i) n -= allocations[i].length;
  return n;
}

// Cooperative task records. Romeo code supplies each task's step function.
#define TASKS 8
static struct { i32 status, kind, state, acc; } tasks[TASKS];
static i32 cursor;
static int valid_task(i32 id) { return id > 0 && id <= TASKS && tasks[id-1].status != 0; }
i32 k_task_spawn(i32 kind) {
  for (i32 i = 0; i < TASKS; ++i) if (tasks[i].status != 1) {
    tasks[i].kind = kind; tasks[i].state = 0; tasks[i].acc = 0; tasks[i].status = 1;
    return i + 1;
  }
  return 0;
}
i32 k_task_next(void) {
  for (i32 n = 0; n < TASKS; ++n) {
    i32 i = cursor;
    cursor = (cursor + 1) % TASKS;
    if (tasks[i].status == 1) return i + 1;
  }
  return 0;
}
i32 k_task_kind(i32 id) { return valid_task(id) ? tasks[id-1].kind : 0; }
i32 k_task_state(i32 id) { return valid_task(id) ? tasks[id-1].state : 0; }
i32 k_task_acc(i32 id) { return valid_task(id) ? tasks[id-1].acc : 0; }
i32 k_task_update(i32 id, i32 state, i32 acc) {
  if (!valid_task(id) || tasks[id-1].status != 1) return 0;
  tasks[id-1].state = state; tasks[id-1].acc = acc; return 1;
}
i32 k_task_finish(i32 id) {
  if (!valid_task(id) || tasks[id-1].status != 1) return 0;
  tasks[id-1].status = 2; return 1;
}
i32 k_task_status(i32 id) { return valid_task(id) ? tasks[id-1].status : 0; }

// ROM3 files contain up to 128 words each. Disk layout is one metadata sector
// followed by one sector per file slot. Only an explicitly mounted ROM3 disk
// can be written.
#define FILES 16
#define FILE_WORDS 128
#define ROM_MAGIC 0x334d4f52u
static i32 names[FILES], lengths[FILES], contents[FILES][FILE_WORDS];
static i32 disk_cache[FILES][FILE_WORDS];
static i32 mounted;
typedef union { u16 half[256]; u32 word[128]; } sector;
static sector buffer;
static u8 in8(u16 p) {
  u8 v; __asm__ volatile("inb %1, %0" : "=a"(v) : "Nd"(p)); return v;
}
static u16 in16(u16 p) {
  u16 v; __asm__ volatile("inw %1, %0" : "=a"(v) : "Nd"(p)); return v;
}
static void out8(u16 p, u8 v) { __asm__ volatile("outb %0, %1" : : "a"(v), "Nd"(p)); }
static void out16(u16 p, u16 v) { __asm__ volatile("outw %0, %1" : : "a"(v), "Nd"(p)); }
static int ata_wait(int drq) {
  for (u32 i = 0; i < 1000000u; ++i) {
    u8 s = in8(0x1f7);
    if (s == 0 || s == 0xff) return 0;
    if (!(s & 0x80)) {
      if (s & 1) return 0;
      if (!drq || (s & 8)) return 1;
    }
  }
  return 0;
}
static int ata_begin(u32 lba, u8 command) {
  if (!ata_wait(0)) return 0;
  out8(0x1f6, (u8)(0xe0 | ((lba >> 24) & 15)));
  for (int i = 0; i < 4; ++i) (void)in8(0x3f6);
  out8(0x1f2, 1); out8(0x1f3, (u8)lba);
  out8(0x1f4, (u8)(lba >> 8)); out8(0x1f5, (u8)(lba >> 16));
  out8(0x1f7, command);
  return ata_wait(1);
}
static int ata_read(u32 lba) {
  if (!ata_begin(lba, 0x20)) return 0;
  for (int i = 0; i < 256; ++i) buffer.half[i] = in16(0x1f0);
  return ata_wait(0);
}
static int ata_write(u32 lba) {
  if (!ata_begin(lba, 0x30)) return 0;
  for (int i = 0; i < 256; ++i) out16(0x1f0, buffer.half[i]);
  return ata_wait(0);
}
static int file_slot(i32 name) {
  if (!name) return -1;
  for (i32 i = 0; i < FILES; ++i) if (names[i] == name) return i;
  return -1;
}
i32 k_fs_mount(void) {
  mounted = 0;
  if (!ata_read(0) || buffer.word[0] != ROM_MAGIC || buffer.word[1] != 1) return 0;
  i32 new_names[FILES], new_lengths[FILES];
  for (i32 i = 0; i < FILES; ++i) {
    new_names[i] = (i32)buffer.word[4 + 2*i];
    new_lengths[i] = (i32)buffer.word[5 + 2*i];
    if (new_lengths[i] < 0 || new_lengths[i] > FILE_WORDS ||
        (!new_names[i] && new_lengths[i])) return 0;
    for (i32 j = 0; j < i; ++j) if (new_names[i] && new_names[i] == new_names[j]) return 0;
  }
  for (i32 i = 0; i < FILES; ++i) {
    if (!ata_read((u32)i + 1)) return 0;
    for (i32 j = 0; j < FILE_WORDS; ++j) disk_cache[i][j] = (i32)buffer.word[j];
  }
  for (i32 i = 0; i < FILES; ++i) {
    names[i] = new_names[i]; lengths[i] = new_lengths[i];
    for (i32 j = 0; j < FILE_WORDS; ++j) contents[i][j] = disk_cache[i][j];
  }
  mounted = 1; return 1;
}
i32 k_fs_sync(void) {
  if (!mounted || !ata_read(0) || buffer.word[0] != ROM_MAGIC || buffer.word[1] != 1) return 0;
  for (i32 i = 0; i < FILES; ++i) {
    for (i32 j = 0; j < FILE_WORDS; ++j) buffer.word[j] = (u32)contents[i][j];
    if (!ata_write((u32)i + 1)) return 0;
  }
  for (i32 i = 0; i < 128; ++i) buffer.word[i] = 0;
  buffer.word[0] = ROM_MAGIC; buffer.word[1] = 1;
  for (i32 i = 0; i < FILES; ++i) {
    buffer.word[4+2*i] = (u32)names[i]; buffer.word[5+2*i] = (u32)lengths[i];
  }
  if (!ata_write(0)) return 0;
  out8(0x1f7, 0xe7);
  return ata_wait(0);
}
i32 k_fs_create(i32 name) {
  if (!name || file_slot(name) >= 0) return 0;
  for (i32 i = 0; i < FILES; ++i) if (!names[i]) {
    names[i] = name; lengths[i] = 0;
    for (i32 j = 0; j < FILE_WORDS; ++j) contents[i][j] = 0;
    return 1;
  }
  return 0;
}
i32 k_fs_delete(i32 name) {
  i32 i = file_slot(name);
  if (i < 0) return 0;
  names[i] = 0; lengths[i] = 0; return 1;
}
i32 k_fs_name(i32 slot) { return slot >= 0 && slot < FILES ? names[slot] : 0; }
i32 k_fs_size(i32 name) { i32 i = file_slot(name); return i < 0 ? -1 : lengths[i]; }
i32 k_fs_get(i32 name, i32 index) {
  i32 i = file_slot(name);
  return i < 0 || index < 0 || index >= lengths[i] ? 0 : contents[i][index];
}
i32 k_fs_set(i32 name, i32 index, i32 value) {
  i32 i = file_slot(name);
  if (i < 0 || index < 0 || index >= FILE_WORDS) return 0;
  contents[i][index] = value;
  if (index >= lengths[i]) lengths[i] = index + 1;
  return 1;
}

// x86-64 virtual page window. Physical pages are drawn from a fixed kernel pool.
#ifdef ROMEO_X64
typedef __UINT64_TYPE__ u64;
typedef __UINTPTR_TYPE__ uptr;
extern u64 pdpt[];
#define VM_PAGES 64
static u64 vm_directory[512] __attribute__((aligned(4096)));
static u64 vm_table[512] __attribute__((aligned(4096)));
static u32 vm_pool[VM_PAGES][1024] __attribute__((aligned(4096)));
static u8 vm_used[VM_PAGES];
static int vm_ready;
static volatile u32 *vm_address(i32 page) {
  return (volatile u32 *)(uptr)(0x100000000ull + (u64)page * 4096);
}
static void vm_invalidate(volatile u32 *address) {
  __asm__ volatile("invlpg (%0)" : : "r"(address) : "memory");
}
i32 k_vm_alloc(void) {
  if (!vm_ready) {
    vm_directory[0] = (u64)(uptr)vm_table | 3;
    pdpt[4] = (u64)(uptr)vm_directory | 3;
    vm_ready = 1;
  }
  for (i32 i = 0; i < VM_PAGES; ++i) if (!vm_used[i]) {
    vm_used[i] = 1;
    vm_table[i] = (u64)(uptr)vm_pool[i] | 3;
    volatile u32 *address = vm_address(i);
    vm_invalidate(address);
    for (i32 j = 0; j < 1024; ++j) address[j] = 0;
    return i + 1;
  }
  return 0;
}
i32 k_vm_free(i32 handle) {
  if (handle <= 0 || handle > VM_PAGES || !vm_used[handle-1]) return 0;
  vm_table[handle-1] = 0;
  vm_invalidate(vm_address(handle-1));
  vm_used[handle-1] = 0;
  return 1;
}
i32 k_vm_get(i32 handle, i32 word) {
  if (handle <= 0 || handle > VM_PAGES || !vm_used[handle-1] || word < 0 || word >= 1024) return 0;
  return (i32)vm_address(handle-1)[word];
}
i32 k_vm_set(i32 handle, i32 word, i32 value) {
  if (handle <= 0 || handle > VM_PAGES || !vm_used[handle-1] || word < 0 || word >= 1024) return 0;
  vm_address(handle-1)[word] = (u32)value;
  return 1;
}
#else
i32 k_vm_alloc(void) { return 0; }
i32 k_vm_free(i32 handle) { (void)handle; return 0; }
i32 k_vm_get(i32 handle, i32 word) { (void)handle; (void)word; return 0; }
i32 k_vm_set(i32 handle, i32 word, i32 value) { (void)handle; (void)word; (void)value; return 0; }
#endif
