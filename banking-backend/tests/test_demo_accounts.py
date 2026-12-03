import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from demo_accounts import ensure_demo_accounts
from demo_restore import restore

class DemoAccountsTest(unittest.TestCase):
    def test_expanded_directories_are_copied_without_sharing_accounts_or_history(self):
        root=Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as temp:
            runtime=Path(temp)/'runtime.sqlite'
            with sqlite3.connect(root/'groq-fixtures.sqlite') as src,sqlite3.connect(runtime) as dst:src.backup(dst)
            ensure_demo_accounts(runtime,root/'groq-fixtures.sqlite')
            restore(runtime,root/'fixtures.sqlite')
            with sqlite3.connect(runtime) as c:
                before_accounts=c.execute('SELECT * FROM accounts WHERE client BETWEEN 9001 AND 9004 ORDER BY client,number').fetchall()
                before_docs=c.execute('SELECT * FROM documents WHERE client BETWEEN 9001 AND 9004 ORDER BY client,id').fetchall()
                for cid in range(9001,9005):
                    rows=c.execute('SELECT id,payload FROM counterparties WHERE client=?',(cid,)).fetchall()
                    self.assertEqual(len(rows),17)
                    self.assertEqual(sum(k.startswith('FIXTURE-') for k,_ in rows),15)
                    self.assertEqual(len({(json.loads(raw).get('unp'),json.loads(raw).get('account')) for _,raw in rows}),17)
                # Editing a copied entry on one device must not affect another.
                key,raw=c.execute("SELECT id,payload FROM counterparties WHERE client=9001 AND id LIKE 'FIXTURE-%' ORDER BY id LIMIT 1").fetchone()
                changed=json.loads(raw);changed['name']='Изменено только на телефоне 1'
                c.execute('UPDATE counterparties SET payload=? WHERE client=9001 AND id=?',(json.dumps(changed),key))
                self.assertEqual(json.loads(c.execute('SELECT payload FROM counterparties WHERE client=9002 AND id=?',(key,)).fetchone()[0])['name'],json.loads(raw)['name'])
            restore(runtime,root/'fixtures.sqlite')
            with sqlite3.connect(runtime) as c:
                self.assertEqual(before_accounts,c.execute('SELECT * FROM accounts WHERE client BETWEEN 9001 AND 9004 ORDER BY client,number').fetchall())
                self.assertEqual(before_docs,c.execute('SELECT * FROM documents WHERE client BETWEEN 9001 AND 9004 ORDER BY client,id').fetchall())
                self.assertEqual(c.execute('SELECT count(*) FROM counterparties WHERE client BETWEEN 9001 AND 9004').fetchone()[0],68)
                self.assertEqual(json.loads(c.execute('SELECT payload FROM counterparties WHERE client=9001 AND id=?',(key,)).fetchone()[0])['name'],changed['name'])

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
