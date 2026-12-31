"""Optional PyTorch DDP example. Launch with torchrun, as documented in START_HERE."""
import os
import argparse


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    parser.add_argument("--epochs", type=int, default=20)
    args = parser.parse_args()
    if args.epochs < 1:
        raise ValueError("epochs must be positive")
    import torch
    import torch.distributed as dist
    from torch.nn.parallel import DistributedDataParallel
    from torch.utils.data import TensorDataset, DataLoader, DistributedSampler

    local_rank = int(os.environ["LOCAL_RANK"])
    if args.device == "cuda":
        torch.cuda.set_device(local_rank)
        device = torch.device("cuda", local_rank)
        backend = "nccl"
    else:
        device = torch.device("cpu")
        backend = "gloo"
    dist.init_process_group(backend=backend)
    try:
        torch.manual_seed(42)
        x = torch.arange(64, dtype=torch.float32).reshape(-1, 1) / 64
        dataset = TensorDataset(x, 2 * x + 1)
        sampler = DistributedSampler(dataset)
        loader = DataLoader(dataset, batch_size=8, sampler=sampler)
        model = torch.nn.Linear(1, 1).to(device)
        model = DistributedDataParallel(model, device_ids=[local_rank] if args.device == "cuda" else None)
        optimizer = torch.optim.SGD(model.parameters(), lr=0.1)
        for epoch in range(args.epochs):
            sampler.set_epoch(epoch)
            total = torch.zeros((), device=device)
            for features, labels in loader:
                optimizer.zero_grad()
                loss = torch.nn.functional.mse_loss(model(features.to(device)), labels.to(device))
                loss.backward()
                optimizer.step()
                total += loss.detach()
            dist.all_reduce(total)
            if dist.get_rank() == 0 and epoch == args.epochs - 1:
                print("Mean batch loss:", (total / (len(loader) * dist.get_world_size())).item())
    finally:
        dist.destroy_process_group()


if __name__ == "__main__":
    main()
