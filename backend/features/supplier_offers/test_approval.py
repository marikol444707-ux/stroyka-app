import unittest

from backend.features.supplier_offers.approval import can_choose_supplier_offer

LEADERSHIP = ("директор", "зам_директора")


def names(actor):
    return list(actor.get("assignedProjects") or [])


class OfferChoiceTests(unittest.TestCase):
    def test_supply_chooses_only_an_assigned_object(self):
        actor = {"role": "снабженец", "assignedProjects": ["Учебный объект"]}
        self.assertTrue(can_choose_supplier_offer("снабженец", actor, "Учебный объект", LEADERSHIP, names))
        self.assertFalse(can_choose_supplier_offer("снабженец", actor, "Чужой объект", LEADERSHIP, names))
        self.assertFalse(can_choose_supplier_offer("снабженец", actor, "", LEADERSHIP, names))

    def test_leadership_keeps_the_choice_and_other_roles_do_not(self):
        actor = {"assignedProjects": ["Учебный объект"]}
        for role in LEADERSHIP:
            self.assertTrue(can_choose_supplier_offer(role, actor, "Другой объект", LEADERSHIP, names))
        for role in ("прораб", "кладовщик", "мастер", "бригадир", "бухгалтер"):
            self.assertFalse(can_choose_supplier_offer(role, actor, "Учебный объект", LEADERSHIP, names))

    def test_empty_assignment_does_not_open_every_object(self):
        actor = {"role": "снабженец", "assignedProjects": []}
        self.assertFalse(can_choose_supplier_offer("снабженец", actor, "Учебный объект", LEADERSHIP, names))
