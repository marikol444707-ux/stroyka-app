    "package_limit_roles": PACKAGE_LIMIT_ROLES,
    "active_only_roles": (*WORKER_EXECUTION_ROLES, "прораб"),
    "customer_roles": ("заказчик",),
    "package_optional_roles": ("прораб",),
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "clear_roles": (*FINANCE_ROLES, "прораб", "главный_инженер", "сметчик"),
    "generate_answer": _generate_estimate_chat_answer,
})


try:
    from backend.features.invoice_scan.scan_helpers import (
        _close_json_prefix,
        _compact_ai_json_text,
        _extract_invoice_scan_pdf_text,
        _invoice_scan_ai_content,
        _invoice_scan_json_format,
        _invoice_scan_pdf_bytes,
        _invoice_scan_pdftoppm_bin,
        _parse_ai_json_object,
        _render_invoice_scan_pdf_pages,
    )
except ModuleNotFoundError:
    from features.invoice_scan.scan_helpers import (
        _close_json_prefix,
        _compact_ai_json_text,
        _extract_invoice_scan_pdf_text,
        _invoice_scan_ai_content,
        _invoice_scan_json_format,
        _invoice_scan_pdf_bytes,
        _invoice_scan_pdftoppm_bin,
        _parse_ai_json_object,
        _render_invoice_scan_pdf_pages,
    )

try:
    from backend.features.invoice_scan.routes import register_invoice_scan_module
except ModuleNotFoundError:
    from features.invoice_scan.routes import register_invoice_scan_module

register_invoice_scan_module(app, {
    "ModelGatewayError": ModelGatewayError,
    "ModelInputPart": ModelInputPart,
    "PHYSICAL_RECEIPT_ROLES": PHYSICAL_RECEIPT_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_find_supplier_invoice_template": _find_supplier_invoice_template,
    "_invoice_scan_ai_content": _invoice_scan_ai_content,
    "_invoice_scan_json_format": _invoice_scan_json_format,
    "_normalize_invoice_totals_payload": _normalize_invoice_totals_payload,
    "_parse_ai_json_object": _parse_ai_json_object,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_scan_invoice_supplier_name": _scan_invoice_supplier_name,
    "_supplier_invoice_template_json": _supplier_invoice_template_json,
    "_supplier_invoice_template_row": _supplier_invoice_template_row,
    "generate_yandex_parts": lambda *args, **kwargs: generate_yandex_parts(*args, **kwargs),
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_db": get_db,
    "require_roles": require_roles
})
try:
    from backend.features.invoice_scan.routes import scan_invoice
except ModuleNotFoundError:
    from features.invoice_scan.routes import scan_invoice

try:
    from backend.features.platform_admin import (
        PLATFORM_MANAGE_ROLES,
        PLATFORM_VIEW_ROLES,
        get_platform_tariff,
        register_client_contract_routes,
        register_company_feature_routes,
        register_licensor_profile_routes,
        register_platform_admin_routes,
        write_platform_audit,
    )
except ModuleNotFoundError:
    from features.platform_admin import (
        PLATFORM_MANAGE_ROLES,
        PLATFORM_VIEW_ROLES,
        get_platform_tariff,
        register_client_contract_routes,
        register_company_feature_routes,
        register_licensor_profile_routes,
        register_platform_admin_routes,
        write_platform_audit,
    )

from backend.features.marketing.pilot import register_pilot
register_pilot(app, get_db, require_roles, company_scoped_user, write_platform_audit)

register_platform_admin_routes(app, {
    "send_email": _send_email,
    "skip_password_reset_email": _should_skip_password_reset_email,
    "log_audit": log_audit,
    "auth_secret": AUTH_SECRET,
    "app_public_url": APP_PUBLIC_URL,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "save_upload_file": save_upload_file,
    "save_upload_bytes": save_upload_bytes,
    "yandex_api_key": YANDEX_API_KEY,
    "yandex_folder_id": YANDEX_FOLDER_ID,
})

register_company_feature_routes(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "manage_roles": PLATFORM_MANAGE_ROLES,
    "write_audit": write_platform_audit,
})

