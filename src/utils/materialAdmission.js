const REJECTED = new Set(['Не соответствует', 'Брак']);

const qty = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

const pack = (value) => String(value || '').trim() || 'Основная';

export function inspectionAdmission({ inspections = [], material, project, stockQty }) {
  const stock = qty(stockQty);
  if (!material || !project) {
    return { stock, usable: stock, pending: 0, rejected: 0, reason: '' };
  }
  const name = String(material.name || material.materialName || '').trim();
  const unit = String(material.unit || 'шт').trim() || 'шт';
  const workPackage = pack(material.workPackage || material.work_package);
  const companyId = Number(project.companyId ?? project.company_id ?? material.companyId ?? material.company_id);
  const projectId = Number(project.id ?? material.projectId ?? material.project_id);
  let pending = 0;
  let rejected = 0;
  (inspections || []).forEach((row) => {
    if (!row || row.status === 'Аннулирована') return;
    if (String(row.materialName || row.material_name || '').trim() !== name) return;
    if ((String(row.unit || 'шт').trim() || 'шт') !== unit) return;
    if (pack(row.workPackage || row.work_package) !== workPackage) return;
    const rowCompany = Number(row.companyId ?? row.company_id);
    const rowProject = Number(row.projectId ?? row.project_id);
    if (companyId && rowCompany && companyId !== rowCompany) return;
    if (projectId && rowProject && projectId !== rowProject) return;
    if (!rowCompany && !rowProject && String(row.projectName || row.project || '') !== String(project.name || '')) return;
    const amount = qty(row.remainingQuantity ?? row.remaining_quantity ?? row.quantity);
    if (!row.inspected) pending += amount;
    else if (REJECTED.has(String(row.visualInspectionResult || row.visual_inspection_result || '').trim())) rejected += amount;
  });
  const usable = Math.max(0, stock - pending - rejected);
  let reason = '';
  if (pending > 0 && usable < stock) reason = 'Ждёт входного контроля';
  else if (rejected > 0 && usable < stock) reason = 'Отклонено по качеству';
  return { stock, usable, pending, rejected, reason };
}

export function admittedStockQty(args) {
  return inspectionAdmission(args).usable;
}
