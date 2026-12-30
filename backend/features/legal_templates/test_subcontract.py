"""Use the actual selector and autofill SQL with synthetic memberships."""
import sqlite3
import unittest

from . import test_routes
from ..personal_data.crypto import CIPHER_PREFIX


class SubcontractTests(unittest.TestCase):
    def setUp(self):
        fixture = test_routes.LegalTemplateRouteTests()
        fixture.setUp()
        self.client, self.cur, self.actor = fixture.client, fixture.cur, fixture.actor
        self.addCleanup(self.client.close)
        db = sqlite3.connect(":memory:", check_same_thread=False)
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.create_function("BTRIM", 1, lambda s: s.strip() if s else s)
        db.executescript("""
            CREATE TABLE users(id, name, email, company_id, role, active);
            CREATE TABLE user_company_roles(id, user_id, company_id, role, active);
            CREATE TABLE master_profiles(user_id, full_name, inn, phone, bank_account, bank_name,
                bank_bik, bank_corr, kpp, ogrn, ogrnip, legal_address, signatory_name,
                signatory_position, signatory_basis);
            INSERT INTO users VALUES
                (1, 'Без карточки', 'one@example.test', 7, 'субподрядчик', 1),
                (2, 'Профиль', '', 8, 'директор', 1),
                (3, 'Другая компания', '', 8, 'субподрядчик', 1),
                (4, 'Неактивен', '', 7, 'мастер', 0),
                (5, 'Уволен', '', 7, 'бригадир', 1),
                (6, 'Не исполнитель', '', 7, 'бухгалтер', 1),
                (7, 'Пустое ФИО', '', 7, 'субподрядчик', 1);
            INSERT INTO user_company_roles VALUES (1,2,7,'субподрядчик',1),(2,5,7,'мастер',0);
            INSERT INTO master_profiles(user_id,full_name,phone,bank_name,signatory_name,kpp)
                VALUES (2,'ООО Монтаж','123','Банк','Подписант','321'), (7,'   ',NULL,NULL,NULL,NULL);
        """)
        db.execute("UPDATE master_profiles SET inn=?,bank_account=? WHERE user_id=2",
                   (CIPHER_PREFIX + "test", "••••"))
        self.rows = []
        self.saved = []

        def execute(sql, params):
            if "FROM users u" in sql or "FROM master_profiles mp" in sql:
                self.rows = [dict(row) for row in db.execute(sql.replace("%s", "?"), params)]
            elif "FROM projects" in sql:
                self.rows = [{"id": 12, "company_id": 7, "name": "Корпус", "client": "Заказчик"}]
            elif "INSERT INTO project_documents" in sql:
                self.saved.append(params[5])
                self.rows = [{"id": 9}]
            else:
                self.rows = []

        self.cur.execute.side_effect = execute
        self.cur.fetchone.side_effect = lambda: self.rows[0] if self.rows else None
        self.cur.fetchall.side_effect = lambda: self.rows

    def fill(self, user_id):
        return self.client.post("/legal-templates/03_subpodryad/autofill", json={
            "projectId": 12, "counterpartyKind": "executor", "personUserId": user_id,
        })

    def test_selected_user_without_profile_reaches_registry(self):
        response = self.fill(1)
        self.assertEqual(response.status_code, 200, response.text)
        values = response.json()["values"]
        self.assertEqual(values["counterparty_full_name"], "Без карточки")
        self.assertEqual(values["counterparty_short_name"], "Без карточки")
        saved = self.client.post("/legal-templates/03_subpodryad/save", json={
            "projectId": 12, "values": values, "autofill": False, "personUserId": 1,
        })
        self.assertEqual(saved.status_code, 200, saved.text[:160])
        self.assertIn("Без карточки", saved.json()["html"])
        self.assertEqual(self.saved, ["Без карточки"])

    def test_same_active_executors_in_picker_and_autofill(self):
        parties = self.client.get("/legal-templates/counterparties").json()["executors"]
        self.assertEqual({row["id"]: row["name"] for row in parties},
                         {1: "Без карточки", 2: "ООО Монтаж", 7: "Пустое ФИО"})
        for user_id in (3, 4, 5, 6):
            with self.subTest(user_id=user_id):
                self.assertEqual(self.fill(user_id).status_code, 404)
        self.assertEqual(self.fill(7).json()["values"]["counterparty_name"], "Пустое ФИО")

    def test_profile_signer_and_bank_without_secret_placeholders(self):
        response = self.fill(2)
        values = response.json()["values"]
        self.assertEqual(values["counterparty_name"], "ООО Монтаж")
        self.assertEqual(values["counterparty_signer_fio"], "Подписант")
        self.assertEqual(values["counterparty_bank_name"], "Банк")
        self.assertEqual(values["counterparty_kpp"], "321")
        self.assertNotIn(CIPHER_PREFIX, response.text)
        self.assertNotIn("••••", response.text)

    def test_foreman_can_use_name_without_financial_fields(self):
        self.actor.update(role="прораб", assignedProjects=["Корпус"])
        values = self.fill(2).json()["values"]
        self.assertEqual(values["counterparty_name"], "ООО Монтаж")
        for field in ("counterparty_bank_name", "person_bank_name", "counterparty_kpp"):
            self.assertFalse(values.get(field))
