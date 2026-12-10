# Splitting `backend/main.py`

`backend/main.py` is the FastAPI application entry point (`uvicorn backend.main:app`). On the commit this plan was measured from it was **28,176 lines** and still defined **116 HTTP handlers** inline. Many domains already live in `backend/features/<name>/` and are attached with `register_*_module(app, deps)`. Some of those modules build an `APIRouter` and call `app.include_router`. New slices should follow that shape: the handler moves verbatim, `main.py` only imports and registers it, and shared helpers stay injectable through the `deps` dict.

Line ranges below are the pre-move map. Each later pull request shifts the lines under the code it deletes. Sizes are the handler bodies, not the blank lines and already-extracted registrations that sit between them.

Step 1 is merged (`GET /companies` and `GET /material-price-history`). Steps 2–29 are done, including login, the two 2FA routes, supply requests, startup schema, the last inline route, and the invoice-scan PDF/JSON helpers. The next pull request starts at step 30. No HTTP handlers remain defined in `main.py`.

## What must not change

Paths, methods, dependency callables, role sets, status codes, response fields and company scoping stay as they are. A moved handler must not import `backend.main` (that import cycle is how a split breaks startup). Helpers that other handlers still call stay in `main.py` and are passed in `deps`. Move a helper to something like `backend/core` only when the new module needs to import it, and re-export it from `main.py` so existing imports and tests keep working.

`scripts/check-m6-tenant-registry.py` searches `backend/main.py` and `backend/features/*/*.py` for every `routePrefixes` string. A prefix moved into a nested file such as `features/<name>/extra/routes.py` disappears from that check. Keep the path string in `routes.py` at the package root.

## Blockers

**Circular imports.** `main.py` imports feature modules while the process is starting. A feature module that imports `backend.main` does not finish loading. Pass `get_db`, `require_roles`, `get_current_user` and domain helpers in through `deps`.

**Module-level globals.** Role tuples (`LEADERSHIP_ROLES`, `WAREHOUSE_ROLES`, `SUPPLY_ROLES`, and the rest around lines 764–798), SQL fragments (`SUPPLY_SELECT`, `DELIVERY_SELECT`, `PROJECT_PUBLIC_SELECT`) and upload settings are defined while `main.py` loads. Handlers close over them today. A moved handler receives the same objects via `deps`.

**Startup DDL.** `init_db()` lives in `backend/features/db_startup/schema.py`. `main.py` still calls `init_db()` at import, immediately followed by `ensure_agent_jobs_schema(get_db)`. The SQL text is unchanged. Importing the app always opens a database connection. The route-inventory test stubs `psycopg2.connect` for that import and restores it afterwards.

**Flag-gated routes.** Several routers are registered only when an environment flag is true (`WAREHOUSE_ANOMALY_PREVIEW_HTTP_ENABLED`, `ASSIGNMENT_DAILY_DRAFT_HTTP_ENABLED`, `ACCOUNTING_EXCEPTION_CHECKS_HTTP_ENABLED`, `HUMAN_APPROVED_ACTIONS_HTTP_ENABLED`, `SUPPLY_TECHNICAL_COMPARISON_HTTP_ENABLED`, `SUPPLIER_MATERIAL_CAPABILITY_RUNTIME_ENABLED`, and the supplier-deal flags around lines 26094 and 27870). The default process does not register them. The inventory covers the default set. `backend/features/route_access/test_inventory.py` also checks that each flag and its `register_*` call remain in `main.py`.

**`warehouse_recommendation_preview` SHA256 pins.** Three tests pin the SHA256 of the whole of `backend/main.py`:

- `backend/features/warehouse_recommendation_preview/test_runtime_routes.py`
- `backend/features/warehouse_recommendation_preview/test_runtime_contract.py`
- `backend/features/warehouse_recommendation_preview/test_runtime_preview.py`

