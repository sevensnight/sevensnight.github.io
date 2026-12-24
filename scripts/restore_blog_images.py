"""核对博客的 10 张封面和 2 张插图，可选恢复缺失的原图。"""

import argparse
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
IMAGES = (
    "public/images/Cryptography Knowledge Overview/Pasted image 20250731163548.png",
    "public/images/Cryptography Knowledge Overview/Pasted image 20250801203401.png",
    "src/content/posts/Common_Prime_RSA/1.png",
    "src/content/posts/Cryptography Knowledge Overview/1.png",
    "src/content/posts/MITM/1.png",
    "src/content/posts/ROCA/1.png",
    "src/content/posts/RSA数论合集/1.png",
    "src/content/posts/Stereotyped messages attack/1.png",
    "src/content/posts/two_squares/1.png",
    "src/content/posts/基于多项式上的RSA加密/1.png",
    "src/content/posts/威尔逊定理/1.png",
    "src/content/posts/离散对数/1.png",
)


def git(*args):
    return subprocess.check_output(
        ["git", "--no-optional-locks", "--literal-pathspecs", *args], cwd=ROOT
    )


def entries(*args):
    result = {}
    for record in git(*args, "--", *IMAGES).split(b"\0"):
        if record:
            meta, name = record.split(b"\t", 1)
            result[name.decode("utf-8")] = meta.decode("ascii").split()
    return result


def check(name, head, index, restore):
    if name not in head:
        return "当前版本已无此图，跳过"
    mode, kind, oid = head[name]
    if kind != "blob" or mode not in ("100644", "100755"):
        return "当前版本不是普通文件，跳过"
    if index.get(name) != [mode, oid, "0"]:
        return "索引有差异或冲突，跳过"

    path = ROOT / name
    if path.is_symlink() or path.parent.resolve() != path.parent:
        return "路径含链接，跳过"
    missing = not path.exists()
    if missing:
        if not restore:
            return "缺失"
        data = git("cat-file", "blob", oid)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as output:
            output.write(data)
    if not path.is_file():
        return "本地路径不是普通文件，跳过"
    if git("hash-object", "--no-filters", "--", name).decode().strip() != oid:
        return "内容不同，保留本地文件"
    return "已恢复" if missing else "一致"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--restore-missing", action="store_true", help="只补回缺失的图片")
    args = parser.parse_args()
    head = entries("ls-tree", "-z", "HEAD")
    index = entries("ls-files", "--stage", "-z")
    passed = 0
    for name in IMAGES:
        try:
            status = check(name, head, index, args.restore_missing)
        except (OSError, subprocess.CalledProcessError) as error:
            status = f"检查失败（{error}）"
        print(f"[{status}] {name}")
        passed += status in ("一致", "已恢复")
    print(f"校验通过 {passed}/{len(IMAGES)}")
    return int(passed != len(IMAGES))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
