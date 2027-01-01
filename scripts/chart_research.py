"""Static research panels and matching CSVs for the two monthly comparison charts."""
from math import sqrt
from collections import Counter

from market_notes import ECONOMIES, PAGES, pretty, previous


def panel(date, title, finding, metrics, chart, entries, method):
    # The values and text also work without scripts or chart interaction.
    figures = ''.join(f'<div><dt>{label}</dt><dd>{value}</dd></div>' for label, value in metrics)
    bars = []
    scale = max(abs(v) for _, v, _ in entries) or 1
    for label, value, display in entries:
        style = 'down' if value < 0 else 'up'
        bars.append(f'<li><span>{label}</span><b>{display}</b>'
                    f'<i aria-hidden="true" class="{style}" style="--width:{100*abs(value)/scale:.2f}%"></i></li>')
    return f"""<section class="research" aria-labelledby="research-title">
    <div class="byline">Paper Planet research · {date}</div>
    <div class="study">
      <div><h2 id="research-title">{title}</h2><p>{finding}</p><dl>{figures}</dl></div>
      <div><h3>{chart}</h3><ul>{''.join(bars)}</ul></div>
    </div>
    <details><summary>How we calculated this</summary><p>{method}</p>
      <a href="analysis.csv" download>Download monthly calculations (CSV) ↓</a>
    </details></section>"""


def billions(t):
    n = round(t * 1000, 1)
    return ('+' if n > 0 else '−' if n < 0 else '') + f'${abs(n):,.1f}B'


def effect(value):
    if not round(value*1000, 1):
        return 'barely changed the total'
    amount = billions(abs(value)).lstrip('+')
    return ('added ' if value > 0 else 'subtracted ') + amount


def m2_research(hist, rows):
    names = [economy[3] for economy in ECONOMIES.values()]
    csv = [['Month', 'Change (USD B)', 'Local M2 effect (USD B)', 'FX effect (USD B)',
            *[name+' change (USD B)' for name in names]]]
    for old, new in zip(rows, rows[1:]):
        m, prior = new[0], old[0]
        if previous(m, 1) != prior:
            continue
        # Price the new balances at last month's rates. Assign the interaction to FX.
        fixed = (hist['us'][m] + hist['eu'][m]*hist['eur'][prior]
                 + hist['cn'][m]/hist['cny'][prior] + hist['jp'][m]/hist['jpy'][prior])
        change, local, fx = new[1]-old[1], fixed-old[1], new[1]-fixed
        deltas = [a-b for a, b in zip(new[2:], old[2:])]
        csv.append([m, *[round(v*1000, 3) for v in (change, local, fx, *deltas)]])
    if len(csv) == 1 or csv[-1][0] != rows[-1][0]:
        return '', []
    largest = max(range(4), key=lambda i: abs(deltas[i]))
    key = list(ECONOMIES)[largest]
    region = ('the ' if key in ('us','eu') else '') + f'<a href="/markets/{PAGES[key]}/">{names[largest]}</a>'
    finding = (f'At {pretty(prior)} exchange rates, changes in local money supply {effect(local)}. '
               f'Currency movements {effect(fx)}.')
    if round(deltas[largest]*1000, 1):
        own = hist[key][m] / hist[key][prior] - 1
        finding += f' The largest dollar change came from {region} ({billions(deltas[largest])}).'
        if own*deltas[largest] < 0 and round(own*100, 2):
            direction = 'rose' if own > 0 else 'fell'
            finding += f' In {ECONOMIES[key][2]}, its M2 {direction} {abs(own):.2%}.'
    metrics = [('Local M2', billions(local)), ('Currency effect', billions(fx)), ('Net change', billions(change))]
    entries = [(name,v,billions(v)) for name,v in zip(names,deltas)]
    method = ('We convert this month’s balances at last month’s exchange rates and subtract last month’s '
              'dollar total to isolate local growth. Revaluing the same balances at this month’s rates gives '
              'the currency effect. The bars show the size of each economy’s change including currencies. '
              'Amounts are in billions of US dollars. Rounding can affect totals. We skip missing months.')
    return panel(pretty(m), 'What drove the change in Global M2?', finding, metrics,
                 'Monthly change by economy', entries, method), csv


def pearson(pairs):
    if len(pairs) < 2:
        return None
    x, y = zip(*pairs)
    a, b = sum(x)/len(x), sum(y)/len(y)
    scale = sqrt(sum((v-a)**2 for v in x)*sum((v-b)**2 for v in y))
    if not scale or min(x) == max(x) or min(y) == max(y):
        return None
    return sum((u-a)*(v-b) for u,v in pairs)/scale


def bitcoin_research(rows):
    csv = [['Month', 'M2 change (%)', 'Bitcoin change (%)', 'Direction']]
    pairs = []
    counts = Counter()
    labels = ['Both rose', 'Both fell', 'M2 rose, Bitcoin fell', 'M2 fell, Bitcoin rose', 'At least one unchanged']
    for (prior, a, b), (m, x, y) in zip(rows, rows[1:]):
        if previous(m, 1) != prior:
            continue
        dx, dy = 100*(x/a-1), 100*(y/b-1)
        if not dx or not dy:
            outcome = 4
        elif dx*dy > 0:
            outcome = 0 if dx > 0 else 1
        else:
            outcome = 2 if dx > 0 else 3
        counts[outcome] += 1
        pairs.append((dx, dy))
        csv.append([m, round(dx, 8), round(dy, 8), labels[outcome]])
    n = len(pairs)
    if n < 2:
        return '', []
    same, opposite = counts[0]+counts[1], counts[2]+counts[3]
    start, end = previous(csv[1][0], 1), csv[-1][0]
    finding = (f'From {pretty(start)} to {pretty(end)}, Bitcoin and four-economy M2 moved in the same '
               f'direction in <strong>{same} of {n} months</strong> ({same/n:.1%}). '
               f'They moved in opposite directions in {opposite} months.')
    if counts[4]:
        finding += f' At least one was unchanged in {counts[4]}.'
    metrics = []
    for size, label in [(12,'12 months'),(36,'36 months'),(n,'Full period')]:
        # A trailing window must cover every calendar month. Full period uses all valid pairs.
        if label != 'Full period' and (n < size or csv[-size][0] != previous(end,size-1)):
            continue
        r = pearson(pairs[-size:])
        metrics.append((label, f'{r:+.2f}' if r is not None else 'N/A'))
    entries = [(label,counts[i],counts[i]) for i,label in enumerate(labels) if i != 4 or counts[i]]
    method = ('We compare consecutive calendar months using the unrounded percentage changes in the '
              'published M2 and Bitcoin series in US dollars. We skip gaps. If one or both are unchanged, the month counts in '
              'the total only. Pearson correlation ranges from −1 to +1. Positive values indicate that '
              'changes tend to move together, negative values indicate the opposite. Each window ends '
              'in the final month shown here. A constant series has no defined correlation. '
              'M2 is released after its observation month, so this comparison cannot test a trading signal.')
    finding += ' Correlation measures how closely the monthly percentage changes tracked each other, including the size of each move.'
    return panel('Through '+pretty(end), 'How often do Bitcoin and Global M2 move together?', finding,
                 metrics, 'Number of months by direction', entries, method), csv
