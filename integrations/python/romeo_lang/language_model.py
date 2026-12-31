"""Small optional PyTorch causal language model for experiments."""
from .torch_training import _torch, training_device

BOS = 256
EOS = 257
VOCAB_SIZE = 258


def encode(text, *, boundaries=True):
    tokens = list(text.encode("utf-8"))
    return [BOS, *tokens, EOS] if boundaries else tokens


def decode(tokens):
    return bytes(int(t) for t in tokens if 0 <= int(t) < 256).decode("utf-8", errors="replace")


def next_token_batches(text, context, batch_size):
    """Yield non-overlapping next-token training batches as Python lists."""
    if context < 1 or batch_size < 1:
        raise ValueError("context and batch_size must be positive")
    tokens = encode(text)
    rows = [tokens[i:i + context + 1] for i in range(0, len(tokens) - context, context)]
    for i in range(0, len(rows), batch_size):
        group = rows[i:i + batch_size]
        yield ([row[:-1] for row in group], [row[1:] for row in group])


def make_transformer(*, context=64, width=64, heads=4, layers=2):
    if min(context, width, heads, layers) < 1 or width % heads:
        raise ValueError("positive dimensions and width divisible by heads are required")
    torch = _torch()
    nn = torch.nn

    class CausalTransformer(nn.Module):
        def __init__(self):
            super().__init__()
            self.context = context
            self.tokens = nn.Embedding(VOCAB_SIZE, width)
            self.positions = nn.Embedding(context, width)
            layer = nn.TransformerEncoderLayer(width, heads, width * 4, batch_first=True)
            self.blocks = nn.TransformerEncoder(layer, layers, enable_nested_tensor=False)
            self.norm = nn.LayerNorm(width)
            self.output = nn.Linear(width, VOCAB_SIZE)

        def forward(self, tokens):
            n = tokens.shape[1]
            if n > self.context:
                raise ValueError("sequence exceeds context length")
            positions = torch.arange(n, device=tokens.device)
            mask = torch.triu(torch.ones(n, n, dtype=torch.bool, device=tokens.device), diagonal=1)
            hidden = self.tokens(tokens) + self.positions(positions)
            return self.output(self.norm(self.blocks(hidden, mask=mask)))

    return CausalTransformer()


def language_model_loss(logits, targets):
    torch = _torch()
    return torch.nn.functional.cross_entropy(logits.reshape(-1, VOCAB_SIZE), targets.reshape(-1))


def generate(model, prompt, *, max_new_tokens=32, device="cpu"):
    torch = _torch()
    target_device = training_device(device)
    model.to(target_device).eval()
    tokens = [BOS, *encode(prompt, boundaries=False)]
    with torch.no_grad():
        for _ in range(max_new_tokens):
            x = torch.tensor([tokens[-model.context:]], dtype=torch.long, device=target_device)
            token = int(model(x)[0, -1].argmax().item())
            tokens.append(token)
            if token == EOS:
                break
    return decode(tokens)
