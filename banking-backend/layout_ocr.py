"""Extract recipient-side text from Tesseract TSV (pixel coordinates)."""
import csv
import io
import re
from collections import defaultdict

from fastapi import HTTPException


def recipient_layout(tsv, latin_tsv):
    words = []
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] == "5" and row["text"].strip():
            words.append((int(row["left"]), int(row["top"]), int(row["width"]),
                          int(row["height"]), row["text"], tuple(row[k] for k in
                          ("page_num","block_num","par_num","line_num"))))
    if not words:
        raise HTTPException(422,"Не удалось прочитать фото. Попробуйте PNG или JPEG.")
    recipients = [w for w in words if w[4].lower().strip(":") in {"получатель","бенефициар","recipient","beneficiary"}]
    payers = [w for w in words if w[4].lower().strip(":") in {"плательщик","отправитель","payer","sender"}]
    if not recipients:
        performers = [w for w in words if w[4].casefold() == "исполнитель:"]
        customers = [w for w in words if w[4].casefold() == "заказчик:"]
        if performers or customers:
            if len(performers) != 1 or len(customers) != 1:
                raise HTTPException(422,"Не удалось отделить исполнителя от заказчика. Пришлите блок исполнителя.")
            recipients, payers = performers, customers
    if len(recipients)>1 or (payers and not recipients):
        raise HTTPException(422,"Неоднозначный блок получателя. Сфотографируйте его отдельно.")
    selected = words
    if recipients:
        x,y,width,height,*_ = recipients[0]
        selected = [w for w in words if w[1]+w[3]/2 >= y-height/2]
        for px,py,pw,ph,*_ in payers:
            if abs(py-y) <= max(height,ph):
                boundary = max(x,px)-height/2
                selected = [w for w in selected if (w[0]>=boundary)==(x>px)]
            elif py>y:
                selected = [w for w in selected if w[1]+w[3]/2<py]
    def lines(items):
        groups = defaultdict(list)
        for w in items:
            groups[w[5]].append(w)
        return [[*sorted(group)] for group in sorted(groups.values(),key=lambda g:(min(w[1] for w in g),min(w[0] for w in g)))]
    def string(group):
        return " ".join(w[4] for w in group)
    chosen = lines(selected)
    section = "\n".join(map(string,chosen))
    evidence = []
    latin_groups = defaultdict(list)
    for row in csv.DictReader(io.StringIO(latin_tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] != "5" or not row["text"].strip(): continue
        x,y,w,h = (int(row[k]) for k in ("left","top","width","height"))
        if any(abs(y+h/2-(sy+sh/2)) < max(h,sh)/2 and sx-4 <= x+w/2 <= sx+sw+4
               for sx,sy,sw,sh,*_ in selected):
            key = tuple(row[k] for k in ("page_num","block_num","par_num","line_num"))
            latin_groups[key].append((x,y,w,h,row["text"],key))
    for group in chosen + list(latin_groups.values()):
        line = string(group)
        for m in re.finditer(r"\bBY[0-9O]{2}(?:[ -]*[A-Z0-9]){24}(?![A-Z0-9])",line,re.I):
            value = re.sub("[ -]","",m[0]).upper()
            value = value[:2] + value[2:4].replace("O","0") + value[4:]
            evidence.append({"value":value,"line":line,
                             "x":min(w[0] for w in group),"y":min(w[1] for w in group)})
    if len({item["value"] for item in evidence})>1:
        raise HTTPException(422,"Найдено несколько счетов. Сфотографируйте реквизиты одного получателя.")
    return "\n".join(map(string,lines(words))),section,evidence


def blue_form_image(path, target):
    """Separate blue machine-printed values from a black form grid."""
    from PIL import Image, ImageChops
    with Image.open(path) as image:
        if image.width > 1100 or image.width * image.height > 2000000:
            return False
        red, _, blue = image.convert("RGB").split()
        ink = ImageChops.subtract(blue, red)
        if sum(ink.histogram()[30:]) < 100:
            return False
        gray = ink.point(lambda n: 255-min(255,5*n))
        gray.resize((gray.width*4,gray.height*4),Image.Resampling.LANCZOS).save(target)
        return True


def russian_card(text):
    """Only unambiguous accounts on a single-party Russian company card."""
    if not re.search(r"\bОГРН(?:ИП)?\b", text, re.I):
        return None
    def single(pattern):
        hits = set(re.findall(pattern, text, re.I | re.M))
        return hits.pop() if len(hits) == 1 else ""
    account = single(r"^\s*(40[578]\d{17})\s*$")
    if not account:
        return None
    owner = single(r"индивидуальный\s+предприниматель[ \t]*\n\s*([А-ЯЁа-яё -]{6,80})")
    if not owner:
        raise HTTPException(422,"Распознан российский счёт. Сфотографируйте название и реквизиты одного получателя.")
    return {"route":"RU", "recipient":"ИП "+owner.strip(), "account":account,
            "bic":single(r"БИК\W{0,8}(\d{9})\b"), "correspondent":single(r"^\s*(301\d{17})\s*$"),
            "inn":single(r"^\s*(\d{12})\s*$")}


def foreign_iban_card(section):
    """Only labelled beneficiary details and checksum-valid foreign IBANs."""
    accounts = []
    for line in section.splitlines():
        match = re.search(r"\bIBAN\s*[:№]?\s*([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30})\s*$",line,re.I)
        if not match:
            continue
        value = match[1].replace(" ","").upper()
        if value.startswith("BY"):
            continue
        digits = "".join(str(ord(c)-55) if c.isalpha() else c for c in value[4:]+value[:4])
        if int(digits)%97 != 1:
            raise HTTPException(422,"Контрольная сумма IBAN не совпала. Уточните счёт получателя.")
        accounts.append(value)
    if not accounts:
        return None
    if len(set(accounts)) != 1:
        raise HTTPException(422,"В документе несколько IBAN. Пришлите блок одного получателя.")
    name = re.search(r"(?im)^(?:beneficiary|recipient|получатель|бенефициар)\s*:\s*([^\n]+)",section)
    bic = re.search(r"(?im)\b(?:BIC|SWIFT|БИК)\s*:\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b",section)
    if not name or not bic:
        raise HTTPException(422,"Для этого международного бланка нужны подписанные поля получателя, IBAN и BIC/SWIFT.")
    return {"route":"IBAN","recipient":name[1].strip(),"account":accounts[0],"bic":bic[1].upper()}
