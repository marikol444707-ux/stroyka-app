import { estimateQualityRows } from '../utils/estimateReviewUtils';
import React from 'react';
import EstimateColumnImport from './EstimateColumnImport';
import EstimateLinesPreview from './EstimateLinesPreview';
import EstimateImportSettings from './EstimateImportSettings';
import EstimateImportSupportedFormat from './EstimateImportSupportedFormat';
import EstimateImportUploadButton from './EstimateImportUploadButton';

export default function EstimateImportView({
  API,
  companyId,
  C,
  card,
  inp,
  projects,
  newEstimate,
  setNewEstimate,
  nextEstimateVersionFor,
  estimatePackages,
  canActivate = true,
  onFileChange,
  saving=false,
  showMoney=true,
  importValidating = false,
  importPreview = null,
  onConfirmImport,
  onCancelImport,
}) {
  const fractions = React.useMemo(() => importPreview?.est
    ? estimateQualityRows({ ...importPreview.est, id: importPreview.est.id || 'preview' })
        .filter(row => row.status === 'Дробное количество шт') : [], [importPreview]);
  const totals = importPreview?.data?.meta;
  const money = value => Number(value).toLocaleString('ru-RU', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' ₽';
  const projectSelected = Boolean(newEstimate.projectId);
  return (
    <div>
      <h3 style={{ color: C.text, marginBottom: '15px', fontSize: '15px', fontWeight: '700' }}>
        Импорт сметы
      </h3>
      <div style={{ ...card, padding: '20px', marginBottom: '20px' }}>
        <p style={{ color: C.textSec, fontSize: '13px', marginBottom: '15px' }}>
          Загрузите Excel файл из Гранд Сметы — система автоматически распознает разделы и позиции.
        </p>
        <EstimateImportSettings
          API={API}
          companyId={companyId}
          inp={inp}
          projects={projects}
          newEstimate={newEstimate}
          setNewEstimate={setNewEstimate}
          nextEstimateVersionFor={nextEstimateVersionFor}
          estimatePackages={estimatePackages}
          canActivate={canActivate}
        />
        <EstimateImportUploadButton
          C={C}
          onFileChange={onFileChange}
          disabled={!projectSelected || importValidating || saving}
          disabledReason={!projectSelected ? 'Сначала выберите объект' : ''}
          loading={importValidating}
        />
        <EstimateImportSupportedFormat C={C} />
        <EstimateColumnImport key={newEstimate.projectId} API={API} companyId={companyId} disabled={!projectSelected || importValidating || saving}
          onReset={onCancelImport} onFileChange={onFileChange}/>
        {importPreview?.est && (
          <div role="region" aria-label="Предпросмотр импорта" style={{marginTop: '16px', padding: '12px', border: '1px solid ' + C.border, borderRadius: '10px'}}>
            <b style={{color: C.text}}>Предпросмотр, смета ещё не сохранена</b>
            <p style={{color: C.textSec, fontSize: '13px', margin: '8px 0'}}>
              {importPreview.est.name + ' · ' + importPreview.est.workPackage + ' · ' + importPreview.est.status
                + ' · разделов ' + importPreview.sectionCount + ' · строк ' + importPreview.lineCount}
            </p>
            {importPreview.mapped && <EstimateLinesPreview sections={importPreview.est.sections} showMoney={showMoney}/>}
            {fractions.length > 0 && <details style={{marginBottom:12}}>
              <summary>Проверьте дробные количества штучных материалов и работ ({fractions.length})</summary>
              <p>Сверьте единицы с оригиналом. Количества сохранены без округления.</p>
              <ol>{fractions.map(row => <li key={row.key}>{row.sectionName} · строка {row.itemIdx + 1} · {row.itemName} — {row.normalizedQuantity} {row.normalizedUnit}</li>)}</ol>
            </details>}
            {totals?.requiresReview && <p role="alert" style={{color:C.danger}}>
              Сохранение только в черновик. {totals.warning}
            </p>}
            {totals?.totalMismatch && <p role="alert" style={{color:C.danger}}>
              Итоги не совпадают. В файле {money(totals.declaredTotal)}, по строкам {money(totals.parsedTotal)}.
              Расхождение {money(totals.difference)}. Перед активацией сверьте черновик с оригиналом.
            </p>}
            <div style={{alignItems:'center',flexWrap:'wrap',display: 'flex', gap: '8px'}}>
              <button type="button" disabled={saving} onClick={onConfirmImport} style={{padding: '8px 12px'}}>
                {totals?.totalMismatch || totals?.requiresReview ? 'Сохранить черновик' : 'Сохранить импорт'}
              </button>
              <button type="button" disabled={saving} onClick={onCancelImport} style={{padding: '8px 12px'}}>Отмена</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
