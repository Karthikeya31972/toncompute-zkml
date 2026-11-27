"""
inference_node/node_worker.py
------------------------------------------------------------
Python inference worker that connects to the Node.js
backend via WebSocket, authenticates using a server-issued
nonce + Ed25519 signature, runs local ONNX inference, and
submits verifiable task results.
------------------------------------------------------------
"""

import asyncio
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import numpy as np
import psutil
import websockets
from nacl.encoding import HexEncoder
from nacl.signing import SigningKey

try:
    import onnxruntime as ort
except ImportError:
    ort = None


# ---------------------------------------------------------------------
# PyInstaller Resource Path Helper
# ---------------------------------------------------------------------
def get_resource_path(relative_path: str) -> str:
    """Get absolute path to resource, works for dev and for PyInstaller."""
    if hasattr(sys, "_MEIPASS"):
        return os.path.join(sys._MEIPASS, relative_path)
    return os.path.join(os.path.abspath(os.path.dirname(__file__)), relative_path)


def get_base_dir() -> Path:
    """Get the base working directory for runtime files (like .env)."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


# ---------------------------------------------------------------------
# Interactive Setup: Check and prompt for .env
# ---------------------------------------------------------------------
def ensure_env_configuration():
    base_dir = get_base_dir()
    env_file = base_dir / ".env"

    # Try loading existing .env if present
    if env_file.exists():
        with open(env_file, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    k, v = k.strip(), v.strip().strip('"').strip("'")
                    if k and k not in os.environ:
                        os.environ[k] = v

    priv_key = os.getenv("NODE_PRIVATE_KEY", "").strip()
    ton_addr = os.getenv("NODE_TON_ADDRESS", "").strip()

    # If missing in environment or file, prompt interactively
    if not priv_key or not ton_addr:
        print("==================================================")
        print("  AI Inference Marketplace — Node Worker Setup")
        print("==================================================")
        print("Configuration file (.env) was not found or is incomplete.")
        print("Please provide your node credentials.\n")

        while not priv_key:
            priv_key = input("Paste your NODE_PRIVATE_KEY (64-char hex Ed25519 seed): ").strip()
            if not priv_key:
                print("Private key cannot be empty. Please try again.")

        while not ton_addr:
            ton_addr = input("Paste your NODE_TON_ADDRESS (e.g., EQ... or UQ...): ").strip()
            if not ton_addr:
                print("TON address cannot be empty. Please try again.")

        ws_url = os.getenv("WS_URL", "ws://127.0.0.1:5000")

        # Save to .env
        env_content = (
            f"# Generated Node Worker Configuration\n"
            f"WS_URL={ws_url}\n"
            f"NODE_PRIVATE_KEY={priv_key}\n"
            f"NODE_TON_ADDRESS={ton_addr}\n"
        )
        try:
            with open(env_file, "w", encoding="utf-8") as f:
                f.write(env_content)
            print(f"\n[Config] Successfully saved credentials to {env_file}")
        except Exception as e:
            print(f"\n[Warning] Could not write .env file ({e}), continuing in-memory.")

        os.environ["NODE_PRIVATE_KEY"] = priv_key
        os.environ["NODE_TON_ADDRESS"] = ton_addr
        print("Setup complete! Proceeding to connect...\n")


def build_worker_ws_url(raw_url: str) -> str:
    """Append `?role=worker` to WS_URL so backend/server.js immediately issues auth_challenge."""
    parsed = urlparse(raw_url.strip() or "ws://127.0.0.1:5000")
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))
    query.setdefault("role", "worker")
    return urlunparse(parsed._replace(query=urlencode(query)))


# ---------------------------------------------------------------------
# Hardware detection - GPU model & VRAM (sent during auth handshake)
# ---------------------------------------------------------------------
def detect_gpu() -> dict:
    """
    Attempt to detect NVIDIA GPU info via nvidia-smi or PyTorch CUDA.
    Returns {"gpuModel": str, "vramGb": float} matching backend/server.js.
    """
    env_gpu = os.getenv("NODE_GPU_MODEL", "").strip()
    env_vram = os.getenv("NODE_VRAM_GB", "").strip()
    if env_gpu and env_vram:
        return {"gpuModel": env_gpu, "vramGb": float(env_vram)}

    gpu_model = env_gpu or "cpu-only"
    vram_gb = float(env_vram) if env_vram else None

    # Method 1: nvidia-smi (works even without torch)
    try:
        result = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if result.returncode == 0 and result.stdout.strip():
            line = result.stdout.strip().split("\n")[0]
            parts = [p.strip() for p in line.split(",")]
            detected_model = parts[0]
            vram_mb = int(parts[1]) if len(parts) > 1 else 0
            return {
                "gpuModel": env_gpu or detected_model,
                "vramGb": vram_gb if vram_gb is not None else round(vram_mb / 1024, 2),
            }
    except (FileNotFoundError, subprocess.TimeoutExpired, ValueError):
        pass

    # Method 2: PyTorch CUDA
    try:
        import torch

        if torch.cuda.is_available():
            props = torch.cuda.get_device_properties(0)
            total_bytes = getattr(props, "total_memory", getattr(props, "total_mem", 0))
            return {
                "gpuModel": env_gpu or torch.cuda.get_device_name(0),
                "vramGb": vram_gb if vram_gb is not None else round(total_bytes / (1024**3), 2),
            }
    except Exception:
        pass

    # Method 3: CPU fallback allocates minimal 2 GB capacity for tiny_sequential.onnx when RAM >= 4 GB.
    if vram_gb is None:
        ram_gb = psutil.virtual_memory().total / (1024**3)
        vram_gb = 2.0 if ram_gb >= 4.0 else 0.0

    return {"gpuModel": gpu_model, "vramGb": vram_gb}


# ---------------------------------------------------------------------
# Local ONNX inference & proof hash generation
# ---------------------------------------------------------------------
_onnx_session = None
_onnx_model_digest = None


def _get_onnx_session(model_path: str):
    global _onnx_session, _onnx_model_digest
    if _onnx_session is None:
        if ort is None:
            raise RuntimeError("onnxruntime is not installed")
        with open(model_path, "rb") as model_file:
            _onnx_model_digest = hashlib.sha256(model_file.read()).hexdigest()
        _onnx_session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    return _onnx_session, _onnx_model_digest


def _prompt_to_input_tensor(prompt: str, shape: list) -> np.ndarray:
    """Convert either a JSON float array or arbitrary prompt text into the ONNX tensor shape."""
    target_shape = [dim if isinstance(dim, int) and dim > 0 else 1 for dim in shape]
    needed = int(np.prod(target_shape))

    try:
        parsed = json.loads(prompt)
        if isinstance(parsed, list) and all(isinstance(v, (int, float)) for v in parsed):
            padded = (list(parsed) + [0.0] * needed)[:needed]
            return np.array(padded, dtype=np.float32).reshape(target_shape)
    except (json.JSONDecodeError, TypeError, ValueError):
        pass

    digest = hashlib.sha256(prompt.encode("utf-8")).digest()
    values = [((digest[i % len(digest)] / 127.5) - 1.0) for i in range(needed)]
    return np.array(values, dtype=np.float32).reshape(target_shape)


def _compute_proof_hash(request_id: str, model_name: str, model_digest: str, output_data) -> str:
    commitment = json.dumps(
        {
            "requestId": request_id,
            "model": model_name,
            "modelSha256": model_digest,
            "output": output_data,
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return f"0x{hashlib.sha256(commitment).hexdigest()}"


def _run_onnx_sync(model_path: str, request_id: str, prompt: str, model_name: str):
    session, model_digest = _get_onnx_session(model_path)
    input_meta = session.get_inputs()[0]
    input_tensor = _prompt_to_input_tensor(prompt, list(input_meta.shape))
    outputs = session.run(None, {input_meta.name: input_tensor})
    serialized_output = [round(float(val), 6) for val in outputs[0].flatten().tolist()]
    proof_hash = _compute_proof_hash(request_id, model_name, model_digest, serialized_output)
    return json.dumps(serialized_output), proof_hash


async def run_local_inference(
    request_id: str,
    prompt: str,
    model: str,
    model_path: str,
) -> tuple[str, str]:
    """Run local ONNX inference for tiny_sequential.onnx or simulated fallback for LLM prompts."""
    if model.endswith(".onnx") or os.path.exists(model_path):
        if ort is not None and os.path.exists(model_path):
            return await asyncio.to_thread(_run_onnx_sync, model_path, request_id, prompt, model)

    await asyncio.sleep(0.2)
    output = f"[{model}] Processed: {prompt}"
    proof_hash = _compute_proof_hash(request_id, model, "simulated", output)
    return output, proof_hash


# ---------------------------------------------------------------------
# Auth handshake: respond to the server's nonce challenge
# ---------------------------------------------------------------------
async def handle_auth_challenge(
    ws,
    nonce: str,
    signing_key: SigningKey,
    public_key_hex: str,
    ton_address: str,
    gpu_info: dict,
) -> bool:
    """
    Sign the raw UTF-8 `nonce` string with Ed25519 and send `worker_auth`
    matching backend/server.js (`verifyWorkerAuth`).
    """
    signed = signing_key.sign(nonce.encode("utf-8"))
    signature_hex = signed.signature.hex()

    auth_payload = json.dumps(
        {
            "type": "worker_auth",
            "address": ton_address,
            "publicKey": public_key_hex,
            "signature": signature_hex,
            "gpuModel": gpu_info["gpuModel"],
            "vramGb": gpu_info["vramGb"],
        }
    )
    await ws.send(auth_payload)
    print(f"[Auth] Sent worker_auth (pubkey={public_key_hex[:16]}...)")

    try:
        reply_raw = await asyncio.wait_for(ws.recv(), timeout=10)
        reply = json.loads(reply_raw)
        if reply.get("type") == "auth_ok":
            print(
                f"[Auth] Authenticated as {reply.get('address')} "
                f"(reputation={reply.get('reputationScore')})"
            )
            return True

        print(f"[Auth] Rejected: {reply}")
        return False
    except asyncio.TimeoutError:
        print("[Auth] Timed out waiting for auth_ok")
        return False


def load_worker_settings() -> dict:
    """Load validated worker credentials, WS URL, and hardware metadata."""
    ws_url = build_worker_ws_url(os.getenv("WS_URL", "ws://127.0.0.1:5000"))

    priv_key_hex = os.getenv("NODE_PRIVATE_KEY", "").strip()
    if not priv_key_hex:
        print("[FATAL] NODE_PRIVATE_KEY env var not set (64-char hex Ed25519 seed)")
        sys.exit(1)

    ton_address = os.getenv("NODE_TON_ADDRESS", "").strip()
    if not ton_address:
        print("[FATAL] NODE_TON_ADDRESS env var not set")
        sys.exit(1)

    signing_key = SigningKey(bytes.fromhex(priv_key_hex))
    public_key_hex = signing_key.verify_key.encode(encoder=HexEncoder).decode()
    gpu_info = detect_gpu()
    model_path = get_resource_path("tiny_sequential.onnx")

    print(f"[HW] Detected GPU: {gpu_info['gpuModel']}, VRAM: {gpu_info['vramGb']} GB")
    return {
        "ws_url": ws_url,
        "signing_key": signing_key,
        "public_key_hex": public_key_hex,
        "ton_address": ton_address,
        "gpu_info": gpu_info,
        "model_path": model_path,
    }


async def heartbeat_loop(ws, interval_seconds: float = 30.0):
    try:
        while True:
            await asyncio.sleep(interval_seconds)
            await ws.send(json.dumps({"type": "heartbeat"}))
    except asyncio.CancelledError:
        return


# ---------------------------------------------------------------------
# Main event loop
# ---------------------------------------------------------------------
async def run_worker(settings: dict | None = None):
    if settings is None:
        settings = load_worker_settings()

    ws_url = settings["ws_url"]
    signing_key = settings["signing_key"]
    public_key_hex = settings["public_key_hex"]
    ton_address = settings["ton_address"]
    gpu_info = settings["gpu_info"]
    model_path = settings["model_path"]

    reconnect_delay = 2

    while True:
        heartbeat_task = None
        try:
            print(f"[WS] Connecting to {ws_url} ...")
            async with websockets.connect(ws_url) as ws:
                first_msg_raw = await asyncio.wait_for(ws.recv(), timeout=10)
                first_msg = json.loads(first_msg_raw)

                if first_msg.get("type") != "auth_challenge":
                    await ws.send(json.dumps({"type": "worker_hello"}))
                    first_msg_raw = await asyncio.wait_for(ws.recv(), timeout=10)
                    first_msg = json.loads(first_msg_raw)

                if first_msg.get("type") != "auth_challenge":
                    print(f"[Auth] Expected auth_challenge, got: {first_msg.get('type')}")
                    continue

                nonce = first_msg["nonce"]
                print(f"[Auth] Received challenge nonce: {nonce[:16]}...")

                authenticated = await handle_auth_challenge(
                    ws, nonce, signing_key, public_key_hex, ton_address, gpu_info
                )
                if not authenticated:
                    print("[Auth] Authentication failed - reconnecting...")
                    continue

                reconnect_delay = 2
                heartbeat_task = asyncio.create_task(heartbeat_loop(ws))

                async for msg_raw in ws:
                    msg = json.loads(msg_raw)
                    msg_type = msg.get("type")

                    if msg_type == "heartbeat":
                        await ws.send(json.dumps({"type": "heartbeat"}))
                        continue

                    if msg_type == "task_assign":
                        request_id = msg["requestId"]
                        prompt = msg.get("prompt", "")
                        model = msg.get("model", "tiny_sequential.onnx")
                        print(f"[Task] Received task_assign {request_id} (model={model})")

                        await ws.send(
                            json.dumps(
                                {
                                    "type": "proof_generating",
                                    "requestId": request_id,
                                }
                            )
                        )

                        result, proof_hash = await run_local_inference(
                            request_id, prompt, model, model_path
                        )

                        await ws.send(
                            json.dumps(
                                {
                                    "type": "task_result",
                                    "requestId": request_id,
                                    "result": result,
                                    "proofHash": proof_hash,
                                }
                            )
                        )
                        print(f"[Task] Sent task_result for {request_id} (proof={proof_hash[:18]}...)")

        except websockets.exceptions.ConnectionClosedError as e:
            print(f"[WS] Connection closed: {e}")
        except ConnectionRefusedError:
            print("[WS] Connection refused - is the backend running?")
        except asyncio.TimeoutError:
            print("[WS] Timed out waiting for server")
        except Exception as e:
            print(f"[WS] Unexpected error: {e}")
        finally:
            if heartbeat_task is not None:
                heartbeat_task.cancel()

        print(f"[WS] Reconnecting in {reconnect_delay}s ...")
        await asyncio.sleep(reconnect_delay)
        reconnect_delay = min(reconnect_delay * 2, 60)


def main():
    ensure_env_configuration()
    settings = load_worker_settings()
    asyncio.run(run_worker(settings))


if __name__ == "__main__":
    main()
