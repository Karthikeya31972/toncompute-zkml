"""
inference_node/test_worker_handshake.py
------------------------------------------------------------
End-to-end integration test verifying that node_worker.py
authenticates against backend/server.js (`createMarketplaceServer`
with REQUIRE_ONCHAIN_ESCROW=false), executes tiny_sequential.onnx,
emits proof_generating + task_result, completes the job, and earns
+5 reputationScore (50 -> 55).
------------------------------------------------------------
"""

import asyncio
import json
import os
import subprocess
import sys
import urllib.request
import uuid
from pathlib import Path

import websockets
from nacl.signing import SigningKey

REPO_ROOT = Path(__file__).resolve().parent.parent
WORKER_SCRIPT = Path(__file__).resolve().parent / "node_worker.py"

BACKEND_HARNESS_JS = r"""
const { createMarketplaceServer } = require('./backend/server');

const nodes = new Map();
const jobs = new Map();

const NodeReputation = {
  find() {
    const list = Array.from(nodes.values());
    return {
      sort(spec) {
        const sorted = [...list].sort((a, b) => {
          if (spec.reputationScore && b.reputationScore !== a.reputationScore) {
            return b.reputationScore - a.reputationScore;
          }
          if (spec.validProofs) {
            return b.validProofs - a.validProofs;
          }
          return 0;
        });
        return { lean: async () => sorted };
      },
    };
  },
  findOneAndUpdate({ address }, update, options = {}) {
    let doc = nodes.get(address);
    if (!doc && options.upsert) {
      doc = {
        address,
        gpuModel: 'Unknown GPU',
        vramGb: 0,
        validProofs: 0,
        reputationScore: 50,
        status: 'offline',
        lastSeen: new Date(),
        ...(update.$setOnInsert || {}),
      };
    }
    if (doc) {
      if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc)) {
          doc[k] = (doc[k] || 0) + v;
        }
      }
      if (update.$set) {
        Object.assign(doc, update.$set);
      }
      nodes.set(address, doc);
    }
    return { lean: async () => (doc ? { ...doc } : null) };
  },
};

const InferenceJob = {
  async create(data) {
    if (jobs.has(data.requestId)) {
      const err = new Error('Duplicate key');
      err.code = 11000;
      throw err;
    }
    const doc = { ...data };
    jobs.set(data.requestId, doc);
    return doc;
  },
  async updateOne({ requestId }, update) {
    const doc = jobs.get(requestId);
    if (!doc) return { modifiedCount: 0 };
    if (update.$set) Object.assign(doc, update.$set);
    return { modifiedCount: 1 };
  },
};

const { server, wss } = createMarketplaceServer({
  NodeReputation,
  InferenceJob,
  requireOnchainEscrow: 'false',
  escrowSettler: {
    isConfigured: false,
    getLockedAmount: async () => 500000000n,
    releasePayment: async () => ({ ok: true, simulated: true }),
    refundPayment: async () => ({ ok: true, simulated: true }),
  },
});

server.listen(0, '127.0.0.1', () => {
  console.log('READY ' + server.address().port);
});

process.on('SIGTERM', () => {
  wss.close();
  server.close(() => process.exit(0));
});
"""


def http_get_text(url: str) -> str:
    with urllib.request.urlopen(url, timeout=5) as resp:
        return resp.read().decode("utf-8")


def http_post_json(url: str, payload: dict) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


