"""Pure helpers for selecting localized store screenshots."""

from pathlib import Path


def screenshot_files(media: Path, group: str, locale: str, limit: int = 8) -> list[Path]:
    localized = media / group / locale
    directory = localized if localized.is_dir() else media / group
    return sorted(directory.glob("*.png"))[:limit]
