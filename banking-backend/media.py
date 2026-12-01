import asyncio
import os
import re
import shutil
import tempfile
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from bank import db
from intent_provider import GROQ_URL, GroqIntentProvider

router = APIRouter(prefix="/v1/media", tags=["Вложения"])
ROOT = Path(__file__).parent


class Extraction(BaseModel):
    text: str
    suggested_message: str = ""


class ExtractedRequisites(BaseModel):
    recipient: str = ""
    unp: str = ""
    iban: str = ""
    bic: str = ""
    amount: str = ""
    purpose: str = ""


async def upload(request, limit):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, "Файл слишком большой")
        data.extend(chunk)
    if not data:
        raise HTTPException(400, "Выберите непустой файл")
    return bytes(data)


async def run_local(*args):
    process = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    try:
        status = await asyncio.wait_for(process.wait(), 40)
    except asyncio.TimeoutError as error:
        process.kill()
        await process.wait()
        raise HTTPException(504, "Распознавание голоса заняло слишком много времени") from error
    if status:
        raise HTTPException(422, "Не удалось прочитать аудио. Попробуйте более короткую запись.")


async def transcribe_local(data, suffix):
    cli = os.environ.get("WHISPER_CLI") or shutil.which("whisper-cli")
    model = os.environ.get("WHISPER_MODEL")
    ffmpeg = os.environ.get("FFMPEG_BINARY") or shutil.which("ffmpeg")
    if not cli or not model or not Path(model).is_file() or not ffmpeg:
        raise HTTPException(503, "Локальный голосовой ввод требует whisper.cpp, весов Whisper и FFmpeg")
    with tempfile.TemporaryDirectory() as temp:
        source = Path(temp) / ("voice." + suffix)
        wav = Path(temp) / "voice.wav"
        output = Path(temp) / "transcript"
        source.write_bytes(data)
        try:
            await run_local(ffmpeg,"-nostdin","-v","error","-protocol_whitelist","file,pipe","-i",str(source),
                            "-t","90","-vn","-ac","1","-ar","16000","-c:a","pcm_s16le",str(wav))
            await run_local(cli,"-m",model,"-f",str(wav),"-l","ru","-otxt","-of",str(output),
                            "--prompt","Термины: остаток на счёте, баланс, история платежей, черновик, УНП, белорусские рубли.")
            text = output.with_suffix(".txt").read_text().strip()
        except OSError as error:
            raise HTTPException(503, "Локальное распознавание голоса недоступно") from error
    if not text:
        raise HTTPException(422, "Речь не распознана. Попробуйте ещё раз.")
    return Extraction(text=text, suggested_message=text[:1500])


@router.post("/transcribe", response_model=Extraction,
             openapi_extra={"requestBody":{"required":True,"content":{'audio/wav': {'schema': {'type': 'string', 'format': 'binary'}}, 'audio/mpeg': {'schema': {'type': 'string', 'format': 'binary'}}, 'audio/mp4': {'schema': {'type': 'string', 'format': 'binary'}}, 'audio/webm': {'schema': {'type': 'string', 'format': 'binary'}}, 'audio/ogg': {'schema': {'type': 'string', 'format': 'binary'}}}}})
async def transcribe(request: Request):
    provider = request.app.state.intent_provider
    media = request.headers.get("content-type", "").split(";")[0]
    suffix = {"audio/mp4":"m4a", "audio/x-m4a":"m4a", "audio/mpeg":"mp3",
              "audio/wav":"wav", "audio/x-wav":"wav", "audio/webm":"webm",
              "audio/ogg":"ogg", "video/mp4":"mp4", "video/webm":"webm"}.get(media)
    if not suffix:
        raise HTTPException(415, "Поддерживаются M4A, MP3, WAV, WebM, OGG и MP4")
    data = await upload(request, 12 * 1024 * 1024)
    if not isinstance(provider, GroqIntentProvider):
        return await transcribe_local(data, suffix)
    try:
        async with httpx.AsyncClient(timeout=40, trust_env=False) as client:
            result = await client.post("https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization":"Bearer " + provider.audio_api_key},
                data={"model":provider.audio_model,"language":"ru"},
                files={"file":(f"voice.{suffix}",data,media)})
            result.raise_for_status()
            text = result.json()["text"].strip()
    except (httpx.HTTPError, KeyError, ValueError) as error:
        raise HTTPException(502, "Распознавание голоса не удалось. Попробуйте другой файл.") from error
    return Extraction(text=text, suggested_message=text[:1500])


