"""Integration with real Tesseract. The PNG is a synthetic two-column document."""
import json
import shutil
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient
from app import app

ROOT = Path(__file__).resolve().parents[1]


def test_two_columns_and_amount_followup(tmp_path, monkeypatch):
    database = tmp_path / "bank.sqlite"
    shutil.copyfile(ROOT / "groq-fixtures.sqlite", database)
    replay = tmp_path / "intents.json"
    replay.write_text("{}")
    monkeypatch.setenv("BANK_DB", str(database))
    monkeypatch.setenv("INTENT_PROVIDER", "replay")
    monkeypatch.setenv("INTENT_REPLAY_FILE", str(replay))
    with TestClient(app) as client, sqlite3.connect(database) as db:
        session = client.post("/v1/sessions", json={"client_id":101}).json()["session_id"]
        res = client.post("/v1/media/recognize-requisites",params={"session_id":session},
                          headers={"Content-Type":"image/png"},
                          content=(ROOT/"tests/armi-layout-demo.png").read_bytes())
        res.raise_for_status()
        data = res.json()
        assert data["sources"][0]["value"] == "BY02AKBB30120000000010000000", data
        assert data["sources"][0]["x"] > 700
        assert "BY00DEMO" not in data["suggested_message"]
        count = lambda: db.execute("select count(*) from documents").fetchone()[0]
        before = count()
        def message(value):
            return client.post(f"/v1/sessions/{session}/messages",json={"message":value}).json()
        first = message(data["suggested_message"])
        assert first["message"] == "Укажите сумму в BYN.", first
        assert count() == before
        draft = message("30")["draft"]
        assert draft["recipient_account"] == data["sources"][0]["value"]
        assert "АРМИ" in draft["recipient"] and draft["amount"] == "30.00"
        assert count() == before + 1


def test_foreign_account_validation():
    from layout_ocr import foreign_iban_card, russian_card
    from fastapi import HTTPException
    import pytest
    text = "Beneficiary: Example Company\nIBAN: DE89370400440532013000\nBIC: COBADEFFXXX"
    assert foreign_iban_card(text)["account"] == "DE89370400440532013000"
    with pytest.raises(HTTPException):
        foreign_iban_card(text.replace("DE89","DE00"))
    sample = ("ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ\nИванов Иван Иванович\nОГРНИП\n"
              "40802000000000000123\n30101000000000000456\nБИК\n044525716\n772470642050")
    card = russian_card(sample)
    assert card["account"].startswith("408") and card["correspondent"].startswith("301")
