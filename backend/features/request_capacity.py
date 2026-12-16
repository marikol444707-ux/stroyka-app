"""Queue expensive requests before FastAPI allocates a synchronous worker."""

from anyio import CapacityLimiter
from anyio.lowlevel import RunVar


def request_slot(name, limit):
    # Keep the limiter local to its event loop. Cancellation releases the slot.
    per_loop = RunVar(name)

    async def wait_for_slot():
        limiter = per_loop.get(None)
        if limiter is None:
            limiter = CapacityLimiter(limit)
            per_loop.set(limiter)
        async with limiter:
            yield

    return wait_for_slot


# Receipt confirmation and transfers both take the transaction-level stock
# lock. Bound the queue in PostgreSQL without weakening its cross-worker guard.
stock_write_slot = request_slot("stock_write_slots", 4)
