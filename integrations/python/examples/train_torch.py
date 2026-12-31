"""Train a linear model on features computed by Romeo.

Install PyTorch separately, then run with --device cuda, mps or cpu.
"""
import argparse
from romeo_lang import Session
from romeo_lang.torch_training import train, predict, training_device

SOURCE = """
fn feature(x: f64) -> f64 { x * 2.0 }
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--device", default="cuda")
    args = parser.parse_args()
    training_device(args.device)
    import torch
    with Session(SOURCE) as session:
        features = session.call_many("feature", [[float(i)] for i in range(8)])
    x = [[float(v)] for v in features]
    y = [[3.0 * v + 1.0] for v in features]
    model = torch.nn.Linear(1, 1)
    history = train(model, [(torch.tensor(x), torch.tensor(y))], torch.nn.MSELoss(),
                    lambda params: torch.optim.SGD(params, lr=0.01),
                    epochs=200, device=args.device)
    print("Final loss:", history[-1])
    print("Prediction:", predict(model, torch.tensor([[4.0]]), device=args.device).tolist())


if __name__ == "__main__":
    main()
