"""Idempotent restoration of hackathon fixtures and synthetic currency accounts."""
import json
import sqlite3
from pathlib import Path
from demo_accounts import decode

def demo_iban(number):
    bban = 'DEMO' + f'{number:020d}'
    digits = ''.join(str(ord(x)-55) if x.isalpha() else x for x in bban+'BY00')
    return 'BY' + f'{98-int(digits)%97:02d}' + bban

def copy_fixture_counterparties(target, source):
    """Copy the directory only; never share account rows, documents or balances."""
    def identity(cp):
        return (str(cp.get('unp','')).strip(), ''.join(str(cp.get('account','')).split()).upper())
    originals=[(cid,key,decode(json.loads(raw))) for cid,key,raw in source.execute(
        'SELECT client,id,payload FROM counterparties ORDER BY client,id')]
    for client in range(9001,9005):
        if not target.execute('SELECT 1 FROM clients WHERE id=?',(client,)).fetchone():
            continue
        existing={identity(json.loads(raw)) for (raw,) in target.execute('SELECT payload FROM counterparties WHERE client=?',(client,))}
        for owner,key,cp in originals:
            if identity(cp) in existing:
                continue
            copied=dict(cp)
            copied['counterparty_id']=f'FIXTURE-{owner}-{key}'
            target.execute('INSERT OR IGNORE INTO counterparties(client,id,payload) VALUES(?,?,?)',
                           (client,copied['counterparty_id'],json.dumps(copied,ensure_ascii=False)))
            existing.add(identity(cp))

def restore(database, fixture):
    with sqlite3.connect(database) as c, sqlite3.connect(fixture) as src:
        backup=Path(str(database)+'.before-accounts-fix')
        if not backup.exists():
            with sqlite3.connect(backup) as out: c.backup(out)
        c.execute('CREATE TABLE IF NOT EXISTS account_currencies(client INTEGER,number TEXT,currency TEXT NOT NULL,PRIMARY KEY(client,number))')
        # Keep all balances, sessions, approvals and audit links when correcting IBANs.
        replacements={f'BY00DEMO{s:018d}':demo_iban(s) for s in range(1,5)}
        # Correct only these known, malformed synthetic fixture identifiers.
        # Never truncate arbitrary requisites supplied by a user or a document.
        replacements.update({f'BY87DEMO{n:022d}':demo_iban(n) for n in (301,302)})
        replacements['BY44DEMO'+f'{127:022d}']=demo_iban(127)
        tables={r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if {'approvals','payment_sms','draft_safety'} <= tables:
            for old in replacements:
                affected=[r[0] for r in c.execute('SELECT public_id FROM approvals WHERE instr(snapshot,?)>0 AND decision IS NULL',(old,))]
                for draft in affected:
                    c.execute('DELETE FROM payment_sms WHERE draft=?',(draft,))
                    c.execute('UPDATE draft_safety SET reviewed=0 WHERE draft=?',(draft,))
        for (table,) in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall():
            columns=[r[1] for r in c.execute(f'PRAGMA table_info("{table}")') if r[2].upper() in ('TEXT','VARCHAR')]
            for col in columns:
                for old,new in replacements.items():
                    c.execute(f'UPDATE "{table}" SET "{col}"=replace("{col}",?,?) WHERE instr("{col}",?)>0',(old,new,old))
        for table in ('clients','accounts','counterparties','documents'):
            for row in src.execute(f'SELECT * FROM {table}'):
                values=list(row)
                if table!='accounts': values[-1]=json.dumps(decode(json.loads(values[-1])),ensure_ascii=False)
                c.execute(f'INSERT OR IGNORE INTO {table} VALUES({",".join("?" for _ in values)})',values)
        for (cid,) in c.execute('SELECT id FROM clients').fetchall():
            for index,currency,balance in [(1,'USD',100000),(2,'RUB',5000000)]:
                number=demo_iban(cid*10+index)
                c.execute('INSERT OR IGNORE INTO accounts VALUES(?,?,?)',(cid,number,balance))
                c.execute('INSERT OR IGNORE INTO account_currencies VALUES(?,?,?)',(cid,number,currency))
        copy_fixture_counterparties(c,src)

def currency_for(conn, client, number):
    row=conn.execute('SELECT currency FROM account_currencies WHERE client=? AND number=?',(client,number)).fetchone()
    return row[0] if row else 'BYN'
