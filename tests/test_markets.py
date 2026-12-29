"""Regression checks for the static market and report refresh."""

import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import market_data
import refresh_markets as markets


def html(content):
    return BeautifulSoup(content, "html.parser")


class Reports(unittest.TestCase):
    def test_ici_selects_latest_week_and_normalizes_millions(self):
        table = html("""
        <table><tr><th></th><th>11/11/2026</th><th>11/18/2026</th></tr>
        <tr><td>Domestic</td><td>1</td><td>38,230</td></tr>
        <tr><td>World</td><td>2</td><td>17,614</td></tr>
        <tr><td>Bond</td><td>3</td><td>−5,115</td></tr>
        <tr><td>Commodity</td><td>4</td><td>289</td></tr></table>
        """)
        report = markets.parse_ici(table)
        self.assertEqual(report["period"], "2026-11-18")
        self.assertEqual(report["values"],
                         {"domestic": 38.23, "world": 17.614, "bond": -5.115, "commodity": .289})

    def test_treasury_reports_month_and_signed_net_sales(self):
        page = html("""
        <p>Treasury International Capital (TIC) data for September 2026.</p>
        <p>Foreign residents decreased their holdings of long-term U.S. securities in
        September; their net sales were $3.5 billion.</p>
        <p>U.S. residents increased their holdings of long-term foreign securities,
        with net purchases of $31.4 billion.</p>
        """)
        report = markets.parse_treasury(page, markets.TREASURY)
        self.assertEqual(report["period"], "2026-09")
        self.assertEqual(report["values"], {"foreignBuyingUs": -3.5, "usBuyingForeign": 31.4})

    def test_gold_uses_global_flows_and_keeps_aum_separate(self):
        page = html("""
        <h1>Gold ETF Flows: October 2026</h1>
        <p>European funds added US$1bn. Global physically-backed gold ETFs
        attracted US$2.7bn in October. Their AUM fell 6% to US$542bn.</p>
        """)
        report = markets.parse_gold(page, markets.GOLD)
        self.assertEqual(report["period"], "2026-10")
        self.assertEqual(report["values"], {"netFlow": 2.7, "aumChange": -6})

    def test_treasury_monthly_archive_fallback(self):
        archive = html("""
        <p><strong>Previous releases:</strong>
        <a href="https://example.com/">1/1/2027</a>
        <a href="/news/press-releases/sb0712">12/15/2026</a></p>""")
        with patch.object(markets, "fetch", side_effect=[html(""), html(""), archive, html("release")]), \
             patch.object(markets, "parse_treasury", return_value={"period": "2026-10"}) as parse:
            self.assertEqual(markets.latest_treasury()["period"], "2026-10")
            self.assertEqual(parse.call_args.args[1], markets.TREASURY + "sb0712/")

    def test_gold_qualified_outflow_with_footnote(self):
        page = html("""
        <h1>Gold ETF Flows: November 2026</h1>
        <p>Global physically-backed gold ETFs<sup>1</sup> saw modest outflows of
        US$1.6bn. Their AUM fell 7% to US$502bn.</p>""")
        self.assertEqual(markets.parse_gold(page, markets.GOLD)["values"],
                         {"netFlow": -1.6, "aumChange": -7})

    def test_us_money_is_not_projected_past_the_latest_observation(self):
        values = market_data.interp_monthly({"2026-09-01": 100, "2026-10-01": 110},
                                             ["2026-09-30", "2026-10-15", "2026-11-30"])
        self.assertEqual(values, [105, 110, 110])

    def test_zero_pool_cannot_replace_valid_data(self):
        seed = markets.read_json(ROOT / "site/markets/data/snapshot.json")
        seed["pools"][0]["sizes"][0] = 0
        with self.assertRaises(ValueError):
            markets.validate_market(seed, {})

    def test_failed_report_does_not_block_another_source(self):
        now = datetime(2026, 11, 27, tzinfo=timezone.utc)
        gold = {"period": "2026-10", "url": markets.GOLD, "values": {"netFlow": 2.7}}
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "reports.json"
            seed = markets.read_json(ROOT / "site/markets/data/reports.json")
            markets.write_json(path, seed)
            with patch.object(markets, "fetch", side_effect=requests.HTTPError("403")), \
                 patch.object(markets, "latest_treasury", return_value=seed["treasury"]), \
                 patch.object(markets, "latest_gold", return_value=gold):
                markets.refresh_reports(Path(temp), now, force=True)
            refreshed = markets.read_json(path)
        self.assertEqual(refreshed["ici"], seed["ici"])
        self.assertEqual(refreshed["gold"], gold)
        self.assertEqual(refreshed["failed"], ["ici"])

    def test_partial_market_response_preserves_existing_snapshot(self):
        now = datetime(2026, 11, 27, tzinfo=timezone.utc)
        seed = markets.read_json(ROOT / "site/markets/data/snapshot.json")
        markets.validate_market(seed, {})
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "snapshot.json"
            markets.write_json(path, seed)
            with patch.object(markets, "build", return_value={**seed, "pools": []}):
                markets.refresh_snapshot(Path(temp), now, force=True)
            self.assertEqual(json.loads(path.read_text()), seed)


if __name__ == "__main__":
    unittest.main()