def _extract_iban(text: str) -> str:
    # Match BY + 2 digits + 10..28 alphanumeric chars allowing spaces/hyphens between groups
    m = re.search(r"\b(BY\s*\d{2}(?:[ \t\-]*[A-Z0-9]){10,28})\b", text, re.I)
    if not m:
        return ""
    cleaned = re.sub(r"[\s\-]+", "", m.group(1)).upper()
    return cleaned[:28] if len(cleaned) >= 14 else ""


def _format_suggested(recipient: str, unp: str, iban: str, bic: str, amount: str, purpose: str) -> str:
    parts = []
    if recipient:
        parts.append(f"Оплати {recipient.strip()}")
    if unp:
        parts.append(("УНП " if parts else "Оплати получателю УНП ") + unp.strip())
    if iban:
        parts.append(("IBAN " if parts else "Оплати на счёт ") + iban.strip().upper())
    if bic:
        parts.append("БИК " + bic.strip().upper())
    if amount:
        clean_amt = amount.replace(" ", "").replace("\u00a0", "").replace(",", ".")
        parts.append(f"{clean_amt} BYN" if parts else f"Оплати {clean_amt} BYN")
    if purpose:
        parts.append("назначение: " + purpose.strip())
    return ", ".join(parts)[:1500] if parts else ""


def suggest(text):
    # When both parties are printed, prefer the recipient section first, then fall back to full text.
    section = re.split(r"(?im)^\s*(?:получатель|бенефициар)\s*[:–-]\s*", text, maxsplit=1)[-1]
    section = re.split(r"(?im)^\s*(?:плательщик|отправитель)\s*[:–-]", section, maxsplit=1)[0]
    flat = " ".join(text.split())
    unp = re.search(r"\b(?:УНП|УНН|ИНН)\s*[:№]?\s*(\d{9})\b", section, re.I) or re.search(r"\b(?:УНП|УНН|ИНН)\s*[:№]?\s*(\d{9})\b", text, re.I)
    iban = _extract_iban(section) or _extract_iban(text)
    bic = re.search(r"\b(?:БИК|BIC|SWIFT)\s*[:№]?\s*([A-Z]{4}BY[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b", section, re.I) or re.search(r"\b(?:БИК|BIC|SWIFT)\s*[:№]?\s*([A-Z]{4}BY[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b", text, re.I)
    org = re.search(r"""\b((?:ООО|ИП|ОАО|ЗАО|ЧУП|УП|ОДО)[ \t]+(?:«[^»\n]+»|"[^"\n]+"|[^,;:\n]+?))(?=\s*(?:[,;\n]|$|УНП\b|IBAN\b|БИК\b))""", section, re.I) or re.search(r"""\b((?:ООО|ИП|ОАО|ЗАО|ЧУП|УП|ОДО)[ \t]+(?:«[^»\n]+»|"[^"\n]+"|[^,;:\n]+?))(?=\s*(?:[,;\n]|$|УНП\b|IBAN\b|БИК\b))""", text, re.I)
    amount = (
        re.search(r"\b(?:итого(?: к оплате)?|сумма(?: к оплате)?|к оплате)\s*[:=]?\s*(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d{1,2})?)", flat, re.I)
        or re.search(r"\b(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d{1,2})?)\s*(?:BYN\b|бел\.?\s*руб\.?|руб\.?)", flat, re.I)
    )
    purpose = re.search(r"^[ \t]*(?:назначение(?: платежа)?|основание|за что)[ \t]*[:–-]?[ \t]*(.*)$", text, re.I | re.M)
    purpose_lines = []
    if purpose:
        purpose_lines.append(purpose[1].strip())
        for line in text[purpose.end():].strip().splitlines():
            if re.match(r"\s*(?:\w[\w ]{0,24}:|УНП\b|IBAN\b|итого\b|сумма\b|дата\b|подпись\b|получатель\b)", line, re.I):
                break
            if line.strip():
                purpose_lines.append(line.strip())
            if len(purpose_lines) >= 3:
                break

    return _format_suggested(
        org[1].strip() if org else "",
        unp[1] if unp else "",
        iban,
        bic[1] if bic else "",
        amount[1] if amount else "",
        " ".join(purpose_lines).strip(),
    )


