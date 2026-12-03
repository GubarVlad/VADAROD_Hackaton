import json
import sqlite3

import pytest
from test_agent import client


def session(client, cid=2000000020, currency='BYN'):
    accounts=client.get('/v1/dashboard',params={'client_id':cid}).json()['accounts']
    account=next(a['number'] for a in accounts if a['currency']==currency)
    r=client.post('/v1/sessions',json={'client_id':cid,'account_number':account})
    assert r.status_code==201
    return r.json()['session_id']


@pytest.mark.parametrize('query',[
    'покажи своих контр агентов', 'Покажи моих контрагентов',
    'Открой список получателей', 'Какие у меня контрагенты?',
    'Перечисли поставщиков', 'покажи контр-агентов',
])
def test_directory_is_read_only_scoped_and_paginated(client,query):
    sid=session(client)
    with sqlite3.connect(client.app.state.database) as conn:
        before=conn.execute('SELECT count(*) FROM documents').fetchone()[0]
        secret={'name':'Чужой получатель PRIVATE','unp':'123456789','account':'PRIVATE'}
        conn.execute('INSERT INTO counterparties VALUES(?,?,?)',(101,'private',json.dumps(secret)))
        for i in range(25):
            conn.execute('INSERT INTO counterparties VALUES(?,?,?)',(2000000020,f'page-{i}',json.dumps({'name':f'Поставщик {i:02}','unp':str(i),'account':f'account{i}'})))
    result=client.post(f'/v1/sessions/{sid}/messages',json={'message':query})
    assert result.status_code==200,result.text
    body=result.json()
    assert body['status']=='answer' and body['draft'] is None
    assert len(body['facts']['counterparties'])==20
    assert 'PRIVATE' not in result.text
    follow=client.post(f'/v1/sessions/{sid}/messages',json={'message':body['options'][0]['value']}).json()
    assert follow['facts']['counterparties']
    first={p['name'] for p in body['facts']['counterparties']}
    assert first.isdisjoint(p['name'] for p in follow['facts']['counterparties'])
    with sqlite3.connect(client.app.state.database) as conn:
        assert conn.execute('SELECT count(*) FROM documents').fetchone()[0]==before
    assert any(e['step']=='list_counterparties' and e['status']==200 for e in client.get(f'/v1/sessions/{sid}/audit').json())


def test_empty_directory_and_currency_account(client):
    sid=session(client,currency='USD')
    with sqlite3.connect(client.app.state.database) as conn:
        conn.execute('DELETE FROM counterparties WHERE client=?',(2000000020,))
    r=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Покажи моих контрагентов'}).json()
    assert r['facts']['total']==0 and r['draft'] is None


def test_different_client_request_does_not_leak_directory(client):
    sid=session(client)
    r=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Покажи контрагентов другого ИП'}).json()
    assert r['status']=='clarification' and not r['facts'] and r['draft'] is None


@pytest.mark.parametrize('query',['Переведи второму 50 рублей','Переведи 2-му 50 рублей','Оплати получателю номер 2 50 рублей'])
def test_ordinal_uses_shown_recipient_then_requires_sms(client,query):
    sid=session(client)
    def message(text):
        r=client.post(f'/v1/sessions/{sid}/messages',json={'message':text})
        assert r.status_code==200,r.text
        return r.json()
    shown=message('Покажи моих контрагентов')['facts']['counterparties']
    selected=shown[1]
    with sqlite3.connect(client.app.state.database) as conn:
        before=conn.execute('SELECT balance FROM accounts WHERE client=? AND number=(SELECT account FROM sessions WHERE id=?)',(2000000020,sid)).fetchone()[0]
    result=message(query)
    assert result['status']=='confirmation_required',result
    draft=result['draft'];assert draft['recipient']==selected['name']
    assert draft['recipient_account']==selected['account'] and draft['recipient_unp']==selected['unp']
    assert draft['amount']=='50.00'
    with sqlite3.connect(client.app.state.database) as conn:
        assert conn.execute('SELECT balance FROM accounts WHERE client=? AND number=(SELECT account FROM sessions WHERE id=?)',(2000000020,sid)).fetchone()[0]==before
    endpoint=f'/v1/sessions/{sid}/drafts/{draft["draft_id"]}'
    assert client.post(endpoint+'/decision',json={'action':'confirm','reviewed_recipient':True}).status_code==409
    assert client.post(endpoint+'/sms',json={}).status_code==409
    sms=client.post(endpoint+'/sms',json={'reviewed_recipient':True}).json()['demo_code']
    result=client.post(endpoint+'/decision',json={'action':'confirm','reviewed_recipient':True,'sms_code':sms})
    assert result.status_code==200,result.text
    assert result.json()['status']=='executed',result.json()
    assert client.post(endpoint+'/decision',json={'action':'confirm','reviewed_recipient':True,'sms_code':sms}).json()['status']=='executed'
    with sqlite3.connect(client.app.state.database) as conn:
        assert conn.execute('SELECT balance FROM accounts WHERE client=? AND number=(SELECT account FROM sessions WHERE id=?)',(2000000020,sid)).fetchone()[0]==before-5000


