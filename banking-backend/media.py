import asyncio
import json
import os
import re
import shutil
import tempfile
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from bank import db
from intent_provider import DualGroqProvider, GROQ_URL, GroqIntentProvider

router = APIRouter(prefix="/v1/media", tags=["Вложения"])
ROOT = Path(__file__).parent


class Extraction(BaseModel):
    text: str
    suggested_message: str = ""
    sources: list[dict] = []
    notice: str = ""


class ExtractedRequisites(BaseModel):
    model_config = ConfigDict(extra="forbid")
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


async def _transcode_to_wav(data: bytes) -> bytes:
    ffmpeg = (
        os.environ.get("FFMPEG_BINARY")
        or shutil.which("ffmpeg")
        or ("/opt/homebrew/bin/ffmpeg" if Path("/opt/homebrew/bin/ffmpeg").exists() else None)
    )
    if not ffmpeg:
        return b""
    with tempfile.TemporaryDirectory() as temp:
        source = Path(temp) / "voice.bin"
        wav = Path(temp) / "voice.wav"
        source.write_bytes(data)
        try:
            await run_local(
                ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
                "-i", str(source), "-t", "90", "-vn", "-ac", "1", "-ar", "16000",
                "-c:a", "pcm_s16le", str(wav),
            )
            return wav.read_bytes() if wav.exists() else b""
        except (OSError, HTTPException):
            return b""


