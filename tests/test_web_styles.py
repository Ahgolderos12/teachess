"""The openings page keeps the style rules it needs."""

import re
from pathlib import Path

WEB = Path(__file__).parent.parent / "web" / "src"
UNSTYLED = {"opening-side"}  # only says which column it is


def test_the_openings_page_has_its_styles() -> None:
    """Once its rules were removed along with another page's, and a board filled the screen."""
    page = (WEB / "pages" / "OpeningsPage.tsx").read_text(encoding="utf-8")
    css = (WEB / "styles.css").read_text(encoding="utf-8")
    used = set(re.findall(r'(?<=["\s`])opening-[a-z]+(?:-[a-z]+)*(?=["\s`])', page))
    assert "opening-highlight" in used
    missing = {name for name in used if not re.search(rf"\.{name}(?![\w-])", css)}
    assert missing == UNSTYLED
