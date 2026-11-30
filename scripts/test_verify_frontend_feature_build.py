import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("verify-frontend-feature-build.py")
spec = importlib.util.spec_from_file_location("verify_frontend_feature_build", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FrontendFeatureBuildTests(unittest.TestCase):
    def test_alias_mode_mismatch_or_missing_metadata_blocks_release(self):
        for actual in ('0', '', '%REACT_APP_COMPANY_MATERIAL_ALIASES_ENABLED%'):
            with self.subTest(actual=actual):
                root = self.make_build('/company-material-aliases')
                (root / 'index.html').write_text(
                    '<meta name="stroyka-company-material-aliases" content="' + actual + '">')
                with self.assertRaisesRegex(ValueError, 'соответствий материалов'):
                    module.verify(root, 'REACT_APP_COMPANY_MATERIAL_ALIASES_ENABLED=1\n')

    def test_alias_mode_requires_owned_api_in_compiled_bundle(self):
        root = self.make_build('/material-aliases')
        (root / 'index.html').write_text(
            '<meta name="stroyka-company-material-aliases" content="1">')
        with self.assertRaisesRegex(ValueError, 'соответствий материалов'):
            module.verify(root, 'REACT_APP_COMPANY_MATERIAL_ALIASES_ENABLED=1\n')

    def test_alias_mode_accepts_matching_bundle_and_explicit_disabled_mode(self):
        for mode in ('0', '1'):
            with self.subTest(mode=mode):
                root = self.make_build('/company-material-aliases' if mode == '1' else '/material-aliases')
                (root / 'index.html').write_text(
                    '<meta name="stroyka-company-material-aliases" content="' + mode + '">')
                module.verify(root, 'REACT_APP_COMPANY_MATERIAL_ALIASES_ENABLED=' + mode + '\n')

    def make_build(self, source):
        temporary = tempfile.TemporaryDirectory()
        root = Path(temporary.name)
        asset = root / "static/js/main.js"
        asset.parent.mkdir(parents=True)
        asset.write_text(source, encoding="utf-8")
        (root / "asset-manifest.json").write_text(
            json.dumps({"files": {"main.js": "/static/js/main.js"}}),
            encoding="utf-8",
        )
        self.addCleanup(temporary.cleanup)
        return root

    def test_accepts_enabled_warehouse_bundle_with_distribution_and_transfer_routes(self):
        root = self.make_build("warehouse-distributions /transfers two-stage-v1")
        module.verify(root, "REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED=true\n"
                            "REACT_APP_WAREHOUSE_DISTRIBUTION_TRANSFERS_ENABLED=true\n")

    def test_rejects_enabled_warehouse_bundle_without_the_new_workflow(self):
        root = self.make_build("warehouse-movements")
        with self.assertRaisesRegex(ValueError, "Frontend собран без"):
            module.verify(root, "REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED=true\n"
                                "REACT_APP_WAREHOUSE_DISTRIBUTION_TRANSFERS_ENABLED=true\n")

    def test_disabled_warehouse_build_needs_no_distribution_markers(self):
        root = self.make_build("warehouse-movements")
        module.verify(root, "REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED=false\n"
                            "REACT_APP_WAREHOUSE_DISTRIBUTION_TRANSFERS_ENABLED=false\n")

    def test_intercompany_flag_requires_its_route_in_the_warehouse_bundle(self):
        root = self.make_build("warehouse-distributions /transfers two-stage-v1")
        flags = ("REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED=true\n"
                 "REACT_APP_WAREHOUSE_DISTRIBUTION_TRANSFERS_ENABLED=true\n"
                 "REACT_APP_INTERCOMPANY_WAREHOUSE_TRANSFERS_ENABLED=true\n")
        with self.assertRaisesRegex(ValueError, "межфирменных"):
            module.verify(root, flags)
        root = self.make_build(
            "warehouse-distributions /transfers two-stage-v1 /intercompany-warehouse-transfers")
        module.verify(root, flags)

    def test_accepts_enabled_material_capability_bundle_with_all_routes(self):
        root = self.make_build(
            "material-capability-proof material-capability-confirmations "
            "supplier-material-capability-confirmations"
        )
        module.verify(
            root,
            "REACT_APP_SUPPLIER_MATERIAL_CAPABILITY_RUNTIME_ENABLED=true\n",
        )

    def test_rejects_enabled_material_capability_bundle_without_write_routes(self):
        root = self.make_build("material-capability-proof")
        with self.assertRaisesRegex(ValueError, "проверки материалов"):
            module.verify(
                root,
                "REACT_APP_SUPPLIER_MATERIAL_CAPABILITY_RUNTIME_ENABLED=true\n",
            )

    def test_public_search_files_are_required_in_the_built_site(self):
        root = self.make_build('unused')
        (root / 'index.html').write_text('<html></html>', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'Google Search Console'):
            module.verify_public_search(root)
        (root / 'index.html').write_text(
            '<meta name="google-site-verification" content="SC0SP3cIkU1TjR_1mFCmENZ7Mbzd2NNg5MeSC0DqEIs">'
            '<script src="/yandex-metrika.js"></script>'
            '<img src="https://mc.yandex.ru/watch/114768413">',
            encoding='utf-8',
        )
        with self.assertRaisesRegex(ValueError, 'пиксель Метрики'):
            module.verify_public_search(root)
        (root / 'index.html').write_text(
            '<meta name="google-site-verification" content="SC0SP3cIkU1TjR_1mFCmENZ7Mbzd2NNg5MeSC0DqEIs">'
            '<script src="/yandex-metrika.js"></script>',
            encoding='utf-8',
        )
        (root / 'yandex_bf1e930f40c739ae.html').write_text(
            'Verification: bf1e930f40c739ae', encoding='utf-8')
        (root / 'yandex-metrika.js').write_text(
            'tag.js?id=114768413 function stroykaShouldInitMetrika Принять stroyka_cookie_consent',
            encoding='utf-8')
        for name in module.PUBLIC_METRIKA_PAGES:
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(
                '<script src="/yandex-metrika.js"></script>114768413', encoding='utf-8')
        module.verify_public_search(root)

    def test_disabled_material_capability_needs_no_route_markers(self):
        root = self.make_build("ordinary-supply-request")
        module.verify(
            root,
            "REACT_APP_SUPPLIER_MATERIAL_CAPABILITY_RUNTIME_ENABLED=false\n",
        )


if __name__ == "__main__":
    unittest.main()