register_licensor_profile_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "view_roles": PLATFORM_VIEW_ROLES,
    "manage_roles": PLATFORM_MANAGE_ROLES,
    "write_audit": write_platform_audit,
})

register_client_contract_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "view_roles": PLATFORM_VIEW_ROLES,
    "manage_roles": PLATFORM_MANAGE_ROLES,
    "tariff_for_plan": get_platform_tariff,
    "write_audit": write_platform_audit,
    "save_upload_bytes": save_upload_bytes,
})

try:
    from backend.features.client_account import register_client_account_routes
except ModuleNotFoundError:
    from features.client_account import register_client_account_routes

register_client_account_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
})

try:
    from backend.features.company_context import register_company_context_module
    from backend.features.company_context.service import effective_company_user, resolve_request_company_context
except ModuleNotFoundError:
    from features.company_context import register_company_context_module
    from features.company_context.service import effective_company_user, resolve_request_company_context

register_company_context_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
})

try:
    from backend.features.company_data_export import register_company_data_export_routes
except ModuleNotFoundError:
    from features.company_data_export import register_company_data_export_routes

register_company_data_export_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_request_company_context": resolve_request_company_context,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "manage_roles": PLATFORM_MANAGE_ROLES,
})

try:
    from backend.features.pd_incidents import register_pd_incident_routes
except ModuleNotFoundError:
    from features.pd_incidents import register_pd_incident_routes

register_pd_incident_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "write_audit": write_platform_audit,
    "send_email": _send_email,
})

try:
    from backend.features.company_messages import register_company_messages_module
except ModuleNotFoundError:
    from features.company_messages import register_company_messages_module

register_company_messages_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_request_company_context": resolve_request_company_context,
    "effective_company_user": effective_company_user,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
})

try:
    from backend.features.crm import register_crm_module
except ModuleNotFoundError:
    from features.crm import register_crm_module

register_crm_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "log_audit": log_audit,
    "prepare_user_access_scope": _prepare_user_access_scope,
    "supplier_find_match": _supplier_find_match,
    "supplier_update_missing_fields": _update_supplier_missing_fields,
    "supplier_remember_alias": _remember_supplier_alias,
    "app_public_url": APP_PUBLIC_URL,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "resolve_resource_company_actor": resolve_resource_company_actor,
})

try:
    from backend.features.document_recognition import register_document_recognition_module
except ModuleNotFoundError:
    from features.document_recognition import register_document_recognition_module

register_document_recognition_module(app, {
    "require_roles": require_roles,
    "access_roles": (
        *LEADERSHIP_ROLES,
        *PROJECT_DOCUMENT_ROLES,
        *WAREHOUSE_ROLES,
        "менеджер_crm",
        "бухгалтер",
    ),
    "yandex_api_key": YANDEX_API_KEY,
    "yandex_folder_id": YANDEX_FOLDER_ID,
    "upload_dir": UPLOAD_DIR,
    "log_audit": log_audit,
    "get_db": get_db,
    "resolve_work_company_context": _resolve_work_company_context,
    "open_local_file": lambda file_url: open_document_local_file(UPLOAD_DIR, file_url, MAX_UPLOAD_BYTES),
    "open_s3_object": lambda storage_key: open_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
        max_bytes=MAX_UPLOAD_BYTES,
    ),
    "s3_enabled": _s3_enabled,
})

try:
    from backend.features.project_launch import register_project_launch_module
except ModuleNotFoundError:
    from features.project_launch import register_project_launch_module

register_project_launch_module(app, {
    "get_db": get_db,
    "authenticated": get_current_user,
    "scope": project_record_scope,
    "require_roles": require_roles,
    "require_project_access": require_project_access,
    "read_roles": tuple(role for role in PROJECT_DOCUMENT_ROLES if role != "заказчик"),
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
    "log_audit": log_audit,
})

try:
    from backend.features.document_access import register_document_access_module
    from backend.features.document_access.service import delete_document_local_file, open_document_local_file
    from backend.features.document_access.storage import (
        delete_s3_object as delete_document_s3_object,
        open_s3_object as open_document_s3_object,
    )
    from backend.features.project_access.service import (
        require_project_parent_access as require_document_project_parent_access,
        resolve_project_parent as resolve_document_project_parent,
    )