async def run_test():
    backend_proc = subprocess.Popen(
        ["node", "-e", BACKEND_HARNESS_JS],
        cwd=str(REPO_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    worker_proc = None
    try:
        port = None
        while True:
            line = await asyncio.to_thread(backend_proc.stdout.readline)
            if not line:
                stderr = backend_proc.stderr.read()
                raise RuntimeError(f"Backend exited before READY: {stderr}")
            line = line.strip()
            if line.startswith("READY "):
                port = int(line.split(" ", 1)[1])
                break

        seed_hex = SigningKey.generate().encode().hex()
        worker_address = "0:" + ("12" * 32)
        worker_env = os.environ.copy()
        worker_env.update(
            {
                "WS_URL": f"ws://127.0.0.1:{port}",
                "NODE_PRIVATE_KEY": seed_hex,
                "NODE_TON_ADDRESS": worker_address,
                "NODE_GPU_MODEL": "Test GPU",
                "NODE_VRAM_GB": "4",
                "PYTHONUNBUFFERED": "1",
            }
        )

        worker_proc = subprocess.Popen(
            [sys.executable, str(WORKER_SCRIPT)],
            cwd=str(REPO_ROOT),
            env=worker_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

        # Wait until worker finishes challenge-response auth and shows up in /metrics
        for _ in range(40):
            if worker_proc.poll() is not None:
                out = worker_proc.stdout.read()
                raise RuntimeError(f"Worker exited prematurely:\n{out}")
            metrics_text = http_get_text(f"http://127.0.0.1:{port}/metrics")
            if "marketplace_connected_nodes_total 1" in metrics_text:
                break
            await asyncio.sleep(0.25)
        else:
            out = ""
            try:
                worker_proc.terminate()
                out, _ = worker_proc.communicate(timeout=3)
            except Exception:
                pass
            raise TimeoutError(f"Worker failed to register in /metrics:\n{out}")

        request_id = str(uuid.uuid4())
        seen_events = []

        async with websockets.connect(f"ws://127.0.0.1:{port}") as frontend_ws:
            status, body = http_post_json(
                f"http://127.0.0.1:{port}/inference",
                {
                    "requestId": request_id,
                    "prompt": "[0.5, -0.25, 0.75, 0.1]",
                    "model": "tiny_sequential.onnx",
                    "minVram": 2,
                    "walletAddress": "UQD4nXq7Lm2KpV9sTbR1wZcJ6hY3uGfA8oEe5WiNtKyB0xMd",
                },
            )
            assert status == 202, f"Expected HTTP 202, got {status}: {body}"

            completed_event = None
            deadline = asyncio.get_event_loop().time() + 15.0
            while asyncio.get_event_loop().time() < deadline:
                remaining = max(0.1, deadline - asyncio.get_event_loop().time())
                raw = await asyncio.wait_for(frontend_ws.recv(), timeout=remaining)
                msg = json.loads(raw)
                if msg.get("requestId") != request_id:
                    continue
                seen_events.append(msg["event"])
                if msg["event"] == "task_completed":
                    completed_event = msg
                    break
                if msg["event"] == "task_slashed":
                    raise AssertionError(f"Task was slashed: {msg}")

        assert completed_event is not None, f"Timed out waiting for task_completed; saw {seen_events}"
        assert "escrow_locked" in seen_events, f"Missing escrow_locked in {seen_events}"
        assert "task_dispatched" in seen_events, f"Missing task_dispatched in {seen_events}"
        assert "proof_generating" in seen_events, f"Missing proof_generating in {seen_events}"
        assert completed_event["workerAddress"] == worker_address
        assert completed_event["proofHash"].startswith("0x") and len(completed_event["proofHash"]) == 66
        parsed_result = json.loads(completed_event["result"])
        assert isinstance(parsed_result, list) and len(parsed_result) == 1

        leaderboard = json.loads(http_get_text(f"http://127.0.0.1:{port}/api/leaderboard"))
        assert len(leaderboard) == 1
        node = leaderboard[0]
        assert node["address"] == worker_address
        assert node["reputationScore"] == 55, f"Expected reputationScore 55, got {node['reputationScore']}"
        assert node["validProofs"] == 1, f"Expected validProofs 1, got {node['validProofs']}"

        print(
            f"[PASS] End-to-end handshake + tiny_sequential.onnx verified: "
            f"events={seen_events}, result={parsed_result}, reputationScore={node['reputationScore']}"
        )

    finally:
        if worker_proc is not None and worker_proc.poll() is None:
            worker_proc.terminate()
            try:
                worker_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker_proc.kill()
        if backend_proc.poll() is None:
            backend_proc.terminate()
            try:
                backend_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                backend_proc.kill()


if __name__ == "__main__":
    asyncio.run(run_test())
