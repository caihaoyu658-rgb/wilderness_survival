"""SQLite 备份与离线恢复。只生成新文件，不覆盖运行中的库。"""
import argparse
import json
import os
import re
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


def check(db):
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("数据库完整性检查失败")
    if db.execute("PRAGMA user_version").fetchone() != (1,):
        raise ValueError("不是当前版本的游戏存档")
    count = 0
    for name, data in db.execute("SELECT username,payload FROM accounts"):
        record = json.loads(data)
        if not name or record.get("username") != name or not record.get("hash") or not record.get("salt"):
            raise ValueError("账号数据不完整")
        for currency in ("gold", "diamonds"):
            if type(record.get(currency)) is not int or not 0 <= record[currency] <= 9007199254740991:
                raise ValueError("账号余额无效")
        count += 1
    return count


def copy_db(source, target):
    if not source.is_file() or source.suffix != ".sqlite3" or target.suffix != ".sqlite3":
        raise ValueError("请指定存在的源库和 .sqlite3 格式的目标文件")
    if target.exists() or target.is_symlink():
        raise FileExistsError("禁止覆盖已有数据库，请选择新文件")
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=target.parent, prefix=".snapshot-", suffix=".tmp")
    os.close(fd)
    try:
        uri = source.resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as src, closing(sqlite3.connect(name)) as dst:
            src.backup(dst, pages=128, sleep=0.05)
            count = check(dst)
        # 同目录原子发布。Windows 的 rename 拒绝覆盖已有文件，也适用于禁用硬链接的目录。
        # 在 POSIX 系统上 rename 会覆盖目标，使用 link 保证并发恢复时仍只创建新文件。
        if os.name == "nt":
            os.rename(name, target)
        else:
            os.link(name, target)
        print(f"通过完整性检查，账号数 {count}，文件 {target}")
    finally:
        Path(name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["backup", "restore"])
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--keep", type=int, default=14)
    args = parser.parse_args()
    if args.action == "restore":
        copy_db(args.source, args.destination)
        return
    if args.keep < 2 or args.destination.resolve() == args.source.resolve().parent:
        parser.error("备份须放入独立目录，至少保留两份")
    label = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    copy_db(args.source, args.destination / f"accounts-{label}.sqlite3")
    snapshots = sorted(p for p in args.destination.iterdir()
                       if re.fullmatch(r"accounts-\d{8}T\d{12}Z\.sqlite3", p.name)
                       and p.is_file() and not p.is_symlink())
    for old in snapshots[:-args.keep]:
        old.unlink()


if __name__ == "__main__":
    main()