except ModuleNotFoundError:
    from features.document_access import register_document_access_module
    from features.document_access.service import delete_document_local_file, open_document_local_file
    from features.document_access.storage import (
        delete_s3_object as delete_document_s3_object,
        open_s3_object as open_document_s3_object,
    )
    from features.project_access.service import (
        require_project_parent_access as require_document_project_parent_access,
        resolve_project_parent as resolve_document_project_parent,
    )

document_access_dependencies = {
    "supplier_contract_files_enabled": (
        os.getenv("SUPPLIER_DEAL_PARTIES_ENABLED", "0") == "1"
        and os.getenv("SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED", "0") == "1"
    ),
    "staff_manage_roles": STAFF_MANAGE_ROLES,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "resolve_project_parent": resolve_document_project_parent,
    "require_project_parent_access": require_document_project_parent_access,
    "project_full_view_roles": BRIGADE_FULL_VIEW_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "finance_roles": FINANCE_ROLES,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "upload_dir": UPLOAD_DIR,
    "s3_prefixes": (S3_PREFIX, *S3_LEGACY_PREFIXES),
    "s3_urls_for_key": _s3_allowed_object_urls,
    "s3_enabled": _s3_enabled,
    "open_local_file": lambda file_url: open_document_local_file(UPLOAD_DIR, file_url, MAX_UPLOAD_BYTES),
    "delete_local_file": lambda file_url, missing_ok=False: delete_document_local_file(
        UPLOAD_DIR,
        file_url,
        missing_ok=missing_ok,
    ),
    "open_s3_object": lambda storage_key: open_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
        max_bytes=MAX_UPLOAD_BYTES,
    ),
    "max_upload_bytes": MAX_UPLOAD_BYTES,
    "delete_s3_object": lambda storage_key: delete_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
    ),
    "protected_legacy_uploads_enabled": not PUBLIC_UPLOADS_MOUNT_ENABLED,
}
register_document_access_module(app, document_access_dependencies)
if (os.getenv('SUPPLIER_DEAL_PARTIES_ENABLED') == '1'
        and os.getenv('SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED') == '1'):
    try:
        from backend.features.supplier_deal_parties.supplier_originals import register_supplier_originals
    except ModuleNotFoundError:
        from features.supplier_deal_parties.supplier_originals import register_supplier_originals
    register_supplier_originals(app, {**supplier_deal_dependencies, **document_access_dependencies})


# Text-only preview is an independent opt-in, not an automatic OCR rollout.
if (os.getenv("SUPPLIER_DEAL_PARTIES_ENABLED", "0") == "1"
        and os.getenv("SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED", "0") == "1"
        and os.getenv("SUPPLIER_CONTRACT_RECOGNITION_ENABLED", "0") == "1"):
    try:
        from backend.features.supplier_deal_parties.contract_recognition import register_contract_recognition
    except ModuleNotFoundError:
        from features.supplier_deal_parties.contract_recognition import register_contract_recognition
    supplier_deal_dependencies['recognize_contract'] = register_contract_recognition(
        app, {**supplier_deal_dependencies, **document_access_dependencies})


try:
    from backend.features.project_records import register_project_records_module
except ModuleNotFoundError:
    from features.project_records import register_project_records_module

register_project_records_module(app, {
    "get_current_user": get_current_user,
    "record_scope": project_record_scope,
    "get_db": get_db,
    "require_roles": require_roles,
    "require_project_access": require_project_access,
    "require_row_project_access": require_row_project_access,
    "visible_project_names": visible_project_names,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_user": effective_company_user,
    "effective_company_actors": effective_company_actors,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "yandex_api_key": YANDEX_API_KEY,
    "yandex_folder_id": YANDEX_FOLDER_ID,
})

try:
    from backend.features.public_site import LeadEmailNotifier, register_public_site_routes
except ModuleNotFoundError:
    from features.public_site import LeadEmailNotifier, register_public_site_routes

