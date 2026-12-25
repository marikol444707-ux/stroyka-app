"""Routes moved verbatim from backend/main.py."""

from ..money import amount_column
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StrictBool, StringConstraints
from typing import Annotated, Optional
import psycopg2.extras

def register_pricelists_module(app, deps):
    PRICELIST_MANAGE_ROLES = deps['PRICELIST_MANAGE_ROLES']
    WORKER_EXECUTION_ROLES = deps['WORKER_EXECUTION_ROLES']
    get_current_user = deps['get_current_user']
    get_db = deps['get_db']
    require_roles = deps['require_roles']
    user_project_names = deps['user_project_names']
    router = APIRouter()

    PRICELIST_VIEW_ROLES = (*PRICELIST_MANAGE_ROLES, "бухгалтер", "снабженец", "кладовщик", "технадзор", "стройконтроль")

    class PricelistModel(BaseModel):
        name: str
        description: str = ""
        forWho: str = ""
        coefficient: float = 1.0

    class ReviewedItem(BaseModel):
        name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
        unit: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
        price: float = Field(strict=True, gt=0, allow_inf_nan=False)
        category: str = ""

    class CreatePricelistModel(PricelistModel):
        draftCompanyId: Optional[int] = None
        pricesConfirmed: StrictBool = False
        reviewedItems: Optional[list[ReviewedItem]] = Field(default=None, min_length=1, max_length=60)

    class CopyPricelistModel(BaseModel):
        name: str

    @router.get("/pricelists")
    def get_pricelists(_current_user: dict = Depends(get_current_user)):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        role = _current_user.get("role")
        if role in WORKER_EXECUTION_ROLES:
            projects = user_project_names(_current_user)
            if not projects:
                cur.close(); conn.close()
                return []
            cur.execute("""SELECT DISTINCT pl.id,pl.name,pl.description,pl.for_who as "forWho",pl.coefficient
                           FROM pricelists pl
                           JOIN projects p ON p.pricelist_id=pl.id AND p.company_id=pl.company_id
                           WHERE pl.company_id=%s AND p.name = ANY(%s)
                             AND NOT EXISTS (
                                 SELECT 1 FROM estimates e
                                 WHERE e.project_name=p.name AND e.company_id=p.company_id
                                   AND e.status='Активная'
                                   AND COALESCE(e.smeta_type,'Заказчик')='Заказчик'
                             )""", (_current_user["companyId"], projects))
        elif role not in PRICELIST_VIEW_ROLES:
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Нет доступа к прайс-листам")
        else:
            cur.execute("SELECT id,name,description,for_who as \"forWho\",coefficient FROM pricelists WHERE company_id=%s", (_current_user["companyId"],))
        rows = cur.fetchall()
        conn.close()
        return [dict(r) for r in rows]

    @router.post("/pricelists")
    def create_pricelist(p: CreatePricelistModel, _current_user: dict = Depends(require_roles(*PRICELIST_MANAGE_ROLES))):
        company_id = _current_user["companyId"]
        if p.reviewedItems is not None or p.draftCompanyId is not None or p.pricesConfirmed:
            if not p.reviewedItems or not p.pricesConfirmed:
                raise HTTPException(422, "Подтвердите проверку позиций и цен")
            if not company_id or p.draftCompanyId != company_id:
                raise HTTPException(409, "Компания изменилась. Откройте черновик заново")
            if not p.name.strip() or not 0.5 <= p.coefficient <= 3:
                raise HTTPException(422, "Проверьте название и коэффициент прайса")
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            conn.autocommit = False
            cur.execute("""INSERT INTO pricelists (company_id,name,description,for_who,coefficient)
                           VALUES (%s,%s,%s,%s,%s) RETURNING id,name,description,for_who as "forWho",coefficient""",
                        (company_id, p.name, p.description, p.forWho, p.coefficient))
            row = cur.fetchone()
            for item in p.reviewedItems or []:
                cur.execute("""INSERT INTO pricelist_items (pricelist_id,name,unit,price,category,specialization)
                               VALUES (%s,%s,%s,%s,%s,%s)""",
                            (row["id"], item.name, item.unit, item.price, item.category, p.forWho))
            conn.commit()
            return dict(row)
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @router.put("/pricelists/{id}")
    def update_pricelist(id: int, p: PricelistModel, _current_user: dict = Depends(require_roles(*PRICELIST_MANAGE_ROLES))):
        conn = get_db()
        cur = conn.cursor()
        cur.execute("UPDATE pricelists SET name=%s,description=%s,for_who=%s,coefficient=%s WHERE id=%s AND company_id=%s",
                    (p.name,p.description,p.forWho,p.coefficient,id,_current_user["companyId"]))
        if not cur.rowcount:
            conn.close()
            raise HTTPException(404, "Прайс не найден")
        conn.close()
        return {"ok": True}

    @router.delete("/pricelists/{id}")
    def delete_pricelist(id: int, _current_user: dict = Depends(require_roles(*PRICELIST_MANAGE_ROLES))):
        conn = get_db()
        cur = conn.cursor()
        conn.autocommit = False
        cur.execute("SELECT id FROM pricelists WHERE id=%s AND company_id=%s FOR UPDATE", (id, _current_user["companyId"]))
        if not cur.fetchone():
            conn.close()
            raise HTTPException(404, "Прайс не найден")
        cur.execute("DELETE FROM pricelist_items WHERE pricelist_id=%s", (id,))
        cur.execute("DELETE FROM pricelists WHERE id=%s AND company_id=%s", (id, _current_user["companyId"]))
        conn.commit()
        conn.close()
        return {"ok": True}

    @router.post("/pricelists/{id}/copy")
    def copy_pricelist(id: int, data: CopyPricelistModel, _current_user: dict = Depends(require_roles(*PRICELIST_MANAGE_ROLES))):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        conn.autocommit = False
        cur.execute("SELECT * FROM pricelists WHERE id=%s AND company_id=%s FOR SHARE", (id, _current_user["companyId"]))
        pl = cur.fetchone()
        if not pl:
            conn.close()
            raise HTTPException(404, "Прайс не найден")
        cur.execute("INSERT INTO pricelists (company_id,name,description,for_who,coefficient) VALUES (%s,%s,%s,%s,%s) RETURNING *",
                    (_current_user["companyId"],data.name,pl['description'],pl['for_who'],pl['coefficient']))
        new_pl = cur.fetchone()
        cur.execute("""INSERT INTO pricelist_items (pricelist_id,name,unit,price,category,specialization,item_type)
                       SELECT %s,name,unit,price,category,specialization,item_type
                       FROM pricelist_items WHERE pricelist_id=%s""", (new_pl["id"], id))
        conn.commit()
        conn.close()
        return dict(new_pl)

    @router.get("/pricelists/{id}/items")
    def get_pricelist_items(id: int, _current_user: dict = Depends(get_current_user)):
        role = _current_user.get("role")
        if role in WORKER_EXECUTION_ROLES:
            projects = user_project_names(_current_user)
            if not projects:
                raise HTTPException(status_code=403, detail="Нет доступа к прайс-листу")
            conn = get_db()
            cur = conn.cursor()
            cur.execute("""SELECT COUNT(*) FROM projects p
                           WHERE p.pricelist_id=%s AND p.company_id=%s
                             AND p.name = ANY(%s)
                             AND NOT EXISTS (
                                 SELECT 1 FROM estimates e
                                 WHERE e.project_name=p.name AND e.company_id=p.company_id
                                   AND e.status='Активная'
                                   AND COALESCE(e.smeta_type,'Заказчик')='Заказчик'
                             )""", (id, _current_user["companyId"], projects))
            allowed = (cur.fetchone() or [0])[0]
            cur.close(); conn.close()
            if not allowed:
                raise HTTPException(status_code=403, detail="Исполнители видят только прайс, привязанный к объекту без активной сметы заказчика")
        elif role not in PRICELIST_VIEW_ROLES:
            raise HTTPException(status_code=403, detail="Нет доступа к прайс-листу")
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SELECT id FROM pricelists WHERE id=%s AND company_id=%s", (id, _current_user["companyId"]))
        if not cur.fetchone():
            conn.close()
            raise HTTPException(404, "Прайс не найден")
        cur.execute(f"SELECT id,pricelist_id as \"pricelistId\",name,unit,{amount_column('pricelist_items', 'price', cur)} AS price,category,specialization FROM pricelist_items WHERE pricelist_id=%s ORDER BY category,name", (id,))
        rows = cur.fetchall()
        conn.close()
        return [dict(r) for r in rows]

    app.include_router(router)