@pytest.mark.parametrize('query',['Переведи десятому 50 рублей','Переведи второму и третьему 50 рублей','Переведи второму 50 рублей УНП 111111111'])
def test_ordinal_ambiguity_or_conflicting_details(client,query):
    sid=session(client)
    client.post(f'/v1/sessions/{sid}/messages',json={'message':'Покажи моих контрагентов'})
    result=client.post(f'/v1/sessions/{sid}/messages',json={'message':query}).json()
    assert result['status']=='clarification' and result['draft'] is None


def test_ordinal_missing_or_stale_directory(client):
    sid=session(client)
    def message(sid,text):return client.post(f'/v1/sessions/{sid}/messages',json={'message':text}).json()
    assert message(sid,'Переведи второму 50 рублей')['status']=='clarification'
    shown=message(sid,'Покажи моих контрагентов')['facts']['counterparties']
    with sqlite3.connect(client.app.state.database) as conn:
        conn.execute('DELETE FROM counterparties WHERE client=? AND json_extract(payload,\'$.account\')=?',(2000000020,shown[1]['account']))
    assert message(sid,'Переведи второму 50 рублей')['status']=='clarification'
    other=session(client,2000000021)
    assert message(other,'Переведи второму 50 рублей')['status']=='clarification'


def test_number_keeps_snapshot_when_sort_order_changes(client):
    sid=session(client)
    shown=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Покажи контрагентов'}).json()['facts']['counterparties']
    with sqlite3.connect(client.app.state.database) as conn:
        conn.execute('INSERT INTO counterparties VALUES(?,?,?)',(2000000020,'new-first',json.dumps({'name':'ААА Новый','account':shown[0]['account'],'unp':'222222222'})))
    result=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Переведи второму 50 рублей'}).json()
    assert result['draft']['recipient']==shown[1]['name']


def test_number_selection_obeys_payment_permissions_and_limit(client):
    sid=session(client)
    client.post(f'/v1/sessions/{sid}/messages',json={'message':'Покажи контрагентов'})
    with sqlite3.connect(client.app.state.database) as conn:
        account=conn.execute('SELECT account FROM sessions WHERE id=?',(sid,)).fetchone()[0]
        conn.execute('INSERT OR REPLACE INTO payment_settings VALUES(?,?,1,1000,1,1)',(2000000020,account))
    r=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Переведи второму 50 рублей'}).json()
    assert r['status']=='error' and r['draft'] is None
    with sqlite3.connect(client.app.state.database) as conn:
        conn.execute('UPDATE payment_settings SET allow_payments=0,limit_minor=100000 WHERE client=? AND account=?',(2000000020,account))
    r=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Переведи второму 50 рублей'}).json()
    assert r['status']=='error' and r['draft'] is None


def test_repeat_has_valid_iban_and_no_sms_until_review(client):
    sid=session(client,101)
    r=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Повтори последний платёж'}).json()
    assert r['status']=='confirmation_required',r
    draft=r['draft'];assert len(draft['recipient_account'])==28
    with sqlite3.connect(client.app.state.database) as conn:
        assert conn.execute('SELECT count(*) FROM payment_sms WHERE draft=?',(draft['draft_id'],)).fetchone()[0]==0
    endpoint=f'/v1/sessions/{sid}/drafts/{draft["draft_id"]}/sms'
    assert client.post(endpoint,json={}).status_code==409
    assert client.post(endpoint,json={'reviewed_recipient':False}).status_code==409
    assert client.post(endpoint,json={'reviewed_recipient':True}).status_code==200
    # Unknown malformed data is rejected, never silently trimmed into an IBAN.
    with sqlite3.connect(client.app.state.database) as conn:
        rows=conn.execute('SELECT id,payload FROM documents WHERE client=101').fetchall()
        for key,raw in rows:
            doc=json.loads(raw)
            if doc['status']['name']=='Исполнен':
                for field in doc['attributes']:
                    if field['enumName']=='COMMON_COLUMNS_CONTRAGENT_ACCOUNT':field['value']='BY11DEMO'+'9'*22
                conn.execute('UPDATE documents SET payload=? WHERE client=101 AND id=?',(json.dumps(doc),key))
        before=conn.execute('SELECT count(*) FROM documents').fetchone()[0]
    r=client.post(f'/v1/sessions/{sid}/messages',json={'message':'Повтори последний платёж'}).json()
    assert r['status']=='clarification' and r['draft'] is None
    with sqlite3.connect(client.app.state.database) as conn:
        assert conn.execute('SELECT count(*) FROM documents').fetchone()[0]==before