public_site_lead_email_notifier = LeadEmailNotifier(
    os.environ,
    get_db=get_db,
    send_email=_send_email,
)

register_public_site_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "require_company_roles": require_company_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "require_project_access": require_project_access,
    "log_audit": log_audit,
    "project_public_select": PROJECT_PUBLIC_SELECT,
    "system_project_name": SYSTEM_PROJECT_NAME,
    "public_lead_rate_limit_seconds": PUBLIC_LEAD_RATE_LIMIT_SECONDS,
    "public_lead_last_submit": _PUBLIC_LEAD_LAST_SUBMIT,
    "public_site_company_id": PUBLIC_SITE_COMPANY_ID,
    "public_site_lead_uploads_enabled": PUBLIC_SITE_LEAD_UPLOADS_ENABLED,
    "enqueue_public_site_lead_email": public_site_lead_email_notifier.enqueue,
    "save_upload_bytes": save_upload_bytes,
    "delete_local_file": lambda file_url, missing_ok=False: delete_document_local_file(
        UPLOAD_DIR,
        file_url,
        missing_ok=missing_ok,
    ),
    "delete_s3_object": lambda storage_key: delete_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
    ),
})

try:
    from backend.features.estimate_distribution import register_estimate_distribution_module
    from backend.features.work_assignment import register_work_assignment_module
    from backend.features.brigade_lineage.snapshot_service import ensure_estimate_snapshot_lineages
except ModuleNotFoundError:
    from features.estimate_distribution import register_estimate_distribution_module
    from features.work_assignment import register_work_assignment_module
    from features.brigade_lineage.snapshot_service import ensure_estimate_snapshot_lineages

register_work_assignment_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_estimate_mutation_actor": _resolve_estimate_mutation_actor,
    "resolve_brigade_contractor_user": resolve_brigade_contractor_user,
    "grant_brigade_contractor_scope": grant_brigade_contractor_scope,
    "ensure_estimate_snapshot_lineages": ensure_estimate_snapshot_lineages,
    "assign_roles": LEADERSHIP_ROLES,
    "project_scoped_roles": PROJECT_SCOPED_ACCESS_ROLES,
    "package_required_roles": WORK_PACKAGE_REQUIRED_ACCESS_ROLES,
    "log_audit": log_audit,
})

register_estimate_distribution_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_estimate_mutation_actor": _resolve_estimate_mutation_actor,
    "resolve_brigade_contractor_user": resolve_brigade_contractor_user,
    "grant_brigade_contractor_scope": grant_brigade_contractor_scope,
    "ensure_estimate_snapshot_lineages": ensure_estimate_snapshot_lineages,
    "write_estimate_contract_item": write_estimate_contract_item,
    "assign_roles": LEADERSHIP_ROLES,
    "project_scoped_roles": PROJECT_SCOPED_ACCESS_ROLES,
    "package_required_roles": WORK_PACKAGE_REQUIRED_ACCESS_ROLES,
})

try:
    from backend.features.messenger import register_messenger_module
except ModuleNotFoundError:
    from features.messenger import register_messenger_module

register_messenger_module(app, {
    "dispatch_supply_recipient_email": _dispatch_supply_recipient_email,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "create_warehouse_invoice_record": _create_warehouse_invoice_record,
    "warehouse_roles": WAREHOUSE_ROLES,
    "main_warehouse_write_roles": MAIN_WAREHOUSE_WRITE_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "finance_roles": FINANCE_ROLES,
    "user_project_names": user_project_names,
    "supply_work_package": _supply_work_package,
    "hash_password": hash_password,
    "prepare_user_access_scope": _prepare_user_access_scope,
    "safe_project_list": _safe_project_list,
    "role_requires_2fa": _role_requires_2fa,
    "public_user": public_user,
    "create_auth_session": _create_auth_session,
    "set_auth_session_cookie": _set_auth_session_cookie,
    "enrich_worker_project_links": enrich_worker_project_links,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "scan_invoice": scan_invoice,
    "sync_supplier_invoice_from_warehouse": _sync_supplier_invoice_from_warehouse,
    "save_upload_bytes": save_upload_bytes,
    "app_public_url": APP_PUBLIC_URL,
    "max_bot_api_base": MAX_BOT_API_BASE,
    "max_bot_api_token": MAX_BOT_API_TOKEN,
    "max_file_download_path_template": MAX_FILE_DOWNLOAD_PATH_TEMPLATE,
    "max_webhook_secret": MAX_WEBHOOK_SECRET,
    "max_initdata_ttl_seconds": MAX_INITDATA_TTL_SECONDS,
})

