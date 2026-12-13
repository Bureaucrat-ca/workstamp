#!/usr/bin/env python3
"""Sync .env with AWS Secrets Manager (copied from Lucky Lynx; secret workstamp/env).

Run: uv run --with boto3 --with pydantic python scripts/sync_env_secrets.py
"""

import argparse
import hashlib
import json
import sys
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from typing import Any

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, Field


def say(text: str = "") -> None:
    sys.stdout.write(text + "\n")


def format_env_line(key: str, value: str) -> str:
    if "\n" in value:
        escaped = value.replace("\n", "\\n")
        return f'{key}="{escaped}"'
    # A value with embedded double quotes (e.g. an inline service-account JSON) must be
    # single-quoted or the `uv --env-file` parser mangles it; JSON never contains a single quote.
    if '"' in value and "'" not in value:
        return f"{key}='{value}'"
    return f"{key}={value}"


def parse_env(text: str) -> dict[str, str]:
    values = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":  # noqa: PLR2004 - a quoted value has two quote marks
            value = value[1:-1]
            if raw.strip().split("=", 1)[1].startswith('"'):
                value = value.replace("\\n", "\n")
        values[key.strip()] = value
    return values


class ConflictStrategy(StrEnum):
    ABORT = "abort"
    LOCAL = "local"
    REMOTE = "remote"
    MANUAL = "manual"


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


class SecretMetadata(BaseModel):
    timestamp: str
    hash: str

    @classmethod
    def create(cls, value: str) -> "SecretMetadata":
        return cls(timestamp=datetime.now(UTC).isoformat(), hash=digest(value))


class SecretsStore(BaseModel):
    secrets: dict[str, SecretMetadata] = Field(default_factory=dict)
    last_sync: str = Field(default_factory=lambda: datetime.now(UTC).isoformat())


class Outcome(StrEnum):
    ADDED = "added"
    UPDATED = "updated"
    UNCHANGED = "unchanged"
    DELETED_REMOTELY = "deleted remotely"
    DELETED_LOCALLY = "deleted locally"
    CONFLICT = "conflict"


@dataclass(frozen=True)
class Decision:
    outcome: Outcome
    value: str | None
    from_remote: bool = False


def decide(local: str | None, remote: str | None, last_hash: str | None) -> Decision:
    local_changed = (digest(local) if local else None) != last_hash
    remote_changed = (digest(remote) if remote else None) != last_hash
    if not remote:
        return Decision(Outcome.ADDED if local_changed else Outcome.DELETED_REMOTELY, local)
    if not local:
        outcome = Outcome.ADDED if remote_changed else Outcome.DELETED_LOCALLY
        return Decision(outcome, remote, from_remote=True)
    if local == remote:
        return Decision(Outcome.UNCHANGED, local)
    if local_changed and not remote_changed:
        return Decision(Outcome.UPDATED, local)
    if remote_changed and not local_changed:
        return Decision(Outcome.UPDATED, remote, from_remote=True)
    return Decision(Outcome.CONFLICT, None)


class SyncResult(BaseModel):
    added: list[str] = Field(default_factory=list)
    updated: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    unchanged: list[str] = Field(default_factory=list)

    def record(self, key: str, outcome: Outcome) -> None:
        if outcome is Outcome.ADDED:
            self.added.append(key)
        elif outcome is Outcome.UNCHANGED:
            self.unchanged.append(key)
        elif outcome is Outcome.CONFLICT:
            self.conflicts.append(key)
        elif outcome is Outcome.UPDATED:
            self.updated.append(key)
        else:
            self.updated.append(f"{key} ({outcome})")


def resolve_manually(key: str, local: str, remote: str) -> str:
    say(f"\n⚠ Conflict for key: {key}")
    say(f"  Local:  {local}")
    say(f"  Remote: {remote}")
    say("\n  [1] Use local\n  [2] Use remote\n  [3] Enter new value")
    while True:
        choice = input("\nChoice: ").strip()
        if choice in {"1", "2", "3"}:
            return {"1": local, "2": remote}.get(choice) or input("New value: ").strip()
        say("Invalid choice")


