import sqlite3

import pytest
from test_agent import client
from test_counterparty_directory import session


@pytest.mark.parametrize('query,expected',[
    ('Измени сумму платежа на 150 рублей','150.00'),
    ('Поменяй сумму черновика на 75 BYN','75.00'),
    ('Сделай сумму 80 рублей','80.00'),
    ('Поставь в черновике сумму 90 рублей','90.00'),
    ('Измени сумму в черновике на 15,50 рублей','15.50'),
    ('Пожалуйста, измени сумму платежа на 1 000 рублей','1000.00'),
])
def test_amount_edit_updates_same_draft_and_invalidates_old_confirmation(client,query,expected):
    sid=session(client)
    def message(text):
        r=client.post(f'/v1/sessions/{sid}/messages',json={'message':text});assert r.status_code==200,r.text
        return r.json()
    message('Покажи контрагентов')
    first=message('Переведи второму 50 рублей')['draft'];did=first['draft_id']
    with sqlite3.connect(client.app.state.database) as c:
        before=c.execute('SELECT balance FROM accounts WHERE client=2000000020 AND number=(SELECT account FROM sessions WHERE id=?)',(sid,)).fetchone()[0]
        count=c.execute('SELECT count(*) FROM documents').fetchone()[0]
        c.execute('UPDATE draft_safety SET reviewed=1 WHERE draft=?',(did,))
    sms=client.post(f'/v1/sessions/{sid}/drafts/{did}/sms',json={'reviewed_recipient':True}).json()['demo_code']
    r=message(query);assert r['status']=='confirmation_required',r
    updated=r['draft'];assert updated['draft_id']==did and updated['document_id']==first['document_id']
    assert updated['amount']==expected and updated['recipient_account']==first['recipient_account']
    assert client.post(f'/v1/sessions/{sid}/drafts/{did}/decision',json={'action':'confirm','reviewed_recipient':True,'sms_code':sms}).status_code==409
    with sqlite3.connect(client.app.state.database) as c:
        assert c.execute('SELECT count(*) FROM documents').fetchone()[0]==count
        assert c.execute('SELECT balance FROM accounts WHERE client=2000000020 AND number=(SELECT account FROM sessions WHERE id=?)',(sid,)).fetchone()[0]==before
        assert c.execute('SELECT reviewed FROM draft_safety WHERE draft=?',(did,)).fetchone()[0]==0


@pytest.mark.parametrize('amount',['0','-50','3000'])
def test_bad_amount_keeps_original_draft(client,amount):
    sid=session(client)
    def message(text):return client.post(f'/v1/sessions/{sid}/messages',json={'message':text}).json()
    message('Покажи контрагентов');first=message('Переведи второму 50 рублей')['draft']
    r=message(f'Измени сумму платежа на {amount} рублей')
    assert r['status'] in ('error','clarification') and r['draft'] is None
    opened=message('Открой последний черновик')['draft']
    assert opened['draft_id']==first['draft_id'] and opened['amount']=='50.00'
