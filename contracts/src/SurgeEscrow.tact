// Opcodes are pinned explicitly because /backend and /telegram-bot build these
// message bodies by hand; changing one here requires changing it there too.
message(0x53450001) LockPayment {
    requestId: Int as uint128;
}

message(0x53450002) ReleasePayment {
    requestId: Int as uint128;
    worker: Address;
    surge: Bool;
}

message(0x53450003) RefundPayment {
    requestId: Int as uint128;
}

message(0x53450004) ReclaimExpired {
    requestId: Int as uint128;
}

struct Escrow {
    payer: Address;
    amount: Int as coins;
    lockedAt: Int as uint32;
}

struct EscrowConfig {
    backend: Address;
    treasury: Address;
    baseFeePct: Int as uint8;
    surgeFeePct: Int as uint8;
}

const MIN_LOCK: Int = ton("0.1");
const MIN_SETTLE_GAS: Int = ton("0.03");
const RECLAIM_AFTER_SECONDS: Int = 86400;

contract SurgeEscrow {
    backend: Address;
    treasury: Address;
    baseFeePct: Int as uint8;
    surgeFeePct: Int as uint8;
    escrows: map<Int as uint128, Escrow>;

    init(backend: Address, treasury: Address, baseFeePct: Int, surgeFeePct: Int) {
        require(baseFeePct >= 0 && baseFeePct <= surgeFeePct && surgeFeePct <= 100, "Invalid fee configuration");
        self.backend = backend;
        self.treasury = treasury;
        self.baseFeePct = baseFeePct;
        self.surgeFeePct = surgeFeePct;
    }

    // Deployment and gas top-ups: plain transfers stay in the contract as float.
    receive() {}

    receive(msg: LockPayment) {
        let ctx: Context = context();
        require(ctx.value >= MIN_LOCK, "Payment below minimum");
        require(self.escrows.get(msg.requestId) == null, "Request already locked");
        self.escrows.set(msg.requestId, Escrow{payer: ctx.sender, amount: ctx.value, lockedAt: now()});
    }

    receive(msg: ReleasePayment) {
        let ctx: Context = context();
        require(ctx.sender == self.backend, "Only the backend can release");
        require(ctx.value >= MIN_SETTLE_GAS, "Attach more TON for gas");
        let escrow: Escrow = self.takeEscrow(msg.requestId);

        let feePct: Int = msg.surge ? self.surgeFeePct : self.baseFeePct;
        let fee: Int = escrow.amount * feePct / 100;

        self.pay(msg.worker, escrow.amount - fee, "TONCompute node payout");
        if (fee > 0) {
            self.pay(self.treasury, fee, "TONCompute platform fee");
        }
    }

    receive(msg: RefundPayment) {
        let ctx: Context = context();
        require(ctx.sender == self.backend, "Only the backend can refund");
        require(ctx.value >= MIN_SETTLE_GAS, "Attach more TON for gas");
        let escrow: Escrow = self.takeEscrow(msg.requestId);
        self.pay(escrow.payer, escrow.amount, "TONCompute escrow refund");
    }

    // Lets the payer recover funds if the backend never settles the request.
    receive(msg: ReclaimExpired) {
        let ctx: Context = context();
        require(ctx.value >= MIN_SETTLE_GAS, "Attach more TON for gas");
        let existing: Escrow? = self.escrows.get(msg.requestId);
        require(existing != null, "Unknown request");
        let escrow: Escrow = existing!!;
        require(ctx.sender == escrow.payer, "Only the payer can reclaim");
        require(now() >= escrow.lockedAt + RECLAIM_AFTER_SECONDS, "Escrow has not expired");
        self.escrows.del(msg.requestId);
        self.pay(escrow.payer, escrow.amount, "TONCompute escrow reclaim");
    }

    fun takeEscrow(requestId: Int): Escrow {
        let existing: Escrow? = self.escrows.get(requestId);
        require(existing != null, "Unknown request");
        self.escrows.del(requestId);
        return existing!!;
    }

    fun pay(to: Address, amount: Int, comment: String) {
        send(SendParameters{
            to: to,
            value: amount,
            mode: SendPayGasSeparately,
            bounce: false,
            body: comment.asComment()
        });
    }

    get fun lockedAmount(requestId: Int): Int {
        let existing: Escrow? = self.escrows.get(requestId);
        if (existing == null) {
            return 0;
        }
        return existing!!.amount;
    }

    get fun escrow(requestId: Int): Escrow? {
        return self.escrows.get(requestId);
    }

    get fun config(): EscrowConfig {
        return EscrowConfig{
            backend: self.backend,
            treasury: self.treasury,
            baseFeePct: self.baseFeePct,
            surgeFeePct: self.surgeFeePct
        };
    }
}