The whole-file pin was replaced by `warehouse_preview_registration_block` in `backend/features/warehouse_recommendation_preview/test_registration_block.py`. The three former pin sites call it. The check fails unless `main.py` still has exactly one `WAREHOUSE_ANOMALY_PREVIEW_HTTP_ENABLED == "true"` gate, the company-id allowlist is parsed before registration, `register_warehouse_anomaly_preview_routes` is called once inside that allowlist, and the source of that gate keeps its SHA256. The hashes of `runtime_routes.py`, `runtime_preview.py`, `runtime_contract.py` and the package `__init__.py` stay where those tests already pin the preview implementation. Unrelated edits to `main.py` no longer change this check.

**Route order.** FastAPI keeps the first registered route for a path. Re-register a moved group at the same point in `main.py` where the handlers used to be defined.

## Guard

`docs/route-access-inventory.json` is the default route set: path, methods, dependency callable name, parameter name and role set (taken from the `require_roles` closure). `backend/features/route_access/test_inventory.py` imports the app with a fake database connection, forces the registration flags off, and compares `app.routes` to that file. A later split that drops a route, changes a method or changes a role set fails the test. Adding a route means updating the inventory in the same pull request.

## Inline handlers that were in `main.py`

Step 28 moved the last one, `POST /pricelists/from-estimate`. None remain.

Shared names below are module-level helpers or constants the handlers use that other handlers or non-route functions also use. `get_db`, `require_roles` and `get_current_user` are omitted; almost every group needs them.

