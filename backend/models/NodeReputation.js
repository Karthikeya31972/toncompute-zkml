const mongoose = require('mongoose')

const NODE_STATUSES = ['idle', 'busy', 'offline']

const nodeReputationSchema = new mongoose.Schema(
  {
    address: { type: String, required: true, unique: true },
    gpuModel: { type: String, required: true, default: 'Unknown GPU' },
    vramGb: { type: Number, required: true, default: 0, min: 0 },
    validProofs: { type: Number, default: 0, min: 0 },
    reputationScore: { type: Number, default: 50, min: 0, max: 100 },
    status: { type: String, enum: NODE_STATUSES, default: 'offline', index: true },
    lastSeen: { type: Date, default: Date.now },
  },
  { timestamps: true },
)

const NodeReputation =
  mongoose.models.NodeReputation || mongoose.model('NodeReputation', nodeReputationSchema)

module.exports = { NodeReputation, NODE_STATUSES }
