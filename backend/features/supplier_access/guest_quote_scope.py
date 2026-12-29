"""Email-only RFQ eligibility for an unclaimed card in the buyer's directory."""
from .rfq_email_content import _single_email

# Used only with the exact company_supplier_links row and suppliers row joined as l and s.
GUEST_CARD = """
    s.user_id IS NULL AND l.status='Активный'
    AND COALESCE(s.status,'Активный') IN ('Активный','')
    AND COALESCE(to_jsonb(l)->'profile'->>'portalInviteRequired','false')='false'
    AND COALESCE(to_jsonb(l)->'profile'->>'mergedIntoSupplierId','')=''
    AND NOT EXISTS (
        SELECT 1 FROM company_supplier_links other
        WHERE other.supplier_id=s.id AND other.id<>l.id
    )
"""


def guest_email(value):
    email = (value or '').strip().lower()
    return email if email and _single_email(email) == email else ''
