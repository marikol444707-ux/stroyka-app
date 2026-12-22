"""Optional recipients use company-declared preferences only. Never infer them from purchases."""
from fastapi import HTTPException


DIRECTOR = 'директор'
DELEGATES = {'зам_директора': 'Заместитель директора', 'снабженец': 'Снабженец'}
PLACES = {
    'sk': 'Ставропольский край', 'sk.stavropol': 'Ставрополь', 'sk.kislovodsk': 'Кисловодск',
    'sk.pyatigorsk': 'Пятигорск', 'sk.essentuki': 'Ессентуки', 'sk.minvody': 'Минеральные Воды',
    'sk.krasnogvardeiskoe': 'Красногвардейское', 'sk.nevinnomyssk': 'Невинномысск',
    'kk': 'Краснодарский край', 'kk.krasnodar': 'Краснодар', 'kk.sochi': 'Сочи',
    'ro': 'Ростовская область', 'ro.rostov': 'Ростов-на-Дону',
}
CATEGORIES = {
    'concrete': 'Бетон и растворы', 'bulk': 'Песок, щебень и инертные материалы',
    'metal': 'Металл и арматура', 'walls': 'Кирпич и блоки', 'finish': 'Отделочные материалы',
    'pipes': 'Сантехника и отопление', 'power': 'Электрика', 'windows': 'Окна и двери',
    'roof': 'Кровля и фасады', 'equipment': 'Техника и инструмент',
    'transport': 'Доставка и перевозки', 'crews': 'Подрядчики и бригады',
}
OPTIONS = dict(places=PLACES, categories=CATEGORIES, roles={DIRECTOR:'Директор', **DELEGATES})
DEFAULT = dict(place='', category='', role='')


def validate(target):
    if not isinstance(target,dict) or set(target)!=set(DEFAULT):
        raise HTTPException(422,'Проверьте настройки аудитории')
    for key, options in [('place',PLACES),('category',CATEGORIES),('role',OPTIONS['roles'])]:
        value=target[key]
        if not isinstance(value,str) or (value and value not in options):
            raise HTTPException(422,'Выберите территорию, категорию и роль из списка')
    return target


def label(target):
    return ' · '.join((PLACES.get(target['place'],'Все территории'),
                       CATEGORIES.get(target['category'],'Без категории'),
                       OPTIONS['roles'].get(target['role'],'Все допущенные роли')))


def profile(cur,cid):
    cur.execute('SELECT place,interests,roles,revision FROM marketing_panel_preferences WHERE company_id=%s',
                (cid,))
    current=cur.fetchone() or dict(place='',interests=[],roles=[],revision=0)
    return dict(options=OPTIONS,preferences=current)


def save(cur,cid,uid,data):
    if (set(data)!={'action','place','interests','roles','revision','confirmed'} or data['confirmed'] is not True
            or type(data['revision']) is not int or not 0<=data['revision']<2147483647):
        raise HTTPException(422,'Проверьте настройки компании')
    validate({**DEFAULT,'place':data['place']})
    for choices,options in [(data['interests'],CATEGORIES),(data['roles'],DELEGATES)]:
        if (not isinstance(choices,list) or len(choices)>len(options)
                or not all(isinstance(x,str) and x in options for x in choices) or len(set(choices))!=len(choices)):
            raise HTTPException(422,'Проверьте категории и доступ сотрудников')
    args=(data['place'],data['interests'],data['roles'],uid,cid)
    if not data['revision']:
        cur.execute("""INSERT INTO marketing_panel_preferences(place,interests,roles,actor,company_id,revision)
                       VALUES(%s,%s,%s,%s,%s,1) ON CONFLICT DO NOTHING""",args)
    else:
        cur.execute("""UPDATE marketing_panel_preferences SET place=%s,interests=%s,roles=%s,
                       actor=%s,revision=revision+1,changed_at=clock_timestamp()
                       WHERE company_id=%s AND revision=%s""",(*args,data['revision']))
    if cur.rowcount!=1:
        raise HTTPException(409,'Настройки изменены. Загрузите их заново.')
    return profile(cur,cid)


def member(cur,cid,role):
    if role==DIRECTOR:
        return True
    if role not in DELEGATES:
        return False
    cur.execute('SELECT 1 FROM marketing_panel_preferences WHERE company_id=%s AND %s=ANY(roles) FOR SHARE',
                (cid,role))
    return bool(cur.fetchone())


def eligible(cur,advertiser,target,*,company=None,role=None):
    from .delivery import audience
    validate(target)
    if role is not None and target['role'] and role!=target['role']:
        return 0
    ids=audience(advertiser)
    if company is not None:
        ids.intersection_update([company])
    places=[key for key in PLACES if key==target['place'] or key.startswith(target['place']+'.')]
    cur.execute("""SELECT count(*) AS n FROM companies c
                   LEFT JOIN marketing_panel_preferences p ON p.company_id=c.id
                   WHERE c.id=ANY(%s::int[]) AND c.is_demo AND c.active AND c.suspended_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM marketing_opt_out o WHERE o.company_id=c.id
                                     AND o.advertiser IN (0,%s))
                     AND (%s='' OR p.place=ANY(%s::text[]))
                     AND (coalesce(cardinality(p.interests),0)=0 OR %s=ANY(p.interests))
                     AND (%s IN ('','директор') OR %s=ANY(p.roles))""",
                (list(ids),advertiser,target['place'],places,target['category'],target['role'],target['role']))
    return cur.fetchone()['n']


def feasible(cur,cid,target,minimum,alternative):
    if type(minimum) is not int or not 5<=minimum<=1000:
        raise HTTPException(422,'Минимум от 5 до 1000')
    return eligible(cur,cid,target)>=minimum*(2 if alternative else 1)
