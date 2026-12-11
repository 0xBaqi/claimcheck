"""Writes the sample variation list and two interim payment applications used
in tests and the demo. IPC 01 is honest; IPC 02 carries the kind of errors a
QS finds in practice. Run: python3 scripts/make_samples.py"""
import csv, os

HERE = os.path.join(os.path.dirname(__file__), '..', 'samples')
RATES = {}
for r in csv.reader(open(os.path.join(HERE, 'boq.csv'))):
    if len(r) > 5 and r[0] and r[0] != 'Item' and r[3]:
        RATES[r[0]] = (r[1], r[2], float(r[4].replace(',', '')))
RATES['V1'] = ('Construct additional soakaway pit 2.4m diameter', 'nr', 1850000.0)

def money(x):
    return f"{x:,.2f}"

def write_claim(name, title, lines, summary):
    path = os.path.join(HERE, name)
    with open(path, 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow([title, '', '', '', '', '', '', ''])
        w.writerow(['Contractor: Adeyemi & Sons Construction Ltd', '', '', '', '', '', '', ''])
        w.writerow(['Item', 'Description', 'Unit', 'Rate', 'Previous Qty', 'This Period Qty', 'Qty to Date', 'Amount to Date'])
        work = 0.0
        for item, prev, this, cum, rate, amount in lines:
            desc, unit, contract_rate = RATES.get(item, (None, None, None))
            if desc is None:
                desc, unit = 'Additional retaining wall to playground in reinforced concrete', 'm3'
            rate = rate if rate is not None else contract_rate
            cum = cum if cum is not None else round(prev + this, 3)
            amount = amount if amount is not None else round(cum * rate, 2)
            work += amount
            w.writerow([item, desc, unit, money(rate), prev, this, cum, money(amount)])
        w.writerow([])
        gross = work + summary['mos']
        w.writerow(['', 'Value of work executed to date', '', '', '', '', '', money(work)])
        w.writerow(['', 'Materials on site', '', '', '', '', '', money(summary['mos'])])
        w.writerow(['', 'Gross valuation', '', '', '', '', '', money(gross)])
        w.writerow(['', 'Less retention', '', '', '', '', '', money(summary['retention'](work))])
        advance = summary['advance'](gross)
        w.writerow(['', 'Less advance payment recovery', '', '', '', '', '', money(advance)])
        w.writerow(['', 'Less previous certificates', '', '', '', '', '', money(summary['previous'])])
        due = gross - summary['retention'](work) - advance - summary['previous']
        w.writerow(['', 'Amount due this certificate (excl. VAT)', '', '', '', '', '', money(round(due, 2))])
    return work, gross, due

ipc1 = [
    ('1A', 0, 1, None, None, None),
    ('1B', 0, 0.25, None, None, None),
    ('2A', 0, 850, None, None, None),
    ('2B', 0, 205, None, None, None),
    ('2C', 0, 12, None, None, None),
    ('2D', 0, 46.5, None, None, None),
    ('2E', 0, 4.1, None, None, None),
    ('2F', 0, 240, None, None, None),
    ('2G', 0, 120, None, None, None),
]
# Contractor's own IPC 01: retention 5% of work, advance recovery worked out
# the FIDIC way (25% of the certificate once value passes 10% of the contract).
w1, g1, d1 = write_claim('claim-ipc01.csv', 'INTERIM PAYMENT APPLICATION No. 01 - CLASSROOM BLOCK', ipc1, {
    'mos': 3500000.0,
    'retention': lambda work: round(work * 0.05, 2),
    'advance': lambda gross: round(gross * 0.25, 2),
    'previous': 0.0,
})
print('IPC01 work', w1, 'gross', g1, 'due', d1)

ipc2 = [
    ('1A', 1, 0, None, None, None),
    ('1B', 0.25, 0.25, None, None, None),
    ('2A', 850, 0, None, None, None),
    ('2B', 205, 5, None, None, None),
    ('2C', 12, 0, None, None, None),
    ('2D', 46.5, 5.5, None, None, None),          # 52 m3 against 48 in the BoQ
    ('2E', 4.1, 0.1, None, None, None),
    ('2F', 240, 0, None, None, None),
    ('2G', 125, 65, None, None, None),           # previous shown as 125; IPC 01 certified 120
    ('2H', 0, 60, None, 195000.0, None),         # rate 195,000 against 185,000
    ('2J', 0, 430, None, None, None),
    ('3A', 0, 20, None, None, 3900000.0),        # 20 x 190,000 = 3,800,000
    ('3X', 0, 18, None, 185000.0, None),         # not in the BoQ or any variation
    ('4A', 0, 600, None, None, None),
    ('7A', 0, 0.3, None, None, None),            # provisional sum
    ('V1', 0, 1, None, None, None),              # approved variation AI-03
]
w2, g2, d2 = write_claim('claim-ipc02.csv', 'INTERIM PAYMENT APPLICATION No. 02 - CLASSROOM BLOCK', ipc2, {
    'mos': 5200000.0,
    'retention': lambda work: round(work * 0.025, 2),    # 2.5% instead of 5%
    'advance': lambda gross: 7774625.0,                   # same as IPC 01: no new recovery
    'previous': round(d1, 2),                             # their own IPC 01 figure, not the certified one
})
print('IPC02 work', w2, 'gross', g2, 'due', d2)

with open(os.path.join(HERE, 'variations.csv'), 'w', newline='') as f:
    w = csv.writer(f)
    w.writerow(['Item', 'Description', 'Unit', 'Qty', 'Rate', 'Amount', 'Variation Ref'])
    w.writerow(['V1', RATES['V1'][0], 'nr', 1, money(1850000), money(1850000), 'AI-03'])