async def transcribe_local(data, suffix):
    cli = os.environ.get("WHISPER_CLI") or shutil.which("whisper-cli")
    model = os.environ.get("WHISPER_MODEL")
    ffmpeg = (
        os.environ.get("FFMPEG_BINARY")
        or shutil.which("ffmpeg")
        or ("/opt/homebrew/bin/ffmpeg" if Path("/opt/homebrew/bin/ffmpeg").exists() else None)
    )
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
    suffix = {"audio/mp4":"m4a", "audio/x-m4a":"m4a", "audio/aac":"m4a", "audio/x-caf":"m4a",
              "audio/mpeg":"mp3", "audio/wav":"wav", "audio/x-wav":"wav",
              "audio/webm":"webm", "audio/ogg":"ogg", "video/mp4":"mp4", "video/webm":"webm"}.get(media)
    if not suffix:
        raise HTTPException(415, "Поддерживаются M4A, MP3, WAV, WebM, OGG и MP4")
    data = await upload(request, 12 * 1024 * 1024)
    if os.environ.get('INTENT_PROVIDER') == 'inworld':
        import base64
        try:
            async with httpx.AsyncClient(timeout=45, trust_env=False) as client:
                result = await client.post('https://api.inworld.ai/stt/v1/transcribe',
                    headers={'Authorization':'Basic '+os.environ['INWORLD_API_KEY']},
                    json={'transcribeConfig':{'modelId':'inworld/inworld-stt-1',
                        'language':'ru','audioEncoding':'AUTO_DETECT'},
                        'audioData':{'content':base64.b64encode(data).decode()}})
                result.raise_for_status()
                text = result.json()['transcription']['transcript'].strip()
        except httpx.HTTPStatusError as error:
            status = error.response.status_code
            raise HTTPException(503 if status in {401,403} else 429 if status==429 else 502,
                'Распознавание голоса временно недоступно. Попробуйте позже или используйте диктовку клавиатуры.') from error
        except (httpx.HTTPError, KeyError, ValueError) as error:
            raise HTTPException(502,'Не удалось распознать запись. Повторите запись или используйте диктовку клавиатуры.') from error
        if not text:
            raise HTTPException(422,'Речь не распознана. Попробуйте говорить ближе к микрофону.')
        return Extraction(text=text,suggested_message=text[:1500])
    if not isinstance(provider, GroqIntentProvider):
        return await transcribe_local(data, suffix)
    try:
        async with httpx.AsyncClient(timeout=40, trust_env=False) as client:
            result = await client.post("https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization":"Bearer " + provider.audio_api_key},
                data={"model":provider.audio_model,"language":"ru"},
                files={"file":(f"voice.{suffix}",data,media)})
            if result.status_code >= 400:
                wav_data = await _transcode_to_wav(data)
                if wav_data:
                    result = await client.post("https://api.groq.com/openai/v1/audio/transcriptions",
                        headers={"Authorization":"Bearer " + provider.audio_api_key},
                        data={"model":provider.audio_model,"language":"ru"},
                        files={"file":("voice.wav",wav_data,"audio/wav")})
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
    api_key = getattr(provider, "external_api_key", None) or getattr(provider, "core_api_key", None)
    model = getattr(provider, "external_model", None) or getattr(provider, "core_model", None)
    if not isinstance(provider, (GroqIntentProvider, DualGroqProvider)) or not api_key or not model:
        return suggest(text)
    prompt = (
        "Извлеки банковские реквизиты ПОЛУЧАТЕЛЯ (Исполнителя / Поставщика, НЕ Заказчика и НЕ банка) из OCR-текста. "
        "ВАЖНО: название банка рядом с р/счет и БИК (ОАО Приорбанк, ОАО Сбер Банк, ОАО Беларусбанк и т.п.) — это БАНК, а НЕ получатель! "
        "ПОЛУЧАТЕЛЬ указан после Исполнитель / Поставщик / Получатель. "
        "НИКОГДА не включай ФИО из блока Заказчика (например Занько Арсений Сергеевич) в название организации Исполнителя. "
        "Если название Исполнителя перенесено на следующую строку (например Общество с ограниченной ответственностью \"Сервис / метрологических услуг\"), "
        "объедини их в полное название (например ООО «Сервис метрологических услуг»). "
        "Сокращай Общество с ограниченной ответственностью до ООО, Индивидуальный предприниматель до ИП. "
        "Для суммы бери итоговую сумму к оплате с НДС (Всего / Итого с НДС) числом с точкой, например 240.00. "
        "Верни JSON с полями: recipient, unp (9 цифр), iban (начинается с BY, без пробелов), "
        "bic, amount, purpose (назначение платежа: наименование услуги/работы, акт/счёт и договор). Если поле не найдено — пустая строка."
    )
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": prompt},
            {"role": "user", "content": text[:6000]},
        ],
        "temperature": 0,
        "max_completion_tokens": 1500,
        "response_format": {"type": "json_object"},
    }
    if model in {"openai/gpt-oss-20b", "openai/gpt-oss-120b"}:
        schema = ExtractedRequisites.model_json_schema()
        schema["required"] = list(schema.get("properties", {}).keys())
        payload["reasoning_effort"] = "low"
        payload["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "extracted_requisites",
                "strict": True,
                "schema": schema,
            },
        }
    try:
        async with httpx.AsyncClient(timeout=15, trust_env=False) as client:
            res = await client.post(
                GROQ_URL,
                headers={"Authorization": "Bearer " + api_key},
                json=payload,
            )
            res.raise_for_status()
            parsed = ExtractedRequisites.model_validate_json(
                res.json()["choices"][0]["message"]["content"]
            )
            homoglyphs = str.maketrans("АВЕКМНОРСТУХавекмнорстух", "ABEKMHOPCTYXABEKMHOPCTYX")
            iban_clean = re.sub(r"[\s\-]+", "", parsed.iban).translate(homoglyphs).upper()
            bic_clean = re.sub(r"[\s\-]+", "", parsed.bic).translate(homoglyphs).upper()
            formatted = _format_suggested(
                parsed.recipient,
                parsed.unp,
                iban_clean,
                bic_clean,
                parsed.amount,
                parsed.purpose,
            )
            if formatted:
                return formatted
    except (httpx.HTTPError, ValueError, KeyError):
        pass
    return suggest(text)


