"""
importer.py — extract structured data from uploaded files.

- milestones_from_xlsx: reads a milestone tracker workbook (the "Brief" sheet,
  same shape as the Dual Lens Dome Camera sheet) into milestone dicts.
- extract_text: pulls plain text out of PDF / DOCX / TXT / MD for HR documents.
"""
import io

# Header -> normalized field, matched case-insensitively and tolerant of the
# leading-space / R-A-G suffix seen in the source sheet.
_HEADER_MAP = {
    "s.no": "sno",
    "milestone / domain phase": "milestone",
    "checkpoints & tasks": "checkpoint",
    "owner / lead": "owner",
    "start date": "start",
    "duration (days)": "duration",
    "target end date": "target_end",
    "actual end date": "actual_end",
    "dependencies": "depends",
    "status (r/a/g)": "status",
    "status": "status",
    "remarks": "remarks",
}

_ZWS = "​"


def _clean(v):
    if v is None:
        return ""
    s = str(v).replace(_ZWS, "").strip()
    return s


def _fmt_date(v):
    # openpyxl returns datetime for date cells; render as YYYY-MM-DD
    try:
        return v.strftime("%Y-%m-%d")
    except AttributeError:
        return _clean(v)


# Normalize inconsistent status casing in the source sheet.
_STATUS_CANON = {
    "completed": "Completed", "done": "Completed", "closed": "Completed",
    "in progress": "In Progress", "inprogress": "In Progress",
    "not started": "Not Started", "notstarted": "Not Started",
    "delayed": "Delayed", "on hold": "On Hold",
}


def _canon_status(s: str) -> str:
    return _STATUS_CANON.get(s.strip().lower(), s)


def milestones_from_xlsx(data: bytes, sheet_preference=("Brief", "Detailed", "Task Level")) -> list:
    import openpyxl

    wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    sheet = None
    for name in sheet_preference:
        if name in wb.sheetnames:
            sheet = wb[name]
            break
    if sheet is None:
        sheet = wb[wb.sheetnames[0]]

    rows = list(sheet.iter_rows(values_only=True))
    if not rows:
        return []

    header = rows[0]
    col_field = {}
    for idx, h in enumerate(header):
        key = _clean(h).lower()
        if key in _HEADER_MAP:
            col_field[idx] = _HEADER_MAP[key]

    date_fields = {"start", "target_end", "actual_end"}
    out = []
    for r in rows[1:]:
        record = {}
        for idx, field in col_field.items():
            if idx >= len(r):
                continue
            val = r[idx]
            record[field] = _fmt_date(val) if field in date_fields else _clean(val)
        # skip empty / summary rows
        if not record.get("milestone") and not record.get("sno"):
            continue
        if record.get("milestone", "").strip().lower() == "total":
            continue
        if record.get("status", "").strip().lower() == "total":  # stray summary row
            continue
        if "status" in record:
            record["status"] = _canon_status(record["status"])
        out.append(record)
    return out


def extract_text(filename: str, data: bytes) -> str:
    name = (filename or "").lower()
    if name.endswith((".txt", ".md")):
        return data.decode("utf-8", "replace")
    if name.endswith(".pdf"):
        return _pdf_text(data)
    if name.endswith(".docx"):
        return _docx_text(data)
    # last resort: try utf-8
    return data.decode("utf-8", "replace")


def _pdf_text(data: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        raise RuntimeError("PDF support needs the 'pypdf' package.")
    reader = PdfReader(io.BytesIO(data))
    return "\n".join((page.extract_text() or "") for page in reader.pages)


def _docx_text(data: bytes) -> str:
    try:
        import docx  # python-docx
    except ImportError:
        raise RuntimeError("DOCX support needs the 'python-docx' package.")
    document = docx.Document(io.BytesIO(data))
    return "\n".join(p.text for p in document.paragraphs)