try:
    from backend.features.marketing import register_marketing_module
except ModuleNotFoundError:
    from features.marketing import register_marketing_module

register_marketing_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "log_audit": log_audit,
    "app_public_url": APP_PUBLIC_URL,
})

try:
    from backend.features.assignments import register_assignments_module
except ModuleNotFoundError:
    from features.assignments import register_assignments_module

register_assignments_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "leadership_roles": LEADERSHIP_ROLES,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "platform_task_roles": PLATFORM_STAFF_ROLES,
    "assignment_roles": (
        *PROJECT_DOCUMENT_ROLES,
        *WORKER_EXECUTION_ROLES,
        "снабженец",
        "кладовщик",
    ),
})

try:
    from backend.features.work_material_accounting.routes import register_material_accounting
except ModuleNotFoundError:
    from features.work_material_accounting.routes import register_material_accounting

register_material_accounting(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_mutation": _resolve_work_journal_mutation,
    "has_package_access": has_package_access,
    "personal_balance": _personal_material_balance,
    "material_key": _material_control_key_resolved,
    "norm_unit": _norm_base_unit,
})

try:
    from backend.features.work_material_accounting.settlement_routes import register_contract_settlement
except ModuleNotFoundError:
    from features.work_material_accounting.settlement_routes import register_contract_settlement

register_contract_settlement(app, {
    "get_db": get_db, "get_current_user": get_current_user,
    "lock_actor": _lock_brigade_settlement_actor,
    "resolve_contract": _resolve_brigade_contract_actor, "has_package_access": has_package_access,
})


try:
    from backend.features.work_acceptance.routes import register_work_acceptance
    from backend.features.work_acceptance import records as work_acceptance_records
except ModuleNotFoundError:
    from features.work_acceptance.routes import register_work_acceptance
    from features.work_acceptance import records as work_acceptance_records

register_work_acceptance(app, {
    "get_db": get_db, "get_current_user": get_current_user,
    "resolve_mutation": _resolve_work_journal_mutation, "has_package_access": has_package_access,
    "personal_balance": _personal_material_balance, "material_key": _material_control_key_resolved,
    "norm_unit": _norm_base_unit, "estimate_keys": _estimate_item_key_candidates,
    "force_material_package": _force_work_material_package,
    "work_material_items": _work_material_items,
    "work_material_map": _work_material_map,
    "scale_work_materials": _scale_work_materials,
    "estimate_norm_materials": _estimate_norm_materials_for_acceptance,
    "apply_material_work_writeoff": _apply_material_work_writeoff,
    "recalculate_contract": _recalculate_contract_item_done_from_work_journal,
    "recalculate_estimate": _recalculate_estimate_item_done_from_work_journal,
    "sync_room": _sync_room_work_from_journal, "sync_hidden": _sync_hidden_work_act_from_journal,
    "locked_act_statuses": INTERIM_ACT_LOCKED_STATUSES,
})

# Routes remain disabled unless SUPPLIER_PAYMENTS_ENABLED=1. Activation follows
# the payment/receipt release checks; registering the router performs no writes.
try:
    from backend.features.supplier_payments.access import build_payment_access, build_payment_membership
    from backend.features.supplier_payments.documents import build_document_resolver
    from backend.features.supplier_payments.routes import register_supplier_payment_routes
    from backend.features.supplier_payments.allocation_access import build_allocation_access
    from backend.features.supplier_payments.allocation_routes import register_supplier_allocation_routes
    from backend.features.supplier_payments.allocation_schema import require_allocation_schema
