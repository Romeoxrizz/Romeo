"""Local-checkpoint causal language model training with DDP or FSDP."""
import argparse
from contextlib import nullcontext
import json
import os
import time
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, help="Local Hugging Face model directory")
    parser.add_argument("--tokens", required=True, help="NumPy int array shaped [examples, sequence]")
    parser.add_argument("--output", required=True, help="Distributed checkpoint directory")
    parser.add_argument("--strategy", choices=["ddp", "fsdp"], default="fsdp")
    parser.add_argument("--device", choices=["cuda", "cpu"], default="cuda")
    parser.add_argument("--precision", choices=["fp32", "bf16"], default="bf16")
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--accumulate", type=int, default=1)
    parser.add_argument("--steps", type=int, default=100)
    parser.add_argument("--save-every", type=int, default=25)
    parser.add_argument("--learning-rate", type=float, default=0.0001)
    parser.add_argument("--wrap-min-parameters", type=int, default=1_000_000)
    parser.add_argument("--random-init", action="store_true", help="Initialize from the local config")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if min(args.batch_size, args.accumulate, args.steps, args.save_every, args.wrap_min_parameters) < 1:
        parser.error("Batch size, accumulation, steps, save interval and wrap size must be positive")
    if args.learning_rate <= 0 or not Path(args.model).is_dir():
        parser.error("A local model directory and positive learning rate are required")
    if args.device == "cpu" and (args.strategy == "fsdp" or args.precision != "fp32"):
        parser.error("CPU verification requires --strategy ddp --precision fp32")

    import numpy as np
    import torch
    import torch.distributed as dist
    import torch.distributed.checkpoint as dcp
    from torch.distributed.checkpoint.state_dict import get_state_dict, set_state_dict
    from torch.nn.parallel import DistributedDataParallel as DDP
    from torch.utils.data import Dataset, DataLoader, DistributedSampler
    from transformers import AutoConfig, AutoModelForCausalLM

    local_rank = int(os.environ.get("LOCAL_RANK", "0"))
    rank = int(os.environ.get("RANK", "0"))
    world = int(os.environ.get("WORLD_SIZE", "1"))
    if args.device == "cuda":
        if not torch.cuda.is_available() or local_rank >= torch.cuda.device_count():
            parser.error("A CUDA device is required for each local process")
        torch.cuda.set_device(local_rank)
        if args.precision == "bf16" and not torch.cuda.is_bf16_supported():
            parser.error("This GPU does not support bf16; use --precision fp32")
        device = torch.device("cuda", local_rank)
    else:
        device = torch.device("cpu")
    dist.init_process_group("nccl" if args.device == "cuda" else "gloo")
    try:
        run_config = {"world_size": world, "strategy": args.strategy, "device": args.device,
                      "precision": args.precision, "batch_size": args.batch_size,
                      "accumulate": args.accumulate, "learning_rate": args.learning_rate,
                      "model": str(Path(args.model).resolve()), "tokens": str(Path(args.tokens).resolve()),
                      "random_init": args.random_init, "seed": 42}
        status = [None]
        if rank == 0:
            try:
                output = Path(args.output)
                manifest = output / "run_config.json"
                if args.resume:
                    if not manifest.is_file() or json.loads(manifest.read_text()) != run_config:
                        raise ValueError("Resume configuration differs from the saved run")
                else:
                    if output.exists() and any(output.iterdir()):
                        raise ValueError("Output directory must be empty for a new run")
                    output.mkdir(parents=True, exist_ok=True)
                    manifest.write_text(json.dumps(run_config, indent=2), encoding="utf-8")
            except (OSError, ValueError) as exc:
                status[0] = str(exc)
        dist.broadcast_object_list(status, src=0)
        if status[0]:
            raise ValueError(status[0])
        array = np.load(args.tokens, mmap_mode="r", allow_pickle=False)
        if array.ndim != 2 or array.shape[1] < 2 or array.dtype.kind not in "iu":
            raise ValueError("Token array must be a 2D integer array with sequence length >= 2")

        class TokenDataset(Dataset):
            def __len__(self):
                return len(array)
            def __getitem__(self, index):
                return torch.tensor(array[index].astype(np.int64), dtype=torch.long)

        dataset = TokenDataset()
        sampler = DistributedSampler(dataset, num_replicas=world, rank=rank, shuffle=True, seed=42, drop_last=True)
        loader_rng = torch.Generator().manual_seed(1234 + rank)
        loader = DataLoader(dataset, batch_size=args.batch_size, sampler=sampler, drop_last=True,
                            pin_memory=args.device == "cuda", generator=loader_rng)
        if len(loader) == 0:
            raise ValueError("Dataset is too small for the world size and batch size")

        torch.manual_seed(42)
        config = AutoConfig.from_pretrained(args.model, local_files_only=True)
        if args.strategy == "fsdp" and rank != 0:
            with torch.device("meta"):
                model = AutoModelForCausalLM.from_config(config)
        elif args.random_init:
            model = AutoModelForCausalLM.from_config(config)
        else:
            model = AutoModelForCausalLM.from_pretrained(args.model, config=config, local_files_only=True,
                                                        torch_dtype=torch.float32)

        if args.strategy == "fsdp":
            from functools import partial
            from torch.distributed.fsdp import FullyShardedDataParallel as FSDP, MixedPrecision, ShardingStrategy
            from torch.distributed.fsdp.wrap import size_based_auto_wrap_policy

            def materialize(module):
                if any(p.is_meta for p in module.parameters(recurse=False)) or any(
                        b.is_meta for b in module.buffers(recurse=False)):
                    module.to_empty(device=device, recurse=False)

            mixed = MixedPrecision(param_dtype=torch.bfloat16, reduce_dtype=torch.float32,
                                   buffer_dtype=torch.bfloat16) if args.precision == "bf16" else None
            model = FSDP(model, device_id=device, sync_module_states=True, use_orig_params=True,
                         param_init_fn=materialize, sharding_strategy=ShardingStrategy.FULL_SHARD,
                         mixed_precision=mixed,
                         auto_wrap_policy=partial(size_based_auto_wrap_policy,
                                                  min_num_params=args.wrap_min_parameters))
        else:
            model = model.to(device)
            model = DDP(model, device_ids=[local_rank] if args.device == "cuda" else None)

        optimizer = torch.optim.AdamW(model.parameters(), lr=args.learning_rate)
        torch.manual_seed(1000 + rank)
        step, epoch, cursor = 0, 0, 0
        if args.resume:
            ms, osd = get_state_dict(model, optimizer)
            cpu_rng = torch.get_rng_state()
            state = {"model": ms, "optimizer": osd, "position": torch.zeros(3, dtype=torch.int64),
                     "rng_cpu": torch.zeros((world, cpu_rng.numel()), dtype=torch.uint8)}
            if args.device == "cuda":
                state["rng_cuda"] = torch.zeros((world, torch.cuda.get_rng_state(device).numel()), dtype=torch.uint8)
            dcp.load(state, checkpoint_id=args.output)
            set_state_dict(model, optimizer, model_state_dict=state["model"], optim_state_dict=state["optimizer"])
            step, epoch, cursor = state["position"].tolist()
            torch.set_rng_state(state["rng_cpu"][rank])
            if args.device == "cuda":
                torch.cuda.set_rng_state(state["rng_cuda"][rank], device)

        def save(position):
            ms, osd = get_state_dict(model, optimizer)
            local_rng = {"cpu": torch.get_rng_state()}
            if args.device == "cuda":
                local_rng["cuda"] = torch.cuda.get_rng_state(device)
            all_rng = [None] * world
            dist.all_gather_object(all_rng, local_rng)
            state = {"model": ms, "optimizer": osd, "position": torch.tensor(position, dtype=torch.int64),
                     "rng_cpu": torch.stack([r["cpu"] for r in all_rng])}
            if args.device == "cuda":
                state["rng_cuda"] = torch.stack([r["cuda"] for r in all_rng])
            dcp.save(state, checkpoint_id=args.output)

        model.train()
        if args.device == "cuda":
            torch.cuda.reset_peak_memory_stats(device)
            torch.cuda.synchronize(device)
        dist.barrier()
        start = time.perf_counter()
        tokens_seen = 0
        last_loss = torch.zeros((), device=device)
        while step < args.steps:
            sampler.set_epoch(epoch)
            optimizer.zero_grad(set_to_none=True)
            for index, batch in enumerate(loader):
                if index < cursor:
                    continue
                window_start = cursor + ((index - cursor) // args.accumulate) * args.accumulate
                window = min(args.accumulate, len(loader) - window_start)
                sync = index + 1 == window_start + window
                with (nullcontext() if sync else model.no_sync()):
                    batch = batch.to(device, non_blocking=True)
                    with torch.autocast(device_type=device.type, dtype=torch.bfloat16,
                                        enabled=args.precision == "bf16"):
                        loss = model(input_ids=batch, labels=batch, use_cache=False).loss
                    (loss / window).backward()
                last_loss = loss.detach()
                tokens_seen += batch.numel() - batch.shape[0]
                if sync:
                    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0) if args.strategy == "ddp" else model.clip_grad_norm_(1.0)
                    optimizer.step()
                    optimizer.zero_grad(set_to_none=True)
                    step += 1
                    next_epoch, next_cursor = (epoch + 1, 0) if index + 1 == len(loader) else (epoch, index + 1)
                    if step % args.save_every == 0 or step == args.steps:
                        save([step, next_epoch, next_cursor])
                    if step >= args.steps:
                        break
            epoch += 1
            cursor = 0
        if args.device == "cuda":
            torch.cuda.synchronize(device)
        dist.barrier()
        elapsed = time.perf_counter() - start
        metrics = torch.tensor([tokens_seen, elapsed, float(last_loss)], dtype=torch.float64, device=device)
        count = metrics[0].clone()
        duration = metrics[1].clone()
        loss_sum = metrics[2].clone()
        dist.all_reduce(count)
        dist.all_reduce(duration, op=dist.ReduceOp.MAX)
        dist.all_reduce(loss_sum)
        peak = torch.tensor(torch.cuda.max_memory_allocated(device) if args.device == "cuda" else 0,
                            dtype=torch.int64, device=device)
        dist.all_reduce(peak, op=dist.ReduceOp.MAX)
        if rank == 0:
            print(json.dumps({"world_size": world, "strategy": args.strategy, "device": args.device,
                              "precision": args.precision, "step": step, "tokens_this_run": int(count.item()),
                              "elapsed_seconds": duration.item(), "tokens_per_second": count.item()/duration.item(),
                              "last_loss_mean": loss_sum.item()/world, "peak_rank_gpu_bytes": peak.item(),
                              "includes_checkpoint_time": True}, indent=2))
    finally:
        dist.destroy_process_group()


if __name__ == "__main__":
    main()
