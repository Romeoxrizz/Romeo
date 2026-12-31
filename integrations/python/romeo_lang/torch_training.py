"""Optional PyTorch training helpers for data produced by Romeo programs."""
import importlib


def _torch():
    try:
        return importlib.import_module("torch")
    except ImportError as exc:
        raise RuntimeError("Install PyTorch for your platform to use training") from exc


def training_device(device="cuda"):
    """Resolve an explicit training device and report unavailable accelerators."""
    torch = _torch()
    resolved = torch.device(device)
    if resolved.type == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA is unavailable in this PyTorch installation")
    if resolved.type == "mps" and not torch.backends.mps.is_available():
        raise RuntimeError("MPS is unavailable in this PyTorch installation")
    if resolved.type not in ("cpu", "cuda", "mps"):
        raise ValueError("Supported devices are cpu, cuda and mps")
    return resolved


def train(model, batches, loss_fn, optimizer_factory, *, epochs=1, device="cuda"):
    """Train a torch module on reusable (input, target) batches.

    optimizer_factory receives model.parameters(). Returns per-epoch mean loss.
    The model is moved to the selected device in place.
    """
    if epochs < 1:
        raise ValueError("epochs must be positive")
    torch = _torch()
    target_device = training_device(device)
    model.to(target_device)
    model.train()
    optimizer = optimizer_factory(model.parameters())
    # Materialize once so generators can be used for multiple epochs.
    batches = list(batches)
    if not batches:
        raise ValueError("at least one batch is required")
    history = []
    for _ in range(epochs):
        total = 0.0
        for inputs, targets in batches:
            inputs = torch.as_tensor(inputs, device=target_device)
            targets = torch.as_tensor(targets, device=target_device)
            optimizer.zero_grad()
            loss = loss_fn(model(inputs), targets)
            loss.backward()
            optimizer.step()
            total += loss.detach().item()
        history.append(total / len(batches))
    return history


def predict(model, inputs, *, device="cuda"):
    """Run inference and return a CPU tensor."""
    torch = _torch()
    target_device = training_device(device)
    model.to(target_device)
    model.eval()
    with torch.no_grad():
        return model(torch.as_tensor(inputs, device=target_device)).cpu()