def _tesseract_tsv_to_text(tsv: str) -> str:
    """Reconstruct text from Tesseract TSV while separating left/right columns if 'Заказчик:' is on the right."""
    words = []
    for line in tsv.splitlines()[1:]:
        cols = line.split("\t")
        if len(cols) >= 12 and cols[11].strip():
            try:
                words.append((int(cols[6]), int(cols[7]), cols[11].strip()))
            except ValueError:
                continue
    if not words:
        return ""
    split_x = None
    split_y = None
    for x, y, txt in words:
        if re.fullmatch(r"заказчик:?", txt.casefold()) and x > 300:
            split_x = x - 15
            split_y = y - 15
            break

    def _join_lines(items: list[tuple[int, int, str]]) -> list[str]:
        grouped: dict[int, list[tuple[int, str]]] = {}
        for x, y, txt in items:
            grouped.setdefault(round(y / 12), []).append((x, txt))
        return [" ".join(t for _, t in sorted(grouped[k])) for k in sorted(grouped)]

    if split_x is None or split_y is None:
        return "\n".join(_join_lines(words))
    header = [w for w in words if w[1] < split_y]
    left = [w for w in words if w[1] >= split_y and w[0] < split_x]
    right = [w for w in words if w[1] >= split_y and w[0] >= split_x]
    return "\n".join(_join_lines(header) + _join_lines(left) + _join_lines(right))


async def _run_ocr(cmd: list[str], timeout: float = 15, fail_on_timeout: bool = True) -> str:
    process = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        stdout, _ = await asyncio.wait_for(process.communicate(), timeout)
    except asyncio.TimeoutError as error:
        process.kill()
        await process.wait()
        if fail_on_timeout:
            raise HTTPException(504, "Распознавание фото заняло слишком много времени") from error
        return ""
    if process.returncode:
        return ""
    return stdout.decode(errors="replace").strip()


@router.post("/recognize-requisites", response_model=Extraction,
             openapi_extra={"requestBody":{"required":True,"content":{'application/pdf': {'schema': {'type': 'string', 'format': 'binary'}}, 'image/jpeg': {'schema': {'type': 'string', 'format': 'binary'}}, 'image/png': {'schema': {'type': 'string', 'format': 'binary'}}, 'image/heic': {'schema': {'type': 'string', 'format': 'binary'}}}}})
