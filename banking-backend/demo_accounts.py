"""Independent, repeatable synthetic profiles for four demo devices."""
import json
import sqlite3

def decode(value):
    if isinstance(value,str):
        import re
        return re.sub(r'\\u([0-9a-fA-F]{4})',lambda m:chr(int(m[1],16)),value)
    if isinstance(value,list): return [decode(x) for x in value]
    if isinstance(value,dict): return {k:decode(v) for k,v in value.items()}
    return value

def ensure_demo_accounts(database, fixture):
    from demo_restore import demo_iban
    with sqlite3.connect(fixture) as source, sqlite3.connect(database) as target:
        client = source.execute('SELECT id FROM clients ORDER BY id LIMIT 1').fetchone()[0]
        original = source.execute('SELECT number FROM accounts WHERE client=? LIMIT 1',(client,)).fetchone()[0]
        for slot in range(1,5):
            ident=9000+slot
            account=demo_iban(slot)
            if target.execute('SELECT 1 FROM clients WHERE id=?',(ident,)).fetchone():
                for table in ('counterparties','documents'):
                    for key,raw in target.execute(f'SELECT id,payload FROM {table} WHERE client=?',(ident,)).fetchall():
                        target.execute(f'UPDATE {table} SET payload=? WHERE client=? AND id=?',(json.dumps(decode(json.loads(raw)),ensure_ascii=False),ident,key))
                continue
            target.execute('INSERT INTO clients VALUES(?,?)',(ident,json.dumps({'id':ident,'name':f'Телефон {slot} — демо'},ensure_ascii=False)))
            target.execute('INSERT INTO accounts VALUES(?,?,?)',(ident,account,[210000,180000,95000,40000][slot-1]))
            for table in ('counterparties','documents'):
                for key,raw in source.execute(f'SELECT id,payload FROM {table} WHERE client=?',(client,)):
                    target.execute(f'INSERT INTO {table}(client,id,payload) VALUES(?,?,?)',(ident,key,json.dumps(decode(json.loads(raw.replace(original,account))),ensure_ascii=False)))
