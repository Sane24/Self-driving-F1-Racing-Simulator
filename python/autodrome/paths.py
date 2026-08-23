"""Repository layout discovery: locate the TypeScript simulator from Python."""

from __future__ import annotations

import os
import shutil
from pathlib import Path


def repo_root() -> Path:
    """The repository root (contains package.json and cli/)."""
    override = os.environ.get("AUTODROME_ROOT")
    if override:
        return Path(override).resolve()
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "package.json").exists() and (parent / "cli").exists():
            return parent
    raise RuntimeError(
        "Could not locate the AUTODROME repository root. "
        "Run from within the repo or set AUTODROME_ROOT."
    )


def tsx_command() -> list[str]:
    """Command prefix that executes TypeScript files (local tsx preferred)."""
    root = repo_root()
    local = root / "node_modules" / ".bin" / "tsx"
    if local.exists():
        return [str(local)]
    npx = shutil.which("npx")
    if npx:
        return [npx, "--yes", "tsx"]
    raise RuntimeError("Neither node_modules/.bin/tsx nor npx found; run `npm install` first.")


def artifacts_dir() -> Path:
    d = repo_root() / "artifacts"
    d.mkdir(exist_ok=True)
    return d
