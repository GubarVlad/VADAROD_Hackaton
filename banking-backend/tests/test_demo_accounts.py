import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from demo_accounts import ensure_demo_accounts

class DemoAccountsTest(unittest.TestCase):
    def test_isolation_and_restart_preserves_balance(self):
        fixture = Path(__file__).resolve().parents[1] / 'groq-fixtures.sqlite'
        with tempfile.TemporaryDirectory() as temp:
            runtime = Path(temp) / 'runtime.sqlite'
            with sqlite3.connect(fixture) as src, sqlite3.connect(runtime) as dst:
                src.backup(dst)
            ensure_demo_accounts(runtime, fixture)
            with sqlite3.connect(runtime) as db:
                rows = db.execute('SELECT client,number,balance FROM accounts WHERE client BETWEEN 9001 AND 9004 ORDER BY client').fetchall()
                self.assertEqual([r[2] for r in rows], [210000,180000,95000,40000])
                self.assertEqual(len({r[1] for r in rows}), 4)
                for client,account,_ in rows:
                    documents=db.execute('SELECT payload FROM documents WHERE client=?',(client,)).fetchall()
                    self.assertTrue(documents)
                    for (raw,) in documents:
                        fields={a['enumName']:a['value'] for a in json.loads(raw)['attributes']}
                        self.assertEqual(fields['COMMON_COLUMNS_CUSTOMER_ACCOUNT'],account)
                db.execute('UPDATE accounts SET balance=12345 WHERE client=9001')
            ensure_demo_accounts(runtime, fixture)
            with sqlite3.connect(runtime) as db:
                self.assertEqual(db.execute('SELECT balance FROM accounts WHERE client=9001').fetchone()[0],12345)
                self.assertEqual(db.execute('SELECT balance FROM accounts WHERE client=9002').fetchone()[0],180000)

if __name__ == '__main__':
    unittest.main()
