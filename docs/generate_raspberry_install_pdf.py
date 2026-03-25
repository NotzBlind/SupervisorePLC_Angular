from __future__ import annotations

from pathlib import Path
import re
import textwrap


ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "raspberry-install.md"
TARGET = ROOT / "raspberry-install.pdf"


def normalize_text(text: str) -> str:
    replacements = {
        "\u2019": "'",
        "\u2018": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2013": "-",
        "\u2014": "-",
        "\u2026": "...",
        "\u00a0": " ",
        "\u2192": "->",
        "\u00e8": "e'",
        "\u00e0": "a'",
        "\u00ec": "i'",
        "\u00f2": "o'",
        "\u00f9": "u'",
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    return text


def markdown_to_lines(md: str) -> list[str]:
    lines: list[str] = []
    in_code = False
    for raw in md.splitlines():
        line = raw.rstrip()
        if line.startswith("```"):
            in_code = not in_code
            lines.append("")
            continue
        if in_code:
            lines.append(line)
            continue
        if line.startswith("# "):
            lines.append("")
            lines.append(line[2:].strip().upper())
            lines.append("")
            continue
        if line.startswith("## "):
            lines.append("")
            lines.append(line[3:].strip())
            lines.append("")
            continue
        if line.startswith("### "):
            lines.append("")
            lines.append(line[4:].strip())
            continue
        if line.startswith("- "):
            line = "* " + line[2:]
        line = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", line)
        line = line.replace("`", "")
        lines.append(line)
    return lines


def wrap_lines(lines: list[str], width: int = 92) -> list[str]:
    wrapped: list[str] = []
    for line in lines:
        if not line.strip():
            wrapped.append("")
            continue
        initial = ""
        subsequent = ""
        stripped = line.lstrip()
        if stripped.startswith("* "):
            initial = "* "
            subsequent = "  "
            stripped = stripped[2:]
        wrapped.extend(
            textwrap.wrap(
                stripped,
                width=width,
                initial_indent=initial,
                subsequent_indent=subsequent,
                break_long_words=False,
                break_on_hyphens=False,
            ) or [""]
        )
    return wrapped


def pdf_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_pdf(lines: list[str]) -> bytes:
    page_width = 595
    page_height = 842
    margin_left = 50
    margin_top = 60
    line_height = 14
    font_size = 11
    max_lines = int((page_height - 2 * margin_top) / line_height)

    pages: list[list[str]] = []
    current: list[str] = []
    for line in lines:
        if len(current) >= max_lines:
            pages.append(current)
            current = []
        current.append(line)
    if current:
        pages.append(current)

    objects: list[bytes] = []

    def add_object(data: str | bytes) -> int:
        if isinstance(data, str):
            data = data.encode("latin-1", errors="replace")
        objects.append(data)
        return len(objects)

    font_id = add_object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    content_ids: list[int] = []
    page_ids: list[int] = []

    for page_lines in pages:
        content_parts = ["BT", f"/F1 {font_size} Tf", f"1 0 0 1 {margin_left} {page_height - margin_top} Tm", f"{line_height} TL"]
        first = True
        for line in page_lines:
            safe = pdf_escape(line)
            if first:
                content_parts.append(f"({safe}) Tj")
                first = False
            else:
                content_parts.append("T*")
                content_parts.append(f"({safe}) Tj")
        content_parts.append("ET")
        stream = "\n".join(content_parts)
        content_id = add_object(f"<< /Length {len(stream.encode('latin-1', errors='replace'))} >>\nstream\n{stream}\nendstream")
        content_ids.append(content_id)
        page_ids.append(0)

    pages_tree_id = add_object("<< /Type /Pages /Kids [] /Count 0 >>")
    for idx, content_id in enumerate(content_ids):
        page_obj = (
            f"<< /Type /Page /Parent {pages_tree_id} 0 R "
            f"/MediaBox [0 0 {page_width} {page_height}] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        )
        page_ids[idx] = add_object(page_obj)

    kids = " ".join(f"{page_id} 0 R" for page_id in page_ids)
    objects[pages_tree_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("latin-1")

    catalog_id = add_object(f"<< /Type /Catalog /Pages {pages_tree_id} 0 R >>")

    out = bytearray()
    out.extend(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for idx, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{idx} 0 obj\n".encode("latin-1"))
        out.extend(obj)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    out.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        out.extend(f"{offset:010d} 00000 n \n".encode("latin-1"))
    out.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("latin-1")
    )
    return bytes(out)


def main() -> None:
    md = normalize_text(SOURCE.read_text(encoding="utf-8"))
    lines = wrap_lines(markdown_to_lines(md))
    TARGET.write_bytes(build_pdf(lines))
    print(str(TARGET))


if __name__ == "__main__":
    main()