async def recognize(request: Request, session_id: str = "", page: int = 1):
    content_type = request.headers.get("content-type", "").split(";")[0]
    suffix = {"application/pdf":".pdf","image/jpeg":".jpg","image/png":".png","image/heic":".heic","image/heif":".heif"}.get(content_type)
    if not suffix:
        raise HTTPException(415, "Выберите PDF, JPEG, PNG или HEIC")
    if os.environ.get('INTENT_PROVIDER') == 'inworld' and content_type in {'image/png','image/jpeg'}:
        from inworld_vision import InworldIntentProvider
        data = await upload(request, 8 * 1024 * 1024)
        text = await InworldIntentProvider().recognize(data, content_type)
        return Extraction(text=text, suggested_message=suggest(text))
    from layout_ocr import recipient_layout, blue_form_image, russian_card, foreign_iban_card
    metadata = {}
    notice = ""
    binary = (
        os.environ.get("TESSERACT_CMD")
        or shutil.which("tesseract")
        or ("/opt/homebrew/bin/tesseract" if Path("/opt/homebrew/bin/tesseract").exists() else None)
    )
    if not binary:
        raise HTTPException(503,"Установите Tesseract 5 на сервер или запустите backend в Docker.")
    if session_id:
        with db(request) as conn:
            if not conn.execute("SELECT 1 FROM sessions WHERE id=?",(session_id,)).fetchone():
                raise HTTPException(404,"Сессия не найдена")
            conn.execute("DELETE FROM chat_invoice WHERE session=?", (session_id,))
            conn.execute("UPDATE sessions SET context=json_remove(context,'$.pending') WHERE id=?", (session_id,))
    data = await upload(request, (20 if suffix == ".pdf" else 8) * 1024 * 1024)
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / ("requisites" + suffix)
        path.write_bytes(data)
        page_note = ""
        if suffix == ".pdf":
            import pypdfium2 as pdfium
            try:
                with pdfium.PdfDocument(data) as document:
                    if not 1 <= page <= len(document):
                        raise HTTPException(422,f"В PDF страниц: {len(document)}. Выберите страницу с реквизитами.")
                    sheet = document[page-1]
                    width,height = sheet.get_size()
                    if min(width,height)<=0:
                        raise HTTPException(422,"Некорректный размер страницы PDF.")
                    bitmap = sheet.render(scale=min(3,3200/max(width,height)))
                    path = Path(temp)/"pdf-page.png"
                    bitmap.to_pil().save(path)
                    page_note = f"PDF: страница {page} из {len(document)}. "
            except pdfium.PdfiumError as exc:
                raise HTTPException(422,"Не удалось открыть PDF. Проверьте файл и снимите пароль, если он установлен.") from exc
        from PIL import Image, ImageEnhance, ImageOps, UnidentifiedImageError
        try:
            with Image.open(path) as original:
                if original.width*original.height > 64_000_000:
                    raise HTTPException(413,"Снимок слишком большой. Пришлите фрагмент с реквизитами.")
                normalized = ImageOps.exif_transpose(original).convert("RGB")
                normalized.thumbnail((1800,1800))
                path = Path(temp)/"page.png"
                normalized.save(path, format="PNG", compress_level=1)
                enhanced = ImageOps.autocontrast(ImageOps.grayscale(normalized), cutoff=2)
                enhanced = ImageEnhance.Contrast(enhanced).enhance(1.2)
                enhanced_path = Path(temp)/"enhanced.jpg"
                enhanced.save(enhanced_path, format="JPEG", quality=88)
        except (UnidentifiedImageError,OSError) as exc:
            raise HTTPException(422,"Не удалось декодировать фото. Экспортируйте его в PNG или JPEG.") from exc
        vision_text = ""
        ocr_bin = ROOT / "ocr_bin"
        use_vision_first = ocr_bin.exists() and isinstance(
            request.app.state.intent_provider, (GroqIntentProvider, DualGroqProvider)
        )
        if use_vision_first:
            vision_text = await _run_ocr([str(ocr_bin), str(enhanced_path)], timeout=3.0, fail_on_timeout=False)
        form_message = ""
        colored = Path(temp)/"values.png"
        if not vision_text and blue_form_image(path,colored):
            values = await _run_ocr([binary,str(colored),"stdout","--tessdata-dir",str(ROOT/"tessdata"),"-l","rus+eng","--psm","6"])
            rows = values.splitlines()
            accounts = [i for i,line in enumerate(rows) if re.match(r"^BY[0-9O]{2}[A-Z]{4}",line,re.I)]
            amount = re.search(r"(?m)^BYN\s+(\d+[.,]\d{2})$",values)
            # Only use the distinct treasury beneficiary on a masked two-account form.
            if len(accounts)==2 and accounts[1]>0 and amount and "*" in values:
                candidate = rows[accounts[1]-1].strip()
                full = Path(temp)/"labels.png"
                from PIL import Image
                with Image.open(path) as original:
                    original.resize((original.width*3,original.height*3),Image.Resampling.LANCZOS).save(full)
                labels = await _run_ocr([binary,str(full),"stdout","--tessdata-dir",str(ROOT/"tessdata"),"-l","rus+eng","--psm","6"])
                from difflib import SequenceMatcher
                beneficiary = re.search(r"(?im)^.{0,3}бенеф[а-я]+[: ]+(.+)$",labels)
                if beneficiary and SequenceMatcher(None,candidate.casefold(),beneficiary[1].casefold()).ratio()>0.75:
                    form_message = f"Оплати получателю: {candidate}, {amount[1]} BYN"
                    purpose = re.search(r"(?im)^.{0,3}назначение плат[а-я]+[ :|]+(.+)$",labels)
                    if purpose:
                        form_message += ", назначение: "+purpose[1].strip()
        if vision_text:
            text = vision_text
            section = vision_text
            sources = []
        elif use_vision_first:
            tsv = await _run_ocr([binary, str(enhanced_path), "stdout", "--tessdata-dir", str(ROOT/"tessdata"),
                                  "-l", "rus+eng", "--psm", "6", "-c", "tessedit_create_tsv=1"])
            text = _tesseract_tsv_to_text(tsv)
            section = text
            sources = []
        else:
            tsv = await _run_ocr([binary,str(enhanced_path),"stdout","--tessdata-dir",str(ROOT/"tessdata"),
                                  "-l","rus+eng","--psm","6","-c","tessedit_create_tsv=1"])
            latin_tsv = await _run_ocr([binary,str(enhanced_path),"stdout","--tessdata-dir",str(ROOT/"tessdata"),
                                       "-l","eng","--psm","6","-c","tessedit_create_tsv=1"])
            text,section,sources = recipient_layout(tsv,latin_tsv)
            if not sources and not use_vision_first:
                sparse = await _run_ocr([binary,str(enhanced_path),"stdout","--tessdata-dir",str(ROOT/"tessdata"),
                                         "-l","rus+eng","--psm","11"])
                card = russian_card(sparse) or foreign_iban_card(section)
                if card:
                    metadata = card
                    form_message = f"Оплати получателю: {card['recipient']}, счёт {card['account']}"
                    notice = "Зарубежный счёт. Для учебного перевода укажите сумму списания в BYN. Конвертация не моделируется."
                    text = sparse
                elif ocr_bin.exists() and not form_message and not use_vision_first:
                    vision_text = await _run_ocr([str(ocr_bin), str(enhanced_path)], timeout=4.5, fail_on_timeout=False)
                    if vision_text:
                        text = vision_text
                        section = vision_text
    section = re.sub(r"\bиндивидуальный\s+предприниматель\s*[:–-]?\s*", "ИП ", section, flags=re.I)
    section = re.sub(r"\bобщество\s+с\s+ограниченной\s+ответственностью\s*", "ООО ", section, flags=re.I)
    act = re.search(r"(?im)^исполнитель:",section)
    if act:
        # Printed legal names often wrap onto the next line inside a pair of quotes.
        section = re.sub(r'(ООО\s+["«])([^"»]{1,160})(["»])',
                         lambda m: "ООО «"+" ".join(m[2].split())+"»",section)
        total = re.search(r"(?im)^итого\s*:.*?\b(\d+[,.]\d{2})\s*[| ]*$",text)
        if total and re.search(r"беларус|белорус|\bBYN\b|\bBY\d{2}",section,re.I):
            section += "\nСумма: "+total[1]+" BYN"
        notice = "Акт: получатель взят из колонки исполнителя. Проверьте сумму, счёт и назначение."
    requisites = suggest(section)
    # Only a complete, spatially attributable IBAN may reach the draft.
    requisites = re.sub(r"(?:, IBAN |Оплати на счёт )BY[A-Z0-9]+", "", requisites)
    if sources:
        requisites = ("Оплати на счёт " + sources[0]["value"] if not requisites else
                      "IBAN " + sources[0]["value"] + ", " + requisites)
    if form_message:
        requisites = form_message
        sources = []
        if not notice:
            notice = "Бюджетный бланк. Счёт бенефициара скрыт. Введите полный IBAN и сверьте назначение."
            metadata = {"route":"BY-budget"}
    elif (vision_text or use_vision_first) and not sources and text.strip():
        llm_source = vision_text or text
        vision_req = await extract_requisites_with_llm(llm_source, request.app.state.intent_provider)
        if vision_req:
            requisites = vision_req
        text = llm_source
    elif vision_text:
        text = vision_text

    if session_id:
        with db(request) as conn:
            if not conn.execute("SELECT 1 FROM sessions WHERE id=?",(session_id,)).fetchone():
                raise HTTPException(404,"Сессия не найдена")
            conn.execute("INSERT INTO chat_invoice(session,requisites,draft,metadata) VALUES(?,?,NULL,?) ON CONFLICT(session) DO UPDATE SET requisites=excluded.requisites,draft=NULL,metadata=excluded.metadata",
                         (session_id,requisites,json.dumps(metadata,ensure_ascii=False)))
    return Extraction(text=text[:12000], suggested_message=requisites,sources=sources,notice=(page_note+notice).strip())