| Domain | Lines | Routes | Handler lines | Shared helpers beyond auth/db | Proposed module |
| --- | ---: | ---: | ---: | --- | --- |
| health | 3059–3078 | 1 | 20 | `_app_version`, `_utc_now_iso` | `features/health` |
| director-agent | 3130–3225 | 2 | 94 | `_resolve_work_company_context`, `log_audit`; exclusive Yandex helpers sit just above the routes | `features/director_agent` (package already has read tools) |
| login + 2FA | 6264–6392 | 3 | 125 | `public_user`, `log_audit`, `enrich_worker_project_links`; models `LoginModel`, `TwoFactor*` | `features/auth_session` (package exists) |
| csrf-token | 6395–6415 | 1 | 21 | `_current_user_from_session_cookie` | `features/auth_session` |
| logout | 6418–6438 | 1 | 21 | `require_csrf_for_cookie_mutation`, `log_audit` | `features/auth_session` |
| password reset request/confirm | 6609–6676 | 2 | 66 | token helpers are exclusive; `log_audit` is shared | `features/auth_session` |
| register | 6679–6814 | 1 | 136 | supplier match/alias helpers, `public_user`, `PLATFORM_STAFF_ROLES` | `features/auth_session` or `features/invite_codes` |
| warehouse-main | 6906–7033 | 4 | 122 | company-context resolver, warehouse role tuples, `can_see_warehouse_data`, `_norm_base_unit` | `features/warehouse_main` |
| warehouse-movements | 7036–7391 | 2 | 127 | movement applier, package access, project/warehouse access; span includes helpers between the two routes | `features/warehouse_movements` |
| warehouse-history | 7394–7532 | 3 | 135 | same warehouse access helpers | `features/warehouse_history` |
| pricelists CRUD + items + from-estimate | 7644–7745 and 26517–26624 | 7 | 192 | `PRICELIST_MANAGE_ROLES`; from-estimate also uses estimate helpers. The path group is not one contiguous block | **moved** to `features/pricelists`. `POST /pricelists/from-estimate` is in `features/pricelists/from_estimate_routes.py`. The existing pricelist routes file is unchanged |
| companies | 7786–7794 | 1 | 9 | none | **moved in this PR** to `features/companies` |
| supply-requests | 9233–10720 | 10 | 1365 | about 40 shared helpers (estimate control, company context, supplier notify, project company). Nine helpers are exclusive to the group | **moved** to `features/supply_requests`. Shared helpers stay in `main.py` |
| supply-deliveries | 12170–12590 | 3 | 148 | `DELIVERY_SELECT`, warehouse roles, package access; receive is a thin wrapper | **moved** to `features/supply_deliveries`. `DELIVERY_SELECT` and `_receive_supply_delivery_record` stay in `main.py` |
| work-journal | 12638–14719 | 5 | 623 | about 35 shared helpers; span is 2,082 because journal helpers sit between the routes | `features/work_journal` |
| estimates, including hidden-work detect and AI distribute | 14735–14851 and 16985–19083 and 19591–19667 | 9 | 818 | estimate access, package access, audit, company context | **moved** to `features/estimates`. Response mapping, worker sanitizing and reconciliation totals stay in `main.py` |
| room-works | 15059–15156 | 3 | 94 | work-journal access helpers; `RoomWorkModel` and `_room_work_scope` are exclusive | `features/room_works` |
| upload-photo | 16303–16421 | 1 | 119 | `save_upload_file`, company context, brigade view roles | `features/uploads` |
| supplier offer file upload | 16425–16431 | 1 | 7 | calls `upload_photo` | move with `upload-photo` |
| ai-chat | 16438–16562 | 1 | 125 | company context, warehouse/finance roles, `visible_project_names` | **moved** to `features/ai_chat`. `generate_yandex_text` is resolved when the request runs |
| estimates-summary | 17112–17122 | 1 | 11 | calls `get_estimates` | **moved** with the estimate reads |
| brigade-contracts | 19095–19584 | 5 | 410 | contract scope helpers, package access, project access | `features/brigade_contracts` |
| material-transfers | 19717–20278 | 5 | 554 | stock and package helpers, company context | **moved** to `features/material_transfers`. Stock, package and company helpers stay in `main.py` |
| material-price-history | 20298–20330 | 1 | 33 | `MATERIAL_PRICE_HISTORY_ROLES` only | **moved in this PR** to `features/material_price_history` |
| warehouse-invoices | 20488–22589 | 4 | 661 | invoice accounting helpers, company context, package access. Span includes the supplier-document routes | **moved** to `features/warehouse_invoices`. Create, sync and lock helpers stay in `main.py` |
| supplier-document backfill and dedupe | 21527–21940 | 2 | 412 | finance roles, invoice link columns, company context | `features/supplier_documents` (package exists; these two handlers stayed behind) |
| workflow invoice preview | 22331–22434 | 1 | 104 | `require_workflow_token` is exclusive; totals/unit helpers are shared | `features/workflow_invoice` |
| material-norms | 22737–22915 | 8 | 165 | project access, `visible_project_names`, role tuples; four row-mapping helpers are exclusive | `features/material_norms` |
| material-norm-suggestions | 23850–24525 | 7 | 543 | norm generation helpers are mostly exclusive; supply estimate control and project access are shared | **moved** to `features/material_norm_suggestions`. Shared norm matching stays in `main.py` because work-material norms still call `_norm_rule_matches`. `generate_yandex_text` is resolved when the request runs |
| material-inspection | 24568–24581 | 3 | 8 | quality-journal reader/writer | `features/quality_journal` |
| cable-journal | 24585–24598 | 3 | 8 | same quality-journal helpers | `features/quality_journal` |
| tb-journal AI generate | 24623–24655 | 1 | 33 | `project_record_scope`, `PROJECT_DOCUMENT_ROLES` | `features/tb_journal` |
| supplier-invoices | 24718–25572 | 4 | 849 | supplier match, company context, invoice link columns, project access | **moved** to `features/supplier_invoices`. Supplier-match helpers stay in `main.py` |
| vk-connect, vk-notify | 25904–25924 | 2 | 19 | `send_vk_notification` is exclusive to notify | `features/vk_notifications` |
| ai-generate-estimate | 26333–26523 | 1 | 191 | company context, package access, project access | **moved** to `features/estimate_generation`. `generate_yandex_text` and `_run_project_ai_control_safely` are resolved when the request runs |
| ai-generate-pricelist | 26627–26722 | 1 | 96 | `PRICELIST_MANAGE_ROLES` | **moved** to `features/pricelists/generate_routes.py`. The existing pricelist routes file is unchanged |
| hidden-works-acts | 26725–27062 | 5 | 329 | journal roles, package filter, project record scope, audit | `features/hidden_works` (detection package exists) |
| scan-invoice | 27537–27648 | 1 | 112 | five scan helpers are exclusive; company context and the scan prompt helpers are shared | **moved** to `features/invoice_scan`. The PDF and JSON helpers are in `features/invoice_scan/scan_helpers.py` and re-exported from `main.py` |

