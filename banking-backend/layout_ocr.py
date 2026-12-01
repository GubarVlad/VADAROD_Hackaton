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
    recipients = [w for w in words if w[4].lower().strip(":") in {"получатель","бенефициар"}]
    payers = [w for w in words if w[4].lower().strip(":") in {"плательщик","отправитель"}]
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
