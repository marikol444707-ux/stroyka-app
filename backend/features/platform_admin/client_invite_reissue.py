"""Rotate a company-scoped platform invitation, without creating an extra invite."""
from secrets import token_hex

import psycopg2.extras
from fastapi import HTTPException


def reissue_client_invite(deps, actor, company_id, invite_id, expected_count, allowed_roles, audit):
    if type(expected_count) is not int or not 1 <= expected_count <= 5:
        raise HTTPException(422, 'Обновите список приглашений')
    conn = deps['get_db']()
    try:
        conn.autocommit = False
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute("SET LOCAL statement_timeout='15s'")
            # Registration locks this same invitation row before the company.
            cur.execute("""SELECT id,role,preset_name,platform_account_id,used,
                                  expires_at,link_issue_count
                             FROM invite_codes
                            WHERE id=%s AND company_id=%s AND company_id<>1
                              AND preset_category='client_user' AND role=ANY(%s)
                              AND platform_account_id IS NOT NULL
                              AND NOT EXISTS (SELECT 1 FROM supplier_invite_companies s WHERE s.invite_id=invite_codes.id)
                              AND NOT EXISTS (SELECT 1 FROM supplier_team_invites t WHERE t.invite_id=invite_codes.id)
                            FOR UPDATE""",
                        (invite_id, company_id, allowed_roles))
            invite = cur.fetchone()
            if not invite:
                raise HTTPException(404, 'Приглашение не найдено')
            cur.execute("""SELECT c.id FROM companies c
                             JOIN platform_accounts a ON a.id=c.platform_account_id
                            WHERE c.id=%s AND a.id=%s AND COALESCE(c.active,TRUE)
                              AND COALESCE(a.active,TRUE) FOR SHARE OF c,a""",
                        (company_id, invite['platform_account_id']))
            if not cur.fetchone():
                raise HTTPException(409, 'Компания или аккаунт приглашения недоступны')
            count = invite['link_issue_count']
            if count != expected_count:
                raise HTTPException(409, 'Ссылка уже изменилась. Обновите список приглашений')
            if count >= 5:
                raise HTTPException(409, 'Лимит в 5 выпусков исчерпан')
            code = token_hex(10).upper()
            cur.execute("""UPDATE invite_codes SET code=%s, link_issue_count=link_issue_count+1
                            WHERE id=%s AND used IS FALSE AND expires_at>LOCALTIMESTAMP
                            RETURNING link_issue_count""", (code, invite_id))
            updated = cur.fetchone()
            if not updated:
                raise HTTPException(409, 'Приглашение уже использовано или истекло')
            audit(cur, actor, 'client_invite_link_reissued', 'invite_code', invite_id,
                  invite['preset_name'], platform_account_id=invite['platform_account_id'],
                  company_id=company_id, details={'role': invite['role'], 'issuedCount': count+1})
        conn.commit()
        return {'inviteId': invite_id, 'code': code, 'issuedCount': count+1}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
