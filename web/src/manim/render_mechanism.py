"""Render one talk-slides asset, reusing verified outputs on subsequent builds."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from importlib.metadata import version


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("--clip", action="store_true")
    args = parser.parse_args()
    renderer = Path(__file__).with_name("slide_diagrams.py").resolve()
    # The guard is per output directory: simultaneous builds of this asset coalesce.
    with Path(".mechanism.lock").open("a") as lock:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        spec, source = args.spec.resolve(), args.source.resolve()
        key = [digest(path) for path in (spec, source, renderer)]
        key.extend([sys.prefix, sys.version])
        key.append(version("manim"))
        outputs = ["mechanism.png"]
        if args.clip:
            outputs.append("mechanism.webm")
        manifest = Path(".mechanism-cache.json")
        try:
            state = json.loads(manifest.read_text())
            if state["key"] == key and all(digest(Path(name)) == state["files"][name] for name in outputs):
                print("Reused " + ", ".join(outputs))
                return
        except (OSError, ValueError, KeyError, TypeError):
            pass

        with tempfile.TemporaryDirectory(dir=".") as temp:
            work = Path(temp)
            cmd = [sys.executable, "-B", str(renderer), str(spec), str(source)]
            if args.clip:
                cmd.append("--clip")
            env = {**os.environ, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "MKL_NUM_THREADS": "1"}
            if hasattr(os, "sched_getaffinity"):
                # Restrict the renderer and encoder children, including native threads.
                os.sched_setaffinity(0, {min(os.sched_getaffinity(0))})
            subprocess.run(cmd, cwd=work, env=env, check=True)
            files = {name: digest(work / name) for name in outputs}
            stamp = work / "manifest.json"
            stamp.write_text(json.dumps({"key": key, "files": files}))
            for name in outputs:
                (work / name).replace(name)
            stamp.replace(manifest)
        print("Rendered " + ", ".join(outputs))


if __name__ == "__main__":
    main()
