"""Display reset deadlines and send a credential-free notice after a committed change."""
import logging
from zoneinfo import ZoneInfo


def reset_deadline(expires):
    return expires.astimezone(ZoneInfo("Europe/Moscow")).strftime("%d.%m.%Y %H:%M МСК")


def notify_changed(email, send, skip):
    try:
        if send and email and not (skip and skip(email)):
            return bool(send(email, "Пароль изменён — СтройКа",
                             "Пароль вашей учётной записи изменён. Если вы не меняли пароль, "
                             "немедленно свяжитесь с администратором и восстановите доступ."))
    except Exception:
        logging.getLogger(__name__).warning("Password change notification unavailable")
    return False
