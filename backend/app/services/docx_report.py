"""보고서(개조식 일반 텍스트) → DOCX 렌더 (python-docx). 한국어 표준 양식, 로고 없음 (D15).

입력은 마크다운이 아닌 개조식 평문:
- 섹션 제목: '1. 업무 요약' 같은 '번호. 제목'
- 1단계 항목: 'ㅇ ...'  / 2단계 항목: '  - ...'
"""

import datetime as dt
import re
from io import BytesIO

from docx import Document

_PERIOD_LABEL = {"daily": "일간", "weekly": "주간", "monthly": "월간"}
_L1_MARKS = ("ㅇ", "○", "●", "•")
_L2_MARKS = ("-", "·", "*")


def render(
    *,
    display_name: str,
    period_type: str,
    period_start: dt.date,
    period_end: dt.date,
    content_md: str,
    model: str,
) -> bytes:
    doc = Document()
    doc.add_heading(f"{_PERIOD_LABEL.get(period_type, period_type)} 업무 보고서", level=0)

    doc.add_paragraph(f"대상: {display_name}")
    doc.add_paragraph(f"기간: {period_start.isoformat()} ~ {period_end.isoformat()}")
    doc.add_paragraph("")

    for raw in content_md.splitlines():
        line = raw.rstrip()
        stripped = line.strip()
        if not stripped:
            doc.add_paragraph("")
            continue

        # 섹션 제목: '1. 업무 요약'
        if re.match(r"^\d+\.\s+\S", stripped):
            doc.add_heading(stripped, level=1)
            continue

        # 1단계 항목: 'ㅇ ...'
        if stripped[0] in _L1_MARKS:
            doc.add_paragraph(stripped[1:].lstrip(), style="List Bullet")
            continue

        # 2단계 항목: '  - ...' (들여쓰기된 -, ·, *)
        if stripped[0] in _L2_MARKS:
            text = stripped[1:].lstrip()
            try:
                doc.add_paragraph(text, style="List Bullet 2")
            except KeyError:
                p = doc.add_paragraph(text, style="List Bullet")
                p.paragraph_format.left_indent = None
            continue

        doc.add_paragraph(line)

    buf = BytesIO()
    doc.save(buf)
    return buf.getvalue()
