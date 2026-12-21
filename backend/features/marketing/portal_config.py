"""Explicit internal demo bindings. Invalid configuration grants no access."""
import json
import os


def _id(value):
    return type(value) is int and 1 < value <= 2147483647


def settings():
    if not all(os.getenv(key) == '1' for key in (
            'MARKETING_EDITOR_ENABLED','MARKETING_PARTNERS_ENABLED','MARKETING_PORTAL_ENABLED')):
        return {}, set()
    try:
        entries = json.loads(os.getenv('MARKETING_PORTAL_BINDINGS', '[]'))
        panel = json.loads(os.getenv('MARKETING_PORTAL_PANEL', '[]'))
        if not isinstance(entries, list) or not isinstance(panel, list) or not all(map(_id, panel)):
            return {}, set()
        bindings = {}
        for item in entries:
            if (not isinstance(item, dict) or set(item) != {'company','partner','owner','workspace'}
                    or not _id(item['company']) or item['company'] in bindings
                    or item['partner'] not in ('concrete','supply')
                    or type(item['owner']) is not int or not 0 < item['owner'] <= 2147483647
                    or (item['workspace'] is not None and not _id(item['workspace']))):
                return {}, set()
            key = (item['owner'],item['workspace'],item['partner'])
            if key in bindings.values():
                return {}, set()
            bindings[item['company']] = key
        return bindings, set(panel)-set(bindings) if bindings else set()
    except (TypeError, ValueError, RecursionError):
        return {}, set()


def editor(company, uid, role):
    if role != 'зам_директора' or not _id(company) or type(uid) is not int or uid < 1:
        return False
    try:
        grants = json.loads(os.getenv('MARKETING_PORTAL_EDITORS','[]'))
        return isinstance(grants,list) and any(
            isinstance(g,dict) and set(g)=={'company','user'} and type(g['user']) is int
            and type(g['company']) is int and (g['company'],g['user'])==(company,uid) for g in grants)
    except (ValueError,TypeError,RecursionError):
        return False
