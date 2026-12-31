// Freestanding kernel services. Each argument and result is an i32.
export const KERNEL_API = Object.freeze({
  mem_alloc: 1, mem_free: 1, mem_get: 2, mem_set: 3, mem_available: 0,
  fs_mount: 0, fs_sync: 0, fs_create: 1, fs_delete: 1, fs_name: 1,
  fs_size: 1, fs_get: 2, fs_set: 3,
  task_spawn: 1, task_next: 0, task_kind: 1, task_state: 1, task_acc: 1,
  task_update: 3, task_finish: 1, task_status: 1,
  gfx_available: 0, desktop_open: 0,
  vm_alloc: 0, vm_free: 1, vm_get: 2, vm_set: 3,
})