class EnvSecretsSync:
    def __init__(self, secret_name: str, env_file: Path = Path(".env")) -> None:
        self.secret_name = secret_name
        self.env_file = env_file
        self.meta_secret_name = f"{secret_name}/meta"
        self.client: Any = boto3.client("secretsmanager")
        self.local_meta_file = env_file.parent / ".env.meta.json"

    def _load_local_env(self) -> dict[str, str]:
        if not self.env_file.exists():
            raise FileNotFoundError(f"{self.env_file} not found")
        return parse_env(self.env_file.read_text())

    def _load_local_store(self) -> SecretsStore:
        if not self.local_meta_file.exists():
            return SecretsStore()
        return SecretsStore.model_validate_json(self.local_meta_file.read_text())

    def _get(self, secret_id: str) -> str | None:
        try:
            response = self.client.get_secret_value(SecretId=secret_id)
        except self.client.exceptions.ResourceNotFoundException:
            return None
        text: str = response["SecretString"]
        return text

    def _put(self, secret_id: str, text: str) -> None:
        try:
            self.client.update_secret(SecretId=secret_id, SecretString=text)
        except self.client.exceptions.ResourceNotFoundException:
            self.client.create_secret(Name=secret_id, SecretString=text)

    def _remote_values(self) -> dict[str, str]:
        text = self._get(self.secret_name)
        if text is None:
            return {}
        data = json.loads(text)
        if "secrets" in data:
            return {k: v["value"] for k, v in data["secrets"].items() if "value" in v}
        return {k: v for k, v in data.items() if isinstance(v, str)}

    def _remote_store(self) -> SecretsStore:
        text = self._get(self.meta_secret_name)
        return SecretsStore.model_validate_json(text) if text else SecretsStore()

    def _write_env(self, values: dict[str, str]) -> None:
        lines = [format_env_line(key, value) for key, value in sorted(values.items())]
        self.env_file.write_text("\n".join(lines) + "\n")

    def _choose(self, key: str, local: str, remote: str, strategy: ConflictStrategy) -> str:
        if strategy in {ConflictStrategy.ABORT, ConflictStrategy.LOCAL}:
            return local
        if strategy is ConflictStrategy.REMOTE:
            return remote
        return resolve_manually(key, local, remote)

    def sync(self, strategy: ConflictStrategy = ConflictStrategy.ABORT) -> SyncResult:
        local_values, remote_values = self._load_local_env(), self._remote_values()
        last, remote_store = self._load_local_store(), self._remote_store()
        result, new_values, new_store = SyncResult(), {}, SecretsStore()
        for key in sorted(set(local_values) | set(remote_values)):
            local, remote = local_values.get(key), remote_values.get(key)
            meta = last.secrets.get(key)
            decision = decide(local, remote, meta.hash if meta else None)
            result.record(key, decision.outcome)
            value = decision.value
            if decision.outcome is Outcome.CONFLICT and local is not None and remote is not None:
                value = self._choose(key, local, remote, strategy)
            if value is None or decision.outcome in {
                Outcome.DELETED_LOCALLY,
                Outcome.DELETED_REMOTELY,
            }:
                continue
            new_values[key] = value
            keep = decision.from_remote and key in remote_store.secrets
            new_store.secrets[key] = (
                remote_store.secrets[key] if keep else SecretMetadata.create(value)
            )
        if result.conflicts and strategy is ConflictStrategy.ABORT:
            return result
        self._write_env(new_values)
        self._put(self.secret_name, json.dumps(new_values))
        new_store.last_sync = datetime.now(UTC).isoformat()
        self._put(self.meta_secret_name, new_store.model_dump_json(indent=2))
        self.local_meta_file.write_text(new_store.model_dump_json(indent=2))
        return result

    def pull(self) -> None:
        remote_values = self._remote_values()
        if not remote_values:
            say("No secrets found in remote store")
            return
        self._write_env(remote_values)
        store = SecretsStore(
            secrets={k: SecretMetadata.create(v) for k, v in remote_values.items()}
        )
        self.local_meta_file.write_text(store.model_dump_json(indent=2))
        say(f"✓ Pulled {len(remote_values)} secrets to {self.env_file}")


def print_result(result: SyncResult) -> None:
    say("\n" + "=" * 60)
    for mark, label, keys in (
        ("✓", "Added", result.added),
        ("↑", "Updated", result.updated),
        ("=", "Unchanged", result.unchanged),
        ("⚠", "Conflicts", result.conflicts),
    ):
        if keys:
            say(f"{mark} {label} ({len(keys)}): {', '.join(keys)}")
    say("=" * 60)


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync .env with AWS Secrets Manager")
    parser.add_argument("--secret-name", default="workstamp/env")
    parser.add_argument("--env-file", type=Path, default=Path(".env"))
    parser.add_argument(
        "--strategy",
        type=ConflictStrategy,
        default=ConflictStrategy.ABORT,
        choices=list(ConflictStrategy),
    )
    parser.add_argument("--pull", action="store_true")
    args = parser.parse_args()
    try:
        syncer = EnvSecretsSync(secret_name=args.secret_name, env_file=args.env_file)
        if args.pull:
            syncer.pull()
            return
        result = syncer.sync(strategy=args.strategy)
    except (BotoCoreError, ClientError, FileNotFoundError, ValueError) as error:
        say(f"\nError: {error}")
        sys.exit(1)
    print_result(result)
    if result.conflicts and args.strategy is ConflictStrategy.ABORT:
        say("\n⚠ Aborted due to conflicts. Use --strategy to resolve.")
        sys.exit(1)
    say("\n✓ Sync complete")


if __name__ == "__main__":
    main()
