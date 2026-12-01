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
from intent_provider import GroqIntentProvider

router = APIRouter(prefix="/v1/media", tags=["Вложения"])
ROOT = Path(__file__).parent


class Extraction(BaseModel):
    text: str
    suggested_message: str = ""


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


def suggest(text):
    # When both parties are printed, use only the recipient section for identifiers.
    section = re.split(r"(?im)^\s*(?:получатель|бенефициар)\s*[:–-]\s*",text,maxsplit=1)[-1]
    section = re.split(r"(?im)^\s*(?:плательщик|отправитель)\s*[:–-]",section,maxsplit=1)[0]
    flat = " ".join(text.split())
    unp = re.search(r"\bУНП\s*[:№]?\s*(\d{9})\b",section,re.I)
    iban = re.search(r"\b(BY\d{2}(?:[ \t]*[A-Z0-9]){24})\b",section,re.I)
    bic = re.search(r"\b(?:БИК|BIC|SWIFT)\s*[:№]?\s*([A-Z]{4}BY[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b",section,re.I)
    org = re.search(r"""\b((?:ООО|ИП|ОАО|ЗАО|ЧУП|УП|ОДО)[ \t]+(?:«[^»\n]+»|"[^"\n]+"|[^,;:\n]+?))(?=\s*(?:[,;\n]|$|УНП\b|IBAN\b|БИК\b))""",section,re.I)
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

    parts = []
    if org:
        parts.append(f"Оплати {org[1].strip()}")
    if unp:
        parts.append(("УНП " if parts else "Оплати получателю УНП ") + unp[1])
    if iban:
        parts.append(("IBAN " if parts else "Оплати на счёт ") + "".join(iban[1].split()).upper())
    if bic:
        parts.append("БИК " + bic[1].upper())

    if amount:
        clean_amt = amount[1].replace(" ", "").replace("\u00a0", "").replace(",", ".")
        if parts:
            parts.append(f"{clean_amt} BYN")
        else:
            parts.append(f"Оплати {clean_amt} BYN")

    if any(purpose_lines):
        parts.append("назначение: " + " ".join(purpose_lines).strip())

    return ", ".join(parts)[:1500] if parts else ""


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
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / ("requisites" + suffix)
        path.write_bytes(data)
        if tesseract:
            tessdir = ROOT / "tessdata"
            cmd = [tesseract, str(path), "stdout", "--psm", "6"]
            if (tessdir / "rus.traineddata").exists():
                cmd += ["--tessdata-dir", str(tessdir), "-l", "rus+eng"]
            else:
                cmd += ["-l", "eng"]
        elif ocr_bin.exists():
            cmd = [str(ocr_bin), str(path)]
        else:
            cmd = ["swift", str(ROOT / "ocr.swift"), str(path)]
        process = await asyncio.create_subprocess_exec(*cmd,
                                                       stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
        try:
            stdout, _ = await asyncio.wait_for(process.communicate(), 25)
        except asyncio.TimeoutError as error:
            process.kill()
            await process.wait()
            raise HTTPException(504, "Распознавание фото заняло слишком много времени") from error
    text = stdout.decode(errors="replace").strip()
    if process.returncode or not text:
        raise HTTPException(422, "Не удалось прочитать реквизиты. Попробуйте более чёткий снимок.")
    requisites = suggest(text)
    if session_id:
        with db(request) as conn:
            if not conn.execute("SELECT 1 FROM sessions WHERE id=?",(session_id,)).fetchone():
                raise HTTPException(404,"Сессия не найдена")
            conn.execute("INSERT INTO chat_invoice VALUES(?,?,NULL) ON CONFLICT(session) DO UPDATE SET requisites=excluded.requisites,draft=NULL",
                         (session_id,requisites))
    return Extraction(text=text[:12000], suggested_message=requisites)
