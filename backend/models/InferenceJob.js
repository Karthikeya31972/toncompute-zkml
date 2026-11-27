const mongoose = require('mongoose')

const JOB_STATUSES = [
  'queued',
  'escrow_locked',
  'dispatched',
  'proof_generating',
  'completed',
  'slashed',
  'failed',
]

const inferenceJobSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true },
    prompt: { type: String, required: true },
    model: { type: String, required: true },
    minVram: { type: Number, required: true, default: 2, min: 0 },
    walletAddress: { type: String, default: null },
    telegramId: { type: Number, default: null },
    status: { type: String, enum: JOB_STATUSES, default: 'queued', index: true },
    workerAddress: { type: String, default: null },
    proofHash: { type: String, default: null },
    result: { type: String, default: null },
    settlementMs: { type: Number, default: null },
  },
  { timestamps: true },
)

const InferenceJob =
  mongoose.models.InferenceJob || mongoose.model('InferenceJob', inferenceJobSchema)

module.exports = { InferenceJob, JOB_STATUSES }
