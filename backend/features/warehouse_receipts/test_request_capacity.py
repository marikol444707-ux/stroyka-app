"""Receipt traffic must not occupy the whole synchronous request pool."""
import asyncio
import threading
import unittest
from collections import defaultdict
from unittest.mock import patch

import httpx
from anyio.to_thread import current_default_thread_limiter
from fastapi import FastAPI

from backend.features.material_transfers.routes import register_material_transfers_module
from backend.features.request_capacity import stock_write_slot
from backend.features.supplier_offers.routes import register_supplier_offers_module
from backend.features.warehouse_receipts.confirmation import register_receipt_confirmation


class ReceiptCapacityTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.app = FastAPI()
        deps = defaultdict(lambda: None, get_current_user=lambda: {"id": 1})
        deps.update(SUPPLY_ROLES=(), SUPPLY_INTERNAL_ROLES=(),
                    require_roles=lambda *roles: deps["get_current_user"])
        register_supplier_offers_module(self.app, deps)
        register_receipt_confirmation(self.app, deps)
        register_material_transfers_module(self.app, deps)

    def test_shipment_receipt_issue_return_and_delete_share_one_queue(self):
        guarded = {(method, route.path)
                   for route in self.app.routes if hasattr(route, "dependant")
                   for method in route.methods
                   if any(d.call is stock_write_slot for d in route.dependant.dependencies)}
        self.assertEqual(guarded, {
            ("POST", "/supplier-offers/{id}/ship"),
            ("POST", "/warehouse-receipts/confirm"),
            ("POST", "/companies/{company_id}/supplier-returns/delivery/{delivery_id}"),
            ("POST", "/companies/{company_id}/supplier-returns/batch"),
            ("POST", "/companies/{company_id}/supplier-returns/main/{receipt_id}/{line_index}"),
            ("POST", "/material-transfers"),
            ("POST", "/material-transfers/return"),
            ("DELETE", "/material-transfers/{id}"),
        })

    async def test_receipts_leave_worker_for_other_requests(self):
        @self.app.get("/ordinary")
        def ordinary():
            return {"ok": True}

        loop = asyncio.get_running_loop()
        ready, release = asyncio.Event(), threading.Event()
        mutex = threading.Lock()
        active = peak = 0

        def blocked_writer(*args):
            nonlocal active, peak
            with mutex:
                active += 1
                peak = max(peak, active)
                if active == 4:
                    loop.call_soon_threadsafe(ready.set)
            try:
                if not release.wait(10):
                    raise TimeoutError("test did not release the writer")
                return {"ok": True}
            finally:
                with mutex:
                    active -= 1

        transport = httpx.ASGITransport(app=self.app)
        pool = current_default_thread_limiter()
        old_limit = pool.total_tokens
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            with patch("backend.features.warehouse_receipts.confirmation.confirm_receipt", blocked_writer):
                try:
                    pool.total_tokens = 5
                    pending = [asyncio.create_task(client.post("/warehouse-receipts/confirm", json={}))
                               for _ in range(10)]
                    await asyncio.wait_for(ready.wait(), timeout=5)
                    response = await asyncio.wait_for(client.get("/ordinary"), timeout=3)
                    self.assertEqual(response.status_code, 200)
                finally:
                    pool.total_tokens = old_limit
                    release.set()
                    responses = await asyncio.gather(*pending)
        self.assertEqual(peak, 4)
        self.assertTrue(all(r.status_code == 200 for r in responses))
