# Romeo OS 3.0 preview

Romeo OS is a small freestanding operating system with a Romeo application
kernel and C/assembly platform services. The x86-64 ISO is the recommended
preview. It has been exercised in QEMU.

## Boot

    python3 tools/make-romeo-disk.py romeo-disk.img
    qemu-system-x86_64 -cdrom romeo-os-x86_64.iso -drive file=romeo-disk.img,format=raw,if=ide,index=0 -serial stdio -monitor none

The disk creator refuses to overwrite an existing file. Use a dedicated
image. Without one, files live in RAM and are lost at shutdown. The kernel
only writes to an explicitly mounted ROM3 disk.

Press z in the serial or VGA console to open the graphical desktop. Use
1, 2 and 3 for Overview, Memory and Calculator. Press q or Escape to return.
The shell accepts single-key commands. Press h for the full list.

## Shell

| Key | Action |
| --- | --- |
| h | Help |
| f | Factorial |
| a / g | Add / greatest common divisor |
| c | Command count |
| m / v | Allocate and read a word / show free heap words |
| y | Map, write, read and release a virtual page |
| t / j | Start two cooperative jobs / view their results |
| w / r / d / l | Write, read, delete or list files |
| e | Edit a file word by index |
| p | Save the mounted disk |
| i | Run a single integer neuron |
| n | Run a two-layer integer neural network |
| b | Create the editable nn model file |
| z | Open the graphical desktop |
| q | Halt |

File names contain one to four lowercase letters or digits. Each file holds
up to 128 signed words. There are 16 slots. Save explicitly with p. The nn
file contains nine weights and biases. Use e to edit its words. Input numbers
accept up to six decimal digits.

## Build

Install Clang with x86 targets and GNU ld. ISO builds also need GRUB
(grub-mkrescue), xorriso and mtools.

    node src/cli.js kernel examples/romeo_os.romeo -o os64 --target iso --arch x86_64
    python3 tools/verify-os3.py os64/romeo-os.iso

For the 32-bit kernel use --arch i386. This target does not support the
graphical desktop or virtual page window. Output directories must be empty.
ROMEO_KERNEL_CC and ROMEO_KERNEL_LD can select tool executables.

## Kernel services

Romeo functions declare `needs { Kernel }` for kernel services. They return
i32 values and use integer handles. See src/kernel-api.js for the complete
list of built-ins and templates/kernel-x86/services.c for their implementation.

The heap is a fixed 64 KiB arena with 32 allocation slots. The x86-64 virtual
page window maps up to 64 pages of 4 KiB from a fixed physical pool. Tasks
are cooperative state machines advanced by Romeo code while the console is
idle. File persistence uses a small ROM3 format on the first IDE disk.
The desktop uses the RGB framebuffer provided by GRUB Multiboot 2.

## Current limits

There are no independent user processes, preemptive scheduling, general
application loader, directory tree, network stack, browser, audio, package
manager, ARM port or GPU training runtime. The desktop is keyboard-driven.
The filesystem has no crash recovery. The AI example is integer CPU inference,
with editable weights, and does not support large models. Virtual pages are
shared kernel mappings. Real hardware has not been verified.

The font is the public-domain font8x8 basic Latin bitmap from
[Daniel Hepper's font8x8](https://github.com/dhepper/font8x8).
The ISO uses GRUB. Source is available from
[GNU GRUB](https://www.gnu.org/software/grub/) and the
[Arch package sources](https://gitlab.archlinux.org/archlinux/packaging/packages/grub).