The hottest shared helpers, used across many of the groups above, should stay in `main.py` until a `backend/core` extraction has its own pull request: `_resolve_work_company_context`, `_positive_int_or_none`, `_row_get`, `_float_or_zero`, `_norm_base_unit`, `has_package_access`, `require_project_access`, `require_project_or_warehouse_access`, `log_audit`, `visible_project_names`.

## Order of pull requests

Each step stays under roughly 2–3k lines moved and registers at the old location. Lowest risk means read-only, few shared helpers, and no document or stock writes.

1. **Done, merged.** `GET /companies` and `GET /material-price-history` in `features/companies` and `features/material_price_history`.
2. **Done.** `GET /health` in `features/health` and `GET /csrf-token` in `features/csrf_token`.
3. **Done.** `POST /vk-connect` and `POST /vk-notify`, with `send_vk_notification`, in `features/vk_notifications`.
4. **Done.** Director-agent tools and ask, plus the Yandex helpers, in `features/director_agent/routes.py`. Company context and `log_audit` are injected. `log_audit` is resolved when the request runs, because its definition stays later in `main.py`.
5. **Done.** Pricelist list/create/update/delete/copy and `GET /pricelists/{id}/items` in `features/pricelists`. `POST /pricelists/from-estimate` stays until estimates move.
6. **Done.** Material-norm CRUD and the exclusive row helpers in `features/material_norms`.
7. **Done.** Material-inspection and cable-journal in `features/quality_journals/routes.py`. The shared journal access module stays put.
8. **Done.** `POST /tb-journal/ai-generate` in `features/tb_journal/ai_routes.py`. The existing tb-journal routes file is unchanged.
9. **Done.** `POST /upload-photo` and `POST /supplier-offers/{offer_id}/files` in `features/uploads`.
10. **Done.** `POST /workflow/invoice/preview` in `features/workflow_invoice`.
11. **Done.** `POST /scan-invoice` and its exclusive scan helpers in `features/invoice_scan`. `main.py` re-exports `scan_invoice` for the messenger registration.
12. **Done.** Room-works in `features/room_works`.
13. **Done.** Logout is in `features/session_logout`, password reset in `features/password_reset`, and `POST /register` in `features/account_registration`. `POST /login` and the two 2FA routes, with their three request models, are in `features/auth_login`. `log_audit` is resolved when the request runs.
14. **Done.** Warehouse-main is in `features/warehouse_main`, warehouse-history in `features/warehouse_history`, and warehouse-movements in `features/warehouse_movements`. `_apply_warehouse_movement` stays in `main.py` and is passed in. `WarehouseMovementModel` is re-exported for the distribution registration. The movement review helper is resolved when the request runs, because its import stays later in `main.py`.
15. **Done.** Hidden-works acts are in `features/hidden_works`. `generate_yandex_text` and `log_audit` are resolved when the request runs. `work_acceptance_records` is imported before this registration because the original handlers were defined after that import.
16. **Done.** Brigade contracts are in `features/brigade_contracts`. Shared contract helpers stay in `main.py`. `insert_pricelist_contract_item` is resolved when the request runs, because its import stays after the registration.
17. **Done.** Supplier-document backfill and dedupe are in `features/supplier_documents/backfill_routes.py`. The existing supplier-document routes file is unchanged.
18. **Done.** Supply delivery list, the direct receive refusal, and the AI check are in `features/supply_deliveries`. `DELIVERY_SELECT` and `_receive_supply_delivery_record` stay in `main.py` because supplier offers and warehouse receipt confirmation still call them. `authorize_procurement_document` and `generate_supply_delivery_check` are resolved when the request runs: the procurement helper is imported later in `main.py`, and tests replace the check function on `main.py`.
19. **Done.** `POST /ai-chat` is in `features/ai_chat`. `POST /ai-generate-estimate` is in `features/estimate_generation`. `POST /ai-generate-pricelist` is in `features/pricelists/generate_routes.py`. The existing pricelist routes file is unchanged. `generate_yandex_text` and `_run_project_ai_control_safely` are resolved when the request runs, because the old handlers looked those names up on `main.py` and tests replace them there. `main.py` was 25,017 lines before this move and 24,658 after.
20. **Done.** Material-norm suggestions are in `features/material_norm_suggestions`. The seven routes and the exclusive generation helpers moved. Shared norm matching stays in `main.py` because `_server_work_material_norm` still calls `_norm_rule_matches`. Supply estimate control and project access are injected. `generate_yandex_text` is resolved when the request runs. `main.py` was 24,658 lines before this move and 23,497 after.
21. **Done.** Material transfers are in `features/material_transfers`. The five routes moved: list, create, sign, return and cancel. Stock, package and company helpers stay in `main.py`. `_personal_material_balance` stays there because the workflow tests call it on `main.py`. `_norm_base_unit` and `_sql_norm_unit` are resolved when the request runs, because their definitions stay later in `main.py`. `_run_project_ai_control_safely` is resolved when the request runs, because tests replace it on `main.py`. `main.py` was 23,497 lines before this move and 22,962 after.
22. **Done.** Work-journal routes are in `features/work_journal/routes.py`. The five routes moved: list, create, update, delete and AI prefill. Helpers that sit between the routes stay in `main.py`, including the ones estimates, room-works, material accounting and acceptance still call. `_resolve_work_journal_mutation` stays there because those later registrations receive it. The list route is registered where it was. The write routes are registered after those helpers, where the write handlers were, so the piecework routes stay between them. `log_audit`, `_run_project_ai_control_safely`, `_norm_base_unit`, `_sql_norm_unit` and the daily interim-act sync helpers are resolved when the request runs, because their definitions stay later in `main.py`. `work_acceptance_records` is imported before the write registration. `main.py` was 22,962 lines before this move and 22,103 after.
23. **Done.** Warehouse invoices are in `features/warehouse_invoices/routes.py`. The four routes moved: list, create, the accounting update and delete. Create, sync and lock helpers stay in `main.py` because messenger, own expenses, supplier-document maintenance and tests still call them. List and create are registered where the list was. The accounting update is registered where it was, after supplier-document maintenance. Delete is registered where it was, after the workflow invoice preview. `_create_warehouse_invoice_record` is resolved when the request runs, because its definition stays after the list registration. `_norm_base_unit` and `_sql_norm_unit` are resolved when the request runs, because their definitions stay later in `main.py`. `_run_project_ai_control_safely` is resolved when the request runs, because tests replace it on `main.py`. `main.py` was 22,103 lines before this move and 21,515 after.
24. **Done.** Supplier invoices are in `features/supplier_invoices/routes.py`. The four routes moved: list, create, update and delete. Supplier-match helpers stay in `main.py`, including duplicate lookup, supplier match, alias memory and missing-field updates. The internal visibility filter stays in `main.py` and is passed in. `log_audit` is resolved when the request runs, because its definition stays later in `main.py`. `main.py` re-exports the four handlers because tests call `create_supplier_invoice` on `main.py`. `main.py` was 21,515 lines before this move and 20,717 after.
25. **Done.** Estimate routes are in `features/estimates/routes.py`. The ten routes moved: list, summary and detail; create, update, status, template toggle and delete; hidden-work detection and distribution suggestion. The update helper moved with the update route. Response mapping, worker sanitizing, reconciliation totals and the keyword detector stay in `main.py` because other estimate code still calls them. Hidden-work detection is registered where it was. The three reads are registered where the list was. Create, update, status and template toggle are registered where create was. Delete is registered where it was, after estimate versions. The distribution suggestion is registered where it was. `_estimate_item_type_backend` is resolved when the request runs, because its definition stays later in `main.py`. `require_estimate_revision` is resolved when hidden-work detection runs, because that import stays later in `main.py`. `_norm_base_unit` and `_run_project_ai_control_safely` are resolved when a write runs. `log_audit` is resolved when a delete runs. `POST /pricelists/from-estimate` stays in `main.py`. `main.py` was 20,717 lines before this move and 19,397 after.
26. **Done.** Supply requests are in `features/supply_requests/routes.py`. The ten routes moved in three slices: list, recipients, supplier suggestions and KP comparison; the stock check; then create, update, delete, KP send and email retry. The recipient upsert, visibility error, link hint, MAX queue and recipient notify helpers moved with those routes. Stock, package, company, estimate-control and supplier-match helpers stay in `main.py`. `_dispatch_supply_recipient_email` stays there because messenger registration and the email tests call it. Notification context and text stay there because that dispatch helper still calls them. Names that are defined later, or that tests replace on `main.py`, are resolved when the request runs. `main.py` re-exports the ten handlers because tests call `create_supply_request` and `request_kp_from_suppliers` on `main.py`. `main.py` was 19,397 lines before this move and 17,950 after.
27. **Done.** `init_db` is in `features/db_startup/schema.py`. `main.py` still calls `init_db()` at import, then `ensure_agent_jobs_schema(get_db)`. The SQL text is unchanged. The startup repair helpers, the default material norms, and the site price-rule defaults moved with it because only `init_db` used them. `OWN_EXPENSE_NO_PROJECT_CATEGORY` moved with them and is re-exported from `main.py` because the expense category map still reads it. `get_db` and `hash_password` are imported in the startup module. `main.py` was 17,950 lines before this move and 15,203 after.
28. **Done.** `POST /pricelists/from-estimate` is in `features/pricelists/from_estimate_routes.py`. The existing pricelist routes file is unchanged. `require_estimate_access`, `_estimate_item_type_backend`, `_estimate_scaled_unit` and `_estimate_imported_quantity` stay in `main.py` and are passed in. The route is registered where the handler was, before pricelist generation. `main.py` was 15,203 lines before this move and 15,117 after.
29. **Done.** The invoice-scan PDF and JSON helpers are in `features/invoice_scan/scan_helpers.py`. The nine helpers moved: PDF bytes, text extract, pdftoppm lookup, page render, AI content parts, JSON compact, JSON close, JSON parse, and the scan JSON format. They call only each other. The scan route file is unchanged. `main.py` re-exports the nine names and still passes `_invoice_scan_ai_content`, `_invoice_scan_json_format` and `_parse_ai_json_object` into the scan registration where it was. The model-gateway cutover test reads `_invoice_scan_ai_content` from the new file; its checks are unchanged. `main.py` was 15,117 lines before this move and 14,854 after.
30. Move the next cohesive group of remaining shared helpers into `backend/core` (or the feature that owns them) and re-export them from `main.py`. Leave the hottest helpers listed above until that core extraction.

Already-extracted packages (prescriptions, pd-consents, pricelist items, projects, rooms, staff, crm, inventory, and the rest of the `register_*_module` calls) stay where they are. This plan covers the handlers that were defined in `main.py`, then the shared helpers that remain there.
