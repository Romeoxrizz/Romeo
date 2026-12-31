#include <torch/extension.h>

torch::Tensor elementwise_forward(torch::Tensor a, torch::Tensor b, int64_t op);
std::vector<torch::Tensor> elementwise_backward(
    torch::Tensor grad, torch::Tensor a, torch::Tensor b, int64_t op);

PYBIND11_MODULE(TORCH_EXTENSION_NAME, m) {
    m.def("forward", &elementwise_forward);
    m.def("backward", &elementwise_backward);
}
