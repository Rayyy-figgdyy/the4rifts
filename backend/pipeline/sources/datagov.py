"""Download helper for data.gov.sg datasets."""

from pathlib import Path

import requests

POLL_URL = "https://api-open.data.gov.sg/v1/public/api/datasets/{dataset_id}/poll-download"

# data.gov.sg rejects Python's default user agent with HTTP 403.
HEADERS = {"User-Agent": "the4rifts-pipeline/0.1"}


def download_dataset(dataset_id: str, dest: Path, force: bool = False) -> Path:
    """Download a data.gov.sg dataset file to `dest`. Skips if it already exists."""
    if dest.exists() and not force:
        return dest

    resp = requests.get(POLL_URL.format(dataset_id=dataset_id), headers=HEADERS, timeout=30)
    resp.raise_for_status()
    body = resp.json()
    if body.get("code") != 0 or "url" not in body.get("data", {}):
        raise RuntimeError(f"data.gov.sg did not return a download URL for {dataset_id}: {body}")

    file_resp = requests.get(body["data"]["url"], headers=HEADERS, timeout=120)
    file_resp.raise_for_status()

    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(file_resp.content)
    return dest
