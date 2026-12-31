#include <torch/extension.h>
#include <ATen/cuda/CUDAContext.h>
#include <c10/cuda/CUDAGuard.h>
#include <c10/cuda/CUDAException.h>
#include <algorithm>
#include <vector>

namespace {
void check_pair(const torch::Tensor& a, const torch::Tensor& b, int64_t op) {
    TORCH_CHECK(op >= 0 && op <= 2, "op must be add, multiply or relu");
    TORCH_CHECK(a.is_cuda() && b.is_cuda(), "CUDA tensors required");
    TORCH_CHECK(a.device() == b.device() && a.sizes() == b.sizes(), "matching tensors required");
    TORCH_CHECK(a.scalar_type() == torch::kFloat32 && b.scalar_type() == torch::kFloat32,
                "float32 tensors required");
    TORCH_CHECK(a.is_contiguous() && b.is_contiguous(), "contiguous tensors required");
}

__global__ void forward_kernel(const float* a, const float* b, float* out, int64_t n, int op) {
    for (int64_t i = blockIdx.x * (int64_t)blockDim.x + threadIdx.x;
         i < n; i += (int64_t)blockDim.x * gridDim.x) {
        out[i] = op == 0 ? a[i] + b[i] : op == 1 ? a[i] * b[i] : (a[i] > 0 ? a[i] : 0);
    }
}

__global__ void backward_kernel(const float* grad, const float* a, const float* b,
                                float* da, float* db, int64_t n, int op) {
    for (int64_t i = blockIdx.x * (int64_t)blockDim.x + threadIdx.x;
         i < n; i += (int64_t)blockDim.x * gridDim.x) {
        da[i] = op == 0 ? grad[i] : op == 1 ? grad[i] * b[i] : (a[i] > 0 ? grad[i] : 0);
        db[i] = op == 0 ? grad[i] : op == 1 ? grad[i] * a[i] : 0;
    }
}

int blocks(int64_t n) { return (int)std::min<int64_t>((n + 255) / 256, 65535); }
}

torch::Tensor elementwise_forward(torch::Tensor a, torch::Tensor b, int64_t op) {
    check_pair(a, b, op);
    c10::cuda::CUDAGuard guard(a.device());
    auto out = torch::empty_like(a);
    if (a.numel()) {
        forward_kernel<<<blocks(a.numel()), 256, 0, at::cuda::getCurrentCUDAStream()>>>(
            a.data_ptr<float>(), b.data_ptr<float>(), out.data_ptr<float>(), a.numel(), op);
        C10_CUDA_KERNEL_LAUNCH_CHECK();
    }
    return out;
}

std::vector<torch::Tensor> elementwise_backward(torch::Tensor grad, torch::Tensor a,
                                                torch::Tensor b, int64_t op) {
    check_pair(a, b, op);
    check_pair(a, grad, op);
    c10::cuda::CUDAGuard guard(a.device());
    auto da = torch::empty_like(a), db = torch::empty_like(b);
    if (a.numel()) {
        backward_kernel<<<blocks(a.numel()), 256, 0, at::cuda::getCurrentCUDAStream()>>>(
            grad.data_ptr<float>(), a.data_ptr<float>(), b.data_ptr<float>(),
            da.data_ptr<float>(), db.data_ptr<float>(), a.numel(), op);
        C10_CUDA_KERNEL_LAUNCH_CHECK();
    }
    return {da, db};
}
