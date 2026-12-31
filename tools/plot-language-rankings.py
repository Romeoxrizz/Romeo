#!/usr/bin/env python3
"""Render existing Romeo language benchmark medians as a dependency-free SVG."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FAIR = ROOT / 'benchmarks/romeo-fair-1.0.0-linux-x64-six-runtime-2026-12-31.json'
PRIME = ROOT / 'benchmarks/romeo-language-comparison-2.10.0.json'
OUT = ROOT / 'benchmarks/language-rankings.svg'

fair = json.loads(FAIR.read_text())
prime = json.loads(PRIME.read_text())
names = {
    'romeo_wasm': 'Romeo / Wasm', 'javascript_node': 'JavaScript / Node',
    'python': 'Python', 'c': 'C', 'rust': 'Rust', 'go': 'Go',
}
workloads = [(r['name'], r['mediansMs']) for r in fair['results']]
runtimes = list(names)
ranks = {}
for workload, values in workloads:
    ranks[workload] = {language: rank for rank, (language, _) in enumerate(
        sorted(values.items(), key=lambda item: item[1]), 1)}
avg_rank = {language: sum(ranks[w][language] for w, _ in workloads) / len(workloads)
            for language in runtimes}
runtimes.sort(key=lambda language: (avg_rank[language], names[language]))

prime_rows = sorted(prime['results'], key=lambda row: row['median_ms'])
palette = ['#bbf7d0', '#d9f99d', '#fef08a', '#fed7aa', '#fecdd3', '#e2e8f0']
W, H = 1240, 1010
parts = [f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">
<rect width="100%" height="100%" fill="#f8fafc"/>
<style>
 text {{ font-family: Inter, ui-sans-serif, system-ui, sans-serif; fill: #0f172a }}
 .muted {{ fill: #64748b }} .small {{ font-size: 13px }} .label {{ font-size: 15px }}
 .title {{ font-size: 28px; font-weight: 750 }} .heading {{ font-size: 19px; font-weight: 700 }}
 .rank {{ font-size: 14px; font-weight: 750 }} .value {{ font-size: 13px; font-weight: 600 }}
</style>
<text x="48" y="55" class="title">Programming language benchmark rankings</text>
<text x="48" y="82" class="label muted">Ranked only on measured runtime medians. Lower milliseconds = faster.</text>
<rect x="40" y="108" width="1160" height="492" rx="18" fill="#ffffff" stroke="#dbe3ee"/>
<text x="68" y="150" class="heading">A · Fair numeric workloads · 6 implementations</text>
<text x="68" y="174" class="small muted">Same machine, algorithms, iteration counts, output checks, 4 warmups and 15 samples per runtime.</text>
''']

label_x, col_x, col_w, row_y, row_h = 80, 300, 280, 220, 52
for j, (workload, _) in enumerate(workloads):
    x = col_x + j * col_w
    parts.append(f'<text x="{x + 110}" y="207" text-anchor="middle" class="label" font-weight="700">{workload.upper()}</text>')
for i, language in enumerate(runtimes):
    y = row_y + i * row_h
    parts.append(f'<text x="{label_x}" y="{y + 23}" class="label">{names[language]}</text>')
    for j, (workload, values) in enumerate(workloads):
        x = col_x + j * col_w
        rank = ranks[workload][language]
        value = values[language]
        max_log = max(math.log10(v) for v in values.values())
        min_log = min(math.log10(v) for v in values.values())
        scale = (math.log10(value) - min_log) / max(1e-9, max_log - min_log)
        bar_width = 138 * scale
        fill = palette[min(rank - 1, len(palette) - 1)]
        parts.append(f'<rect x="{x}" y="{y}" width="240" height="38" rx="8" fill="#f1f5f9"/>')
        parts.append(f'<rect x="{x}" y="{y}" width="240" height="38" rx="8" fill="{fill}" opacity=".68"/>')
        parts.append(f'<rect x="{x + 48}" y="{y + 28}" width="{bar_width:.1f}" height="4" rx="2" fill="#334155" opacity=".45"/>')
        parts.append(f'<text x="{x + 12}" y="{y + 24}" class="rank">#{rank}</text>')
        parts.append(f'<text x="{x + 230}" y="{y + 24}" text-anchor="end" class="value">{value:.3f} ms</text>')

parts.append('''<text x="68" y="552" class="small muted">Average rank across these 3 workloads (lower is better):</text>''')
parts.append('<text x="475" y="552" class="small" font-weight="700">' + '  ·  '.join(
    f'{names[lang]} {avg_rank[lang]:.2f}' for lang in runtimes[:4]) + '</text>')
parts.append('<text x="475" y="574" class="small" font-weight="700">' + '  ·  '.join(
    f'{names[lang]} {avg_rank[lang]:.2f}' for lang in runtimes[4:]) + '</text>')

parts.append('''<rect x="40" y="626" width="1160" height="330" rx="18" fill="#ffffff" stroke="#dbe3ee"/>
<text x="68" y="668" class="heading">B · Prime counting · separate older comparison · 9 implementations</text>
<text x="68" y="692" class="small muted">Count primes up to 50,000 by trial division · 5 timed samples · Romeo 2.10.0</text>
<text x="95" y="722" class="small muted">Implementation</text><text x="635" y="722" class="small muted">Median runtime (log scale)</text>
''')
min_ms = min(r['median_ms'] for r in prime_rows)
max_ms = max(r['median_ms'] for r in prime_rows)
prime_y, prime_h = 742, 23
for rank, row in enumerate(prime_rows, 1):
    y = prime_y + (rank - 1) * prime_h
    value = row['median_ms']
    width = 350 * (math.log10(value) - math.log10(min_ms)) / (math.log10(max_ms) - math.log10(min_ms))
    width = max(width, 5)
    clock_note = ' †' if row.get('clock') != 'wall' else ''
    parts.append(f'<text x="95" y="{y + 16}" class="small">#{rank}  {row["language"]}{clock_note}</text>')
    parts.append(f'<rect x="635" y="{y + 2}" width="350" height="15" rx="5" fill="#e2e8f0"/>')
    parts.append(f'<rect x="635" y="{y + 2}" width="{width:.1f}" height="15" rx="5" fill="{palette[min(rank - 1, len(palette) - 1)]}" stroke="#cbd5e1"/>')
    parts.append(f'<text x="1000" y="{y + 15}" class="small" font-weight="650">{value:.3f} ms</text>')

parts.append('''<text x="48" y="986" class="small muted">† Lua uses CPU time; others use wall time, so its placement is not directly comparable. These results do not measure memory, safety, compile time, binary size, libraries, or developer productivity.</text>
<text x="48" y="1005" class="small muted">Sources: benchmarks/romeo-fair-1.0.0-linux-x64-six-runtime-2026-12-31.json and benchmarks/romeo-language-comparison-2.10.0.json</text>
</svg>''')
OUT.write_text('\n'.join(parts), encoding='utf-8')
print(OUT)