async def extract_requisites_with_llm(text: str, provider) -> str:
    if not isinstance(provider, GroqIntentProvider):
        return suggest(text)
    prompt = (
        "Извлеки банковские реквизиты ПОЛУЧАТЕЛЯ из OCR-текста документа/счёта на оплату. "
        "Верни JSON с полями: recipient, unp (9 цифр), iban (начинается с BY, без пробелов), "
        "bic, amount (число с точкой, например 150.00), purpose (назначение платежа). "
        "Если поле не найдено — пустая строка. Исправь очевидные OCR-пробелы внутри IBAN."
    )
    payload = {
        "model": provider.external_model,
        "messages": [
            {"role": "system", "content": prompt},
            {"role": "user", "content": text[:6000]},
        ],
        "temperature": 0,
        "max_completion_tokens": 400,
        "response_format": {"type": "json_object"},
    }
    if provider.external_model in {"openai/gpt-oss-20b", "openai/gpt-oss-120b"}:
        payload["reasoning_effort"] = "low"
        payload["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "extracted_requisites",
                "strict": True,
                "schema": ExtractedRequisites.model_json_schema(),
            },
        }
    try:
        async with httpx.AsyncClient(timeout=15, trust_env=False) as client:
            res = await client.post(
                GROQ_URL,
                headers={"Authorization": "Bearer " + provider.external_api_key},
                json=payload,
            )
            res.raise_for_status()
            parsed = ExtractedRequisites.model_validate_json(
                res.json()["choices"][0]["message"]["content"]
            )
            iban_clean = re.sub(r"[\s\-]+", "", parsed.iban).upper()
            formatted = _format_suggested(
                parsed.recipient,
                parsed.unp,
                iban_clean,
                parsed.bic,
                parsed.amount,
                parsed.purpose,
            )
            if formatted:
                return formatted
    except (httpx.HTTPError, ValueError, KeyError):
        pass
    return suggest(text)


async def _run_ocr(cmd: list[str]) -> str:
    process = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        stdout, _ = await asyncio.wait_for(process.communicate(), 25)
    except asyncio.TimeoutError as error:
        process.kill()
        await process.wait()
        raise HTTPException(504, "Распознавание фото заняло слишком много времени") from error
    if process.returncode:
        return ""
    return stdout.decode(errors="replace").strip()


@router.post("/recognize-requisites", response_model=Extraction,
             openapi_extra={"requestBody":{"required":True,"content":{'image/jpeg': {'schema': {'type': 'string', 'format': 'binary'}}, 'image/png': {'schema': {'type': 'string', 'format': 'binary'}}, 'image/heic': {'schema': {'type': 'string', 'format': 'binary'}}}}})
async def recognize(request: Request, session_id: str = ""):
    content_type = request.headers.get("content-type", "").split(";")[0]
    suffix = {"image/jpeg":".jpg","image/png":".png","image/heic":".heic","image/heif":".heif"}.get(content_type)
    if not suffix:
        raise HTTPException(415, "Выберите JPEG, PNG или HEIC")
    tesseract = shutil.which("tesseract") or ("/opt/homebrew/bin/tesseract" if Path("/opt/homebrew/bin/tesseract").exists() else None)
    ocr_bin = ROOT / "ocr_bin"
    if not tesseract and not ocr_bin.exists() and shutil.which("swift") is None:
        raise HTTPException(503, "OCR требует Tesseract или Apple Vision")
    data = await upload(request, 8 * 1024 * 1024)
    text = ""
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / ("requisites" + suffix)
        path.write_bytes(data)
        cmds: list[list[str]] = []
        if ocr_bin.exists():
            cmds.append([str(ocr_bin), str(path)])
        elif shutil.which("swift") is not None:
            cmds.append(["swift", str(ROOT / "ocr.swift"), str(path)])
        if tesseract:
            tessdir = ROOT / "tessdata"
            tcmd = [tesseract, str(path), "stdout", "--psm", "6"]
            if (tessdir / "rus.traineddata").exists():
                tcmd += ["--tessdata-dir", str(tessdir), "-l", "rus+eng"]
            else:
                tcmd += ["-l", "eng"]
            cmds.append(tcmd)
        for cmd in cmds:
            text = await _run_ocr(cmd)
            if text:
                break
    if not text:
        raise HTTPException(422, "Не удалось прочитать реквизиты. Попробуйте более чёткий снимок.")
    requisites = await extract_requisites_with_llm(text, request.app.state.intent_provider)
    if session_id:
        with db(request) as conn:
            if not conn.execute("SELECT 1 FROM sessions WHERE id=?",(session_id,)).fetchone():
                raise HTTPException(404,"Сессия не найдена")
            conn.execute("INSERT INTO chat_invoice VALUES(?,?,NULL) ON CONFLICT(session) DO UPDATE SET requisites=excluded.requisites,draft=NULL",
                         (session_id,requisites))
    return Extraction(text=text[:12000], suggested_message=requisites)
