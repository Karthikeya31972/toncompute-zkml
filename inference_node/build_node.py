#!/usr/bin/env python3
"""
inference_node/build_node.py
------------------------------------------------------------
PyInstaller build script to bundle node_worker.py,
tiny_sequential.onnx, and lightweight runtime dependencies
(onnxruntime, numpy, PyNaCl, websockets, psutil, dotenv)
into a fast-starting standalone executable.
------------------------------------------------------------
"""

import platform
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
WORKER_SCRIPT = BASE_DIR / "node_worker.py"
ONNX_MODEL = BASE_DIR / "tiny_sequential.onnx"
DIST_DIR = BASE_DIR / "dist"
BUILD_DIR = BASE_DIR / "build"

EXCLUDED_MODULES = [
    "torch",
    "torchvision",
    "torchaudio",
    "transformers",
    "scipy",
    "pandas",
    "matplotlib",
    "sklearn",
    "bitsandbytes",
    "tensorflow",
    "keras",
    "PIL",
    "cv2",
    "IPython",
    "jupyter",
]


def build():
    print("==================================================")
    print("  Building AI Inference Node Standalone Executable")
    print("==================================================")
    print(f"Platform: {platform.system()} ({platform.machine()})")
    print(f"Source:   {WORKER_SCRIPT}")
    print(f"ONNX:     {ONNX_MODEL}")

    if not ONNX_MODEL.exists():
        print(f"[ERROR] Required ONNX model not found at {ONNX_MODEL}")
        sys.exit(1)

    sep = ";" if platform.system() == "Windows" else ":"
    data_arg = f"{ONNX_MODEL}{sep}."

    hidden_imports = [
        "websockets",
        "websockets.legacy",
        "websockets.legacy.client",
        "nacl",
        "nacl.signing",
        "nacl.encoding",
        "psutil",
        "dotenv",
        "numpy",
        "onnxruntime",
        "json",
        "asyncio",
    ]

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--name=inference_node",
        "--onefile",
        "--console",
        f"--add-data={data_arg}",
        f"--distpath={DIST_DIR}",
        f"--workpath={BUILD_DIR}",
        f"--specpath={BUILD_DIR}",
        "--clean",
    ]

    for mod in EXCLUDED_MODULES:
        cmd.append(f"--exclude-module={mod}")

    for hi in hidden_imports:
        cmd.append(f"--hidden-import={hi}")

    cmd.append("--collect-all=nacl")
    cmd.append("--collect-submodules=websockets")
    cmd.append("--collect-submodules=onnxruntime")
    cmd.append("--collect-binaries=onnxruntime")
    cmd.append("--collect-data=onnxruntime")

    cmd.append(str(WORKER_SCRIPT))

    print("\nRunning command:")
    print(" ".join(cmd))
    print("\n[Build] Compiling single executable with PyInstaller...")

    try:
        subprocess.run(cmd, check=True)
        exe_name = "inference_node.exe" if platform.system() == "Windows" else "inference_node"
        output_path = DIST_DIR / exe_name
        print("\n==================================================")
        print("  Build Successful!")
        print(f"  Executable location: {output_path}")
        print("==================================================")
    except subprocess.CalledProcessError as e:
        print(f"\n[ERROR] PyInstaller build failed with return code {e.returncode}")
        sys.exit(e.returncode)


if __name__ == "__main__":
    build()
