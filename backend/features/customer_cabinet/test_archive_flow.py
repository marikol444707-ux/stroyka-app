"""A separate project and real uploaded test files for the authenticated customer suite."""
import json
from decimal import Decimal
from io import BytesIO
from uuid import uuid4


def verify_archive(case):
    from reportlab.pdfgen.canvas import Canvas
    f = case.fixture
    director, accountant = f["users"]["director"], f["users"]["accountant"]
    name = "Учебная секция КС"
    pid = case.sql("""INSERT INTO projects(company_id,name,status,client_id,archived)
        VALUES(2,%s,'В работе',%s,false) RETURNING id""", (name,case.customer_client_id))[0][0]
    project_path = f"/projects/{pid}"
    token = case.main.create_auth_token(director, two_factor_passed=True)
    headers = {"Authorization":"Bearer " + token,"X-Company-Id":"2","X-Company-Mode":"company"}
    originals = {}

    def upload(number, amount):
        stream = BytesIO()
        pdf = Canvas(stream)
        pdf.drawString(32, 750, f"TRAINING ONLY   {number}   {amount} RUB")
        pdf.save()
        response = case.client.post("/upload-photo", headers=headers,
            data=dict(projectId=str(pid),projectName=name,context="project-documents"),
            files={"file":(number+".pdf",stream.getvalue(),"application/pdf")})
        case.assertEqual(response.status_code,200,response.text)
        url = response.json()["contentUrl"]
        originals[url] = stream.getvalue()
        return url

    def document(kind, number, amount, **extra):
        url = upload(number, amount)
        body = dict(projectId=pid,side="customer",docDate="2026-12-16",docType=kind,
                    number=number,counterparty="ООО Заказчик",signStatus="Подписан",
                    scanUrl=url,amount=amount,**extra)
        if kind != "Договор":
            body.update(bothSignaturesVerified=True,verifiedScanUrl=url)
        key = case.api(director,"POST","/project-documents",body)["id"]
        return next(d for d in documents() if d["id"] == key)

    def documents():
        return [d for d in case.api(director,"GET","/project-documents") if d["projectId"] == pid]

    def card():
        return next(p for p in case.api(director,"GET","/projects") if p["id"] == pid)

    def balances():
        return [r for r in case.api(director,"GET",project_path+"/closure-check")["warnings"]
                if r["code"] == "customerKs"]

    def paid():
        return sum(Decimal(str(r["amount"])) for r in case.api(accountant,"GET","/project-payments")
                   if r.get("projectId") == pid and r.get("customerActDocumentId") == cert["id"])

    def receive(amount, expected=200):
        return case.api(accountant,"POST","/project-payments", dict(companyId=2,
            projectName=name,projectId=pid,date="2026-12-16",amount=amount,
            customerActDocumentId=cert["id"],customerActPaymentKey=uuid4().hex,
            customerActSnapshotHash=cert["partySnapshotHash"]),expected=expected)

    sections = [{"name":"Отделка","items":[dict(name="Подготовка",type="work",quantity=2,
                 unit="м2",workKey="ks-line",priceWork=150.05)]}]
    estimate = case.sql("""INSERT INTO estimates(company_id,project_id,project_name,name,
        sections_json,status,is_template,smeta_type,work_package) VALUES(2,%s,%s,'КС',%s,
        'Активная',false,'Заказчик','Основная') RETURNING id""", (pid,name,json.dumps(sections)))[0][0]
    journal = case.sql("""INSERT INTO work_journal(company_id,project_id,project,status,description,
        quantity,unit,work_package,date,estimate_id,estimate_item_key)
        VALUES(2,%s,%s,'Подтверждено','Подготовка',2,'м2','Основная','2026-12-16',%s,'ks-line')
        RETURNING id""", (pid,name,estimate))[0][0]
    total = card()["estimateSummary"]["done"]
    case.assertEqual(total,300.10)
    contract = document("Договор","QA-15",total)
    basis = dict(basisContractDocumentId=contract["id"])
    work = document("Акт КС-2","QA-2",total,**basis)
    cert = document("Акт КС-3","QA-3",total,**basis,
                    ks2Documents=[dict(documentId=work["id"],partySnapshotHash=work["partySnapshotHash"])])
    case.assertEqual(len(documents()),3)
    first = receive(100.05)
    receive(200.05)
    case.assertEqual(balances(),[])
    case.api(director,"DELETE",f"/project-payments/{first['id']}")
    case.assertEqual(paid(),Decimal("200.05"))
    warning = balances()
    case.assertEqual([(r["count"],r["amount"]) for r in warning],[(1,"100.05")])
    case.api(accountant,"GET",project_path+"/closure-check",expected=403)
    case.api(accountant,"POST",project_path+"/archive",expected=403)
    case.api(f["users"]["stranger"],"GET",project_path+"/closure-check",company=3,expected=409)
    before = documents()
    result = case.api(director,"POST",project_path+"/archive")
    case.assertIn(warning[0],result["warnings"])
    for _ in range(2):
        current = card()
        case.assertTrue(current["archived"])
        case.assertEqual(current["estimateSummary"]["done"],total)
        case.assertEqual(balances(),warning)
        case.assertEqual(paid(),Decimal("200.05"))
        case.assertEqual(documents(),before)
        case.assertEqual(case.sql("SELECT status FROM work_journal WHERE id=%s AND project_id=%s",
                                  (journal,pid)),[("Подтверждено",)])
        for url, content in originals.items():
            response = case.client.get(url,headers=headers)
            case.assertEqual(response.status_code,200)
            case.assertEqual(response.content,content)
