"""Train a tiny experimental causal transformer on a local text file."""
import argparse
from pathlib import Path
from romeo_lang.torch_training import train
from romeo_lang.language_model import make_transformer, next_token_batches, language_model_loss, generate


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("text_file")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--epochs", type=int, default=3)
    args = parser.parse_args()
    import torch
    text = Path(args.text_file).read_text(encoding="utf-8")
    batches = list(next_token_batches(text, 32, 8))
    if not batches:
        raise ValueError("Training text must contain at least 32 UTF-8 bytes")
    model = make_transformer(context=32)
    history = train(model, batches, language_model_loss,
                    lambda params: torch.optim.AdamW(params, lr=0.001),
                    epochs=args.epochs, device=args.device)
    print("Loss:", history)
    print("Sample:", generate(model, text[:8], device=args.device))


if __name__ == "__main__":
    main()
