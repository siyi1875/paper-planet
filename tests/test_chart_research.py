"""Test changes independently of the market feed and the page renderer."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
from atlas_pages import m2_rows
from chart_research import bitcoin_research, m2_research, pearson


class ResearchTests(unittest.TestCase):
    def test_effects(self):
        before = dict(us=10, eu=10, cn=40, jp=1000, eur=1, cny=4, jpy=100)
        after = dict(us=11, eu=12, cn=44, jp=900, eur=.75, cny=5, jpy=90)
        hist = {k: {'2025-12': v, '2026-01': after[k]} for k, v in before.items()}
        html, table = m2_research(hist, m2_rows(hist))
        self.assertEqual(table[1], ['2026-01', -1200, 3000, -4200, 1000, -1000, -1200, 0])
        self.assertIn('In yuan, its M2 rose 10.00%',html)
        self.assertIn('−$1,200.0B',html)
        self.assertEqual(m2_research(hist,[['2025-11'],['2026-01']]),('',[]))

    def test_direction_and_gap(self):
        rows = [['2025-12',100,100], ['2026-01',110,120], ['2026-02',120,100],
                ['2026-03',100,120], ['2026-04',90,110], ['2026-05',90,120], ['2026-07',120,150]]
        html, table = bitcoin_research(rows)
        self.assertIn('2 of 5 months',html)
        self.assertIn('Through May 2026',html)
        self.assertEqual([r[-1] for r in table[1:]], ['Both rose','M2 rose, Bitcoin fell',
                         'M2 fell, Bitcoin rose','Both fell','At least one unchanged'])
        self.assertEqual(table[1][1:3],[10,20])

    def test_correlation(self):
        self.assertAlmostEqual(pearson([(1,3),(2,5),(3,7)]),1)
        self.assertAlmostEqual(pearson([(1,7),(2,5),(3,3)]),-1)
        self.assertAlmostEqual(pearson([(-1,1),(0,0),(1,1)]),0)
        self.assertIsNone(pearson([(0,1),(0,2)]))
        rows = [[f'{2022+i//12}-{i%12+1:02}', 10+i, 100+i] for i in range(40)]
        html, _ = bitcoin_research(rows)
        self.assertIn('36 months',html)
        html, _ = bitcoin_research(rows[:20]+rows[21:])
        self.assertNotIn('36 months',html)
        self.assertIn('12 months',html)


if __name__ == '__main__':
    unittest.main()
