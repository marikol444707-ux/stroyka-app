"""Actual Alembic release path on a populated, disposable 0051 fixture only."""
import os
from pathlib import Path
import subprocess
import sys
import unittest
from uuid import uuid4

from . import test_allocation_store_postgres as base
from .test_cancellations_postgres import migration
from ..supplier_access.test_postgres_chain_support import connection_settings


class ReleaseRevisionGraphTests(unittest.TestCase):
    def test_single_release_head_and_all_ids_fit_alembic_version(self):
        from alembic.config import Config
        from alembic.script import ScriptDirectory
        root = Path(__file__).resolve().parents[3]
        config = Config(str(root / 'alembic.ini'))
        config.set_main_option('script_location', str(root / 'migrations'))
        graph = ScriptDirectory.from_config(config)
        self.assertEqual(graph.get_heads(), ['0190_company_demo_records'])
        for revision in graph.walk_revisions():
            self.assertLessEqual(len(revision.revision), 32, revision.revision)
        main_job = graph.get_revision('0101_job_candidates')
        main_features = graph.get_revision('0102_platform_company_features')
        self.assertEqual(main_job.down_revision, '0100_packaging_history_guard')
        self.assertEqual(main_features.down_revision, '0101_job_candidates')
        merge = graph.get_revision('0118_main_server_heads')
        self.assertEqual(
            set(merge.down_revision),
            {'0117_invoice_template_owners', '0102_platform_company_features'},
        )

        def upgrade_ids(current):
            return [step.revision.revision for step in graph._upgrade_revs('heads', current)]

        self.assertEqual(graph.get_revision('0188_manual_invoice_contracts').down_revision, '0187_receipt_order_header')
        self.assertEqual(graph.get_revision('0189_supply_delivery_destination').down_revision, '0188_manual_invoice_contracts')
        self.assertEqual(graph.get_revision('0190_company_demo_records').down_revision, '0189_supply_delivery_destination')
        self.assertEqual(upgrade_ids('0189_supply_delivery_destination'), ['0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0186_receipt_quality_docs'), ['0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0187_receipt_order_header'), ['0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0188_manual_invoice_contracts'), ['0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0183_user_consents'), ['0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0173_marketing_moderation'), ['0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0174_company_records'), ['0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0175_fresh_runtime_schema'), ['0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0176_staff_assignment_history'), ['0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0177_one_active_estimate'), ['0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0178_customer_ks2_volumes'), ['0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0172_marketing_audience'), ['0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0171_marketing_delivery'), ['0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0170_marketing_portal'), ['0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0169_marketing_partners'), ['0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0168_marketing_results'), ['0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0167_marketing_pilot'), ['0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0166_marketing_ai'), ['0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0165_marketing_drafts'), ['0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0164_supplier_return_batches'), ['0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0163_module_billing'), ['0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0152_hidden_act_review'), ['0153_customer_act_payments', '0154_customer_advances', '0155_supplier_goods_returns', '0156_main_goods_returns', '0157_extra_work_requests', '0158_control_originals', '0159_company_cash', '0160_saby_exchange', '0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0153_customer_act_payments'), ['0154_customer_advances', '0155_supplier_goods_returns', '0156_main_goods_returns', '0157_extra_work_requests', '0158_control_originals', '0159_company_cash', '0160_saby_exchange', '0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0154_customer_advances'), ['0155_supplier_goods_returns', '0156_main_goods_returns', '0157_extra_work_requests', '0158_control_originals', '0159_company_cash', '0160_saby_exchange', '0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0155_supplier_goods_returns'), ['0156_main_goods_returns', '0157_extra_work_requests', '0158_control_originals', '0159_company_cash', '0160_saby_exchange', '0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0156_main_goods_returns'), ['0157_extra_work_requests', '0158_control_originals', '0159_company_cash', '0160_saby_exchange', '0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0158_control_originals'), ['0159_company_cash', '0160_saby_exchange', '0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0159_company_cash'), ['0160_saby_exchange', '0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        self.assertEqual(upgrade_ids('0160_saby_exchange'), ['0161_saby_inbox', '0162_expense_rejection', '0163_module_billing', '0164_supplier_return_batches', '0165_marketing_drafts', '0166_marketing_ai', '0167_marketing_pilot', '0168_marketing_results', '0169_marketing_partners', '0170_marketing_portal', '0171_marketing_delivery', '0172_marketing_audience', '0173_marketing_moderation', '0174_company_records', '0175_fresh_runtime_schema', '0176_staff_assignment_history', '0177_one_active_estimate', '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records'])
        # A production database already at the server head replays only the
        # idempotent main revisions. It does not re-run 0104..0117.
        self.assertEqual(upgrade_ids('0117_invoice_template_owners'), [
            '0101_job_candidates',
            '0102_platform_company_features',
            '0118_main_server_heads',
            '0119_room_measurement_owners',
            '0120_crm_lead_utm',
            '0121_tool_inventory_owners',
            '0122_field_record_owners',
            '0123_explicit_company_owner',
            '0124_document_record_owners',
            '0125_project_chat_owners',
            '0126_linked_assignment_commands',
            '0127_legacy_password_hashes',
            '0128_login_attempt_buckets',
            '0129_project_company_links',
            '0130_invite_link_issues',
            '0131_company_payment_access',
            '0132_user_last_login',
            '0133_company_is_demo',
            '0134_support_data_access',
            '0135_user_deleted_at',
            '0136_norm_suggestion_company',
            '0137_project_address',
            '0138_pd_legal_review',
            '0139_repair_company_ai',
            '0140_tenant_boundaries',
            '0141_agreement_numbers',
            '0142_retention_status',
            '0143_exact_money',
            '0144_estimate_author',
            '0145_assignment_archive',
            '0146_invite_expiry',
            '0147_project_agreements',
            '0148_api_error_owner',
            '0149_company_settings',
            '0150_supply_money',
            '0151_site_rate_money',
            '0152_hidden_act_review',
            '0153_customer_act_payments',
            '0154_customer_advances',
            '0155_supplier_goods_returns',
            '0156_main_goods_returns',
            '0157_extra_work_requests',
            '0158_control_originals',
            '0159_company_cash',
            '0160_saby_exchange',
            '0161_saby_inbox',
            '0162_expense_rejection',
            '0163_module_billing',
            '0164_supplier_return_batches',
            '0165_marketing_drafts',
            '0166_marketing_ai',
            '0167_marketing_pilot',
            '0168_marketing_results',
            '0169_marketing_partners',
            '0170_marketing_portal',
            '0171_marketing_delivery',
            '0172_marketing_audience',
            '0173_marketing_moderation',
            '0174_company_records',
            '0175_fresh_runtime_schema',
            '0176_staff_assignment_history',
            '0177_one_active_estimate',
            '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records',
        ])
        # A database stamped with main's previous head receives the server chain.
        from_main = upgrade_ids('0102_platform_company_features')
        self.assertEqual(from_main[0], '0101_manual_brigade_origins')
        self.assertEqual(from_main[from_main.index('0118_main_server_heads'):], [
            '0118_main_server_heads',
            '0119_room_measurement_owners',
            '0120_crm_lead_utm',
            '0121_tool_inventory_owners',
            '0122_field_record_owners',
            '0123_explicit_company_owner',
            '0124_document_record_owners',
            '0125_project_chat_owners',
            '0126_linked_assignment_commands',
            '0127_legacy_password_hashes',
            '0128_login_attempt_buckets',
            '0129_project_company_links',
            '0130_invite_link_issues',
            '0131_company_payment_access',
            '0132_user_last_login',
            '0133_company_is_demo',
            '0134_support_data_access',
            '0135_user_deleted_at',
            '0136_norm_suggestion_company',
            '0137_project_address',
            '0138_pd_legal_review',
            '0139_repair_company_ai',
            '0140_tenant_boundaries',
            '0141_agreement_numbers',
            '0142_retention_status',
            '0143_exact_money',
            '0144_estimate_author',
            '0145_assignment_archive',
            '0146_invite_expiry',
            '0147_project_agreements',
            '0148_api_error_owner',
            '0149_company_settings',
            '0150_supply_money',
            '0151_site_rate_money',
            '0152_hidden_act_review',
            '0153_customer_act_payments',
            '0154_customer_advances',
            '0155_supplier_goods_returns',
            '0156_main_goods_returns',
            '0157_extra_work_requests',
            '0158_control_originals',
            '0159_company_cash',
            '0160_saby_exchange',
            '0161_saby_inbox',
            '0162_expense_rejection',
            '0163_module_billing',
            '0164_supplier_return_batches',
            '0165_marketing_drafts',
            '0166_marketing_ai',
            '0167_marketing_pilot',
            '0168_marketing_results',
            '0169_marketing_partners',
            '0170_marketing_portal',
            '0171_marketing_delivery',
            '0172_marketing_audience',
            '0173_marketing_moderation',
            '0174_company_records',
            '0175_fresh_runtime_schema',
            '0176_staff_assignment_history',
            '0177_one_active_estimate',
            '0178_customer_ks2_volumes', '0179_project_document_lifecycle', '0180_crm_site_handoff', '0181_quality_remarks_warranty', '0182_crm_owner_schema', '0183_user_consents', '0184_ks_requisites', '0185_referral_partners', '0186_receipt_quality_docs', '0187_receipt_order_header', '0188_manual_invoice_contracts', '0189_supply_delivery_destination', '0190_company_demo_records',
        ])
        self.assertNotIn('0101_job_candidates', from_main)
        self.assertEqual(upgrade_ids('0101_job_candidates')[0], '0102_platform_company_features')
        versions = root / 'migrations' / 'versions'
        job_sql = (versions / '0101_job_candidates.py').read_text(encoding='utf-8')
        feature_sql = (versions / '0102_platform_company_features.py').read_text(encoding='utf-8')
        server_job = (versions / '0102_job_candidates.py').read_text(encoding='utf-8')
        server_feature = (versions / '0103_platform_company_features.py').read_text(encoding='utf-8')
        merge_sql = (versions / '0118_main_server_heads.py').read_text(encoding='utf-8')
        self.assertIn('CREATE TABLE IF NOT EXISTS', job_sql)
        self.assertIn('CREATE INDEX IF NOT EXISTS', job_sql)
        self.assertIn('CREATE TABLE IF NOT EXISTS', feature_sql)
        self.assertIn('ON CONFLICT (company_id, feature_code) DO NOTHING', feature_sql)
        self.assertIn('CREATE TABLE IF NOT EXISTS', server_job)
        self.assertIn('ON CONFLICT (company_id, feature_code) DO NOTHING', server_feature)
        self.assertNotIn('op.execute', merge_sql)


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class SupplierReleaseUpgradeTests(unittest.TestCase):
    sql = base.AllocationStorePostgresTests.sql
    api = base.AllocationStorePostgresTests.api
    create_offer = base.AllocationStorePostgresTests.create_offer
    check_contract = base.AllocationStorePostgresTests.check_contract
    seed_receipt = base.AllocationStorePostgresTests.seed_receipt
    pay = base.AllocationStorePostgresTests.pay
    replace = base.AllocationStorePostgresTests.replace
    read = base.AllocationStorePostgresTests.read
    snapshot = base.AllocationStorePostgresTests.snapshot
    synthetic_current_group_authorizer = base.AllocationStorePostgresTests.synthetic_current_group_authorizer

    @classmethod
    def setUpClass(cls):
        cls.test_settings = connection_settings(os.environ)
        base.AllocationStorePostgresTests.setUpClass.__func__(cls)
        conn = cls.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                migration(cur, '0027_work_material_accounting.py')
                migration(cur, '0033_supply_claim_cases.py')
                migration(cur, '0050_supplier_invoice_line_specs.py')
                migration(cur, '0051_supplier_offer_item_scopes.py')
        finally:
            conn.close()

    def alembic(self, *args):
        settings = self.test_settings  # Validated before fixture isolates the environment.
        env = dict(os.environ, DB_HOST=settings['host'], DB_PORT=settings['port'],
                   DB_NAME=settings['dbname'], DB_USER=settings['user'], DB_PASSWORD='',
                   PGOPTIONS='-c lock_timeout=5000 -c statement_timeout=60000')
        result = subprocess.run([sys.executable, '-m', 'alembic', *args],
            cwd=Path(__file__).resolve().parents[3], env=env, capture_output=True, text=True, timeout=90)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def test_populated_0051_upgrade_preserves_finances_and_rollback_then_replay(self):
        base.AllocationStorePostgresTests.setUp(self)
        self.replace(dict(requestId=str(uuid4()), groupId=self.group, expectedVersion=0,
            reason='Release rehearsal existing distribution', rows=[
                dict(paymentId=self.payment, receiptId=self.receipts[0]['id'], amount='40.00'),
                dict(paymentId=self.second_payment, receiptId=self.receipts[1]['id'], amount='20.00')]))
        from .engine import execute
        from .policy import validate_new_payment
        body = dict(requestId=str(uuid4()), kind='payment', documentKind='invoice',
                    documentId=self.invoice, amount='10.00', paidAt='2026-09-28', reason='Before upgrade')
        original = execute(self.main.get_db, self.payment_resolver, self.actor, 2, body,
                           validate_new=validate_new_payment)
        before = self.snapshot(), self.snapshot(allocations=True)
        # The fixture actually applies the schema through 0051 above. Only its
        # disposable Alembic version metadata needs initializing; never stamp
        # a deployed database or use stamping as a substitute for an upgrade.
        self.alembic('stamp', '0051_supplier_offer_item_scopes')
        result = self.alembic('upgrade', '0061_supplier_mixed_bindings')
        for number in range(52, 62):
            self.assertIn(f'00{number}_', result.stderr)
        self.assertEqual(self.sql('SELECT version_num FROM alembic_version'),
                         [('0061_supplier_mixed_bindings',)])
        self.assertEqual((self.snapshot(), self.snapshot(allocations=True)), before)
        for table in ('supplier_receipt_line_proofs', 'supplier_opening_confirmations',
                      'supplier_payment_refund_links', 'supplier_mixed_scope_reviews', 'supplier_mixed_opening_bindings'):
            self.assertEqual(self.sql(f'SELECT count(*) FROM {table}'), [(0,)])
        self.alembic('downgrade', '0051_supplier_offer_item_scopes')
        self.assertEqual((self.snapshot(), self.snapshot(allocations=True)), before)
        self.alembic('upgrade', '0061_supplier_mixed_bindings')
        replay = execute(self.main.get_db, self.payment_resolver, self.actor, 2, body,
                         validate_new=validate_new_payment)
        self.assertEqual(replay, original)
        self.assertEqual((self.snapshot(), self.snapshot(allocations=True)), before)
        view = self.read()
        self.assertEqual((view['paid'], view['allocated'], view['unallocatedPayments']),
                         ('100.00', '60.00', '40.00'))
        self.pay('5.00')
        self.assertEqual(self.sql('SELECT paid_amount FROM supplier_invoices WHERE id=%s',
                                 (self.invoice,)), [(105,)])
        before_binding_release = self.snapshot(), self.snapshot(allocations=True)
        self.alembic('upgrade', '0062_supplier_legacy_binding')
        self.assertEqual(self.sql('SELECT version_num FROM alembic_version'), [('0062_supplier_legacy_binding',)])
        self.assertEqual(self.sql('SELECT count(*) FROM supplier_legacy_contract_bindings'), [(0,)])
        self.assertEqual((self.snapshot(), self.snapshot(allocations=True)), before_binding_release)
        self.assertEqual(execute(self.main.get_db, self.payment_resolver, self.actor, 2, body,
                                validate_new=validate_new_payment), original)

        before_lines_release = self.snapshot(), self.snapshot(allocations=True)
        self.alembic('upgrade', '0063_supplier_legacy_lines')
        self.assertEqual(self.sql('SELECT version_num FROM alembic_version'), [('0063_supplier_legacy_lines',)])
        self.assertEqual(self.sql('SELECT count(*) FROM supplier_legacy_line_reviews'), [(0,)])
        self.assertEqual((self.snapshot(), self.snapshot(allocations=True)), before_lines_release)
        self.assertEqual(execute(self.main.get_db, self.payment_resolver, self.actor, 2, body,
                                validate_new=validate_new_payment), original)