except ModuleNotFoundError:
    from features.supplier_payments.access import build_payment_access, build_payment_membership
    from features.supplier_payments.documents import build_document_resolver
    from features.supplier_payments.routes import register_supplier_payment_routes
    from features.supplier_payments.allocation_access import build_allocation_access
    from features.supplier_payments.allocation_routes import register_supplier_allocation_routes
    from features.supplier_payments.allocation_schema import require_allocation_schema

_supplier_payment_access_deps = {
    'resolve_resource_company_actor': resolve_resource_company_actor,
    'finance_roles': FINANCE_ROLES, 'platform_staff_roles': PLATFORM_STAFF_ROLES,
    'client_account_roles': CLIENT_ACCOUNT_ROLES,
    'require_project_access': require_project_access, 'has_package_access': has_package_access,
}
register_supplier_payment_routes(app, {
    'get_db': get_db, 'get_current_user': get_current_user,
    'resolve_documents': build_document_resolver(build_payment_access(_supplier_payment_access_deps)),
    'authorize_write': build_payment_access(_supplier_payment_access_deps, operation='update'),
    'authorize_read': build_payment_access(_supplier_payment_access_deps, operation='read'),
})

# Both allocation routes and linked refunds remain hidden unless the allocation
# feature is enabled. The refund worker separately gates new refund operations.
register_supplier_allocation_routes(app, {
    'get_db': get_db, 'get_current_user': get_current_user,
    'resolve_documents_read': build_document_resolver(build_payment_access(_supplier_payment_access_deps, operation='read')),
    'resolve_documents': build_document_resolver(build_payment_access(_supplier_payment_access_deps)),
    'authorize_allocation_write': build_allocation_access(_supplier_payment_access_deps, operation='update'),
    'authorize_allocation_read': build_allocation_access(_supplier_payment_access_deps, operation='read'),
    'require_allocation_schema': require_allocation_schema,
})

# Shared physical receipt preview/confirmation. No schema or live flag changes.
try:
    from backend.features.warehouse_receipts.resolver import register_warehouse_receipt_resolver
    from backend.features.warehouse_receipts.confirmation import register_receipt_confirmation
    from backend.features.material_traceability.guards import lock_distribution_compatible_stock as _receipt_lock_stock
except ModuleNotFoundError:
    from features.warehouse_receipts.resolver import register_warehouse_receipt_resolver
    from features.warehouse_receipts.confirmation import register_receipt_confirmation
    from features.material_traceability.guards import lock_distribution_compatible_stock as _receipt_lock_stock

_receipt_workflow_deps = {
    'get_db': get_db, 'get_current_user': get_current_user,
    'resolve_work_company_context': _resolve_work_company_context,
    'effective_company_actors': effective_company_actors,
    'fulfilment_visibility': lambda cur, user, company, project, package, company_id, mode: _fulfilment_visibility(
        cur, user, company, project, package, company_id, mode, receipt_only=True),
    'warehouse_roles': PHYSICAL_RECEIPT_ROLES,
    'finance_read': build_payment_access(_supplier_payment_access_deps, operation='read'),
    'authorize_write': build_payment_access(_supplier_payment_access_deps, operation='update'),
    'resolve_documents': build_document_resolver(build_payment_access(_supplier_payment_access_deps)),
    'main_warehouse_roles': MAIN_WAREHOUSE_WRITE_ROLES,
    'main_finance_write': build_payment_membership(_supplier_payment_access_deps),
    'main_finance_read': build_payment_membership(_supplier_payment_access_deps, operation='read'),
    'has_package_access': has_package_access,
    'require_project_or_warehouse_access': require_project_or_warehouse_access,
    'lock_stock': _receipt_lock_stock,
    'prepare_receipt_transaction': lambda cur: None if _payment_ledger_available(cur) else _lock_legacy_supply_writer(cur),
    'receive_delivery': _receive_supply_delivery_record,
    'validate_existing_delivery': lambda identity, **kwargs: _receive_supply_delivery_record(
        identity, {}, read_only_replay=True, **kwargs),
}
register_warehouse_receipt_resolver(app, _receipt_workflow_deps)
register_receipt_confirmation(app, _receipt_workflow_deps)