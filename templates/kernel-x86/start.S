.section .multiboot,"a"
.align 4
.long 0x1BADB002
.long 0
.long -(0x1BADB002)

.section .bss
.align 16
stack_bottom:
.skip 32768
stack_top:

.section .text
.global _start
.type _start, @function
_start:
  mov $stack_top, %esp
  and $-16, %esp
  cld
  sub $8, %esp
  push %ebx
  push %eax
  call kernel_start
1:
  hlt
  jmp 1b
.size _start, . - _start
.section .note.GNU-stack,"",@progbits
