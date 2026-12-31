.section .multiboot,"a"
.align 8
mb2_header:
.long 0xe85250d6
.long 0
.long mb2_end - mb2_header
.long -(0xe85250d6 + (mb2_end - mb2_header))
.short 5
.short 1
.long 20
.long 640
.long 480
.long 32
.align 8
.short 0
.short 0
.long 8
mb2_end:

.section .bss
.align 4096
pml4:
.skip 4096
.global pdpt
pdpt:
.skip 4096
page_dir:
.skip 16384
.align 16
stack_bottom64:
.skip 32768
stack_top64:

.section .rodata
.align 8
gdt64:
.quad 0
.quad 0x00af9a000000ffff
.quad 0x00cf92000000ffff
gdt64_end:
gdt64_ptr:
.word gdt64_end - gdt64 - 1
.long gdt64

.section .text
.code32
.global _start
.type _start, @function
_start:
  cli
  cld
  mov %eax, %esi
  mov $stack_top64, %esp
  mov $pdpt, %eax
  or $3, %eax
  mov %eax, pml4
  xor %ecx, %ecx
3:
  mov %ecx, %eax
  shl $12, %eax
  add $page_dir, %eax
  or $3, %eax
  mov %eax, pdpt(,%ecx,8)
  inc %ecx
  cmp $4, %ecx
  jne 3b
  xor %ecx, %ecx
1:
  mov %ecx, %eax
  shl $21, %eax
  or $0x83, %eax
  mov %eax, page_dir(,%ecx,8)
  inc %ecx
  cmp $2048, %ecx
  jne 1b
  mov %cr4, %eax
  or $0x20, %eax
  mov %eax, %cr4
  mov $pml4, %eax
  mov %eax, %cr3
  mov $0xc0000080, %ecx
  rdmsr
  or $0x100, %eax
  wrmsr
  mov %cr0, %eax
  or $0x80000000, %eax
  mov %eax, %cr0
  lgdt gdt64_ptr
  .byte 0xea
  .long long_mode
  .word 0x08
.code64
long_mode:
  mov $0x10, %ax
  mov %ax, %ds
  mov %ax, %es
  mov %ax, %ss
  lea stack_top64(%rip), %rsp
  xor %rbp, %rbp
  mov %esi, %edi
  mov %ebx, %esi
  call kernel_start
2:
  hlt
  jmp 2b
.size _start, . - _start
.section .note.GNU-stack,"",@progbits
