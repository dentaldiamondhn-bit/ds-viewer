#!/usr/bin/env python3
"""Reconcile the recently captured clinic images into Supabase.

Dry-run is the default; nothing is changed unless `--apply` is passed.
`--verify-only` runs the read-only verification report and implies no writes
regardless of `--apply`. Credentials come from the process environment,
optionally seeded in memory from `--env-file KEY=VALUE` lines; values are
never printed or logged.

Exit codes: 0 success; 1 remote/admin failure; 2 config.
"""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python" / "src"))

from handy_decoder import supabase_admin

# Human-readable count keys printed on success (never env values).
RUN_COUNT_KEYS = (
    "studies_to_insert",
    "images_to_insert",
    "uploads_needed",
    "objects_uploaded",
    "objects_already_present",
    "object_repairs",
    "skipped_deleted_images",
    "skipped_deleted_studies",
)

VERIFY_COUNT_KEYS = (
    "active_studies",
    "active_images",
    "duplicate_image_path",
    "missing_active_studies",
    "missing_active_images",
    "storage_objects",
    "patients",
    # Additive read-only context printed beside the required checks.
    "remote_studies_total",
    "remote_images_total",
    "active_local_studies",
    "active_local_images",
)

DEFAULT_DB = Path(r"C:\DS Viewer\Data\HData.db")
DEFAULT_IMAGES_ROOT = Path(r"C:\DS Viewer\Images")
DEFAULT_MAX_RETRIES = 3

# Env keys whose values must never reach output; only KEY names may be named.
SENSITIVE_ENV_KEYS = (
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_KEY",
    "SUPABASE_BUCKET",
)

_REDACTED = "[redacted]"


class _ScrubArgumentParser(argparse.ArgumentParser):
    """Argparse output is rendered only after scrubbing sensitive env values."""

    def _print_message(self, message: str, file=None, color=None) -> None:  # type: ignore[override]
        if not message:
            return
        if file is None:
            file = sys.stderr
        file.write(_scrub_env_values(message))

    def error(self, message: str) -> None:
        self.print_usage(sys.stderr)
        self.exit(2, f"{self.prog}: error: {_scrub_env_values(message)}\n")


def _build_parser() -> argparse.ArgumentParser:
    parser = _ScrubArgumentParser(description=__doc__)
    mode = parser.add_argument_group("mode")
    mode.add_argument("--apply", action="store_true", help="write changes; default is dry-run")
    mode.add_argument("--dry-run", action="store_true", help="read-only check; mutually exclusive with --apply")
    parser.add_argument("--env-file", type=Path, default=None, help="file of KEY=VALUE lines loaded in memory")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB, help="live HData.db (opened read-only)")
    parser.add_argument("--images-root", type=Path, default=DEFAULT_IMAGES_ROOT, help="local JPEG root")
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="read-only verification report; implies no writes regardless of other flags",
    )
    parser.add_argument("--max-retries", type=int, default=DEFAULT_MAX_RETRIES, help="HTTP retries per request")
    return parser


def _format_count(value: Any) -> str:
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int):
        return f"{value:,}"
    return str(value)


def _safe_print(message: str) -> None:
    """Print rendered output only after scrubbing sensitive env values."""
    print(_scrub_env_values(message))


def _scrub_env_values(message: str) -> str:
    """Replace any occurrences of set sensitive env values with `[redacted]`."""
    values = sorted(
        (
            value
            for key in SENSITIVE_ENV_KEYS
            if (value := os.environ.get(key, ""))
        ),
        key=len,
        reverse=True,
    )
    scrubbed = message
    for value in values:
        scrubbed = scrubbed.replace(value, _REDACTED)
    return scrubbed


def _error_headline(exc: Exception) -> str:
    """First line only; never dump full rows or anything secret."""
    message = _scrub_env_values(str(exc).strip())
    if not message:
        return exc.__class__.__name__
    return message.splitlines()[0]


def _fail(message: str, *, code: int) -> int:
    print(f"error: {_scrub_env_values(message)}", file=sys.stderr)
    return code


def _print_summary(summary: Mapping[str, Any], *, mode: str, count_keys: Sequence[str]) -> None:
    """Human-readable summary of counts only; never environment values."""
    _safe_print(f"mode={mode}")
    for key in count_keys:
        _safe_print(f"{key}={_format_count(summary.get(key, 0))}")

    if mode == "verify-only":
        return

    post_counts = summary.get("post_counts") or {}
    if isinstance(post_counts, Mapping) and post_counts:
        for key in sorted(post_counts):
            _safe_print(f"post_counts.{key}={_format_count(post_counts[key])}")
    else:
        _safe_print("post_counts={}")


def main(argv: Sequence[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)

    if args.dry_run and args.apply:
        return _fail("--dry-run and --apply are mutually exclusive", code=2)

    verify_only = bool(args.verify_only)
    apply = bool(args.apply) and not verify_only

    # Config: env file + required credentials (errors name keys, never values).
    try:
        supabase_admin.require_env(args.env_file)
    except (supabase_admin.AdminError, supabase_admin.RemoteError) as exc:
        return _fail(str(exc), code=2)

    try:
        client = supabase_admin.AdminClient(
            os.environ["SUPABASE_URL"],
            os.environ["SUPABASE_SERVICE_ROLE_KEY"],
            rest_key=os.environ.get("SUPABASE_KEY", ""),
            max_retries=args.max_retries,
        )
    except (supabase_admin.AdminError, supabase_admin.RemoteError) as exc:
        return _fail(_error_headline(exc), code=2)

    try:
        if verify_only:
            summary = supabase_admin.verify_reconciliation(
                client,
                db_path=args.db,
                images_root=args.images_root,
            )
            _print_summary(summary, mode="verify-only", count_keys=VERIFY_COUNT_KEYS)
            return 0

        summary = supabase_admin.run_reconcile(
            client,
            apply=apply,
            db_path=args.db,
            images_root=args.images_root,
            base_url=os.environ["SUPABASE_URL"].rstrip("/"),
        )
        mode = "apply" if apply else "dry-run"
        _print_summary(summary, mode=mode, count_keys=RUN_COUNT_KEYS)
        return 0
    except Exception as exc:
        # CLI boundary: no traceback, raw repr, or unscrubbed runtime output.
        return _fail(_error_headline(exc), code=1)


if __name__ == "__main__":
    raise SystemExit(main())
