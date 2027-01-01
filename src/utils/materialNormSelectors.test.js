import { buildEstimateWorkNormRequirementRows, buildPersonalMaterialRowsForProject } from './materialNormSelectors';
import { materialLookupText } from './materialMatchUtils';

describe('buildEstimateWorkNormRequirementRows traceability', () => {
  test('keeps estimate, work, rule and formula for every norm calculation', () => {
    const rows = buildEstimateWorkNormRequirementRows({
      project: { companyId: 1, projectId: 1, projectName: 'Тестовый объект' },
      activeEstimatesForProject: () => [{
        id: 10,
        name: 'Активная смета',
        workPackage: 'Общестрой',
        sections: [{
          name: 'Стены',
          items: [{
            id: 100,
            itemType: 'work',
            name: 'Штукатурка наружных стен',
            quantity: 10,
            unit: 'м2',
          }],
        }],
      }],
      normRequirementsForWork: () => [{
        ruleId: 'plaster_mix',
        scope: 'base',
        name: 'Штукатурная смесь',
        quantity: 85,
        unit: 'кг',
        normSource: 'штукатурная смесь 8.5 кг/м2 на 10 мм',
        rule: {
          ruleKey: 'plaster_mix',
          qtyPerUnit: 8.5,
          workUnit: 'м2',
          materialUnit: 'кг',
          thicknessBaseMm: 10,
          defaultThicknessMm: 10,
        },
      }],
      materialNameKey: materialLookupText,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceType: 'norm_hint',
      procurementEligible: false,
      planQty: 85,
    });
    expect(rows[0].works).toHaveLength(1);
    expect(rows[0].works[0]).toMatchObject({
      estimateId: 10,
      estimateName: 'Активная смета',
      itemId: 100,
      name: 'Штукатурка наружных стен',
      section: 'Стены',
      packageName: 'Общестрой',
      requiredQty: 85,
      requiredUnit: 'кг',
      ruleId: 'plaster_mix',
      ruleScope: 'base',
      formula: {
        workQty: 10,
        workUnit: 'м2',
        qtyPerUnit: 8.5,
        materialUnit: 'кг',
        thicknessBaseMm: 10,
        thicknessMm: 10,
        requiredQty: 85,
        requiredUnit: 'кг',
      },
    });
  });
});

describe('personal material balance identity', () => {
  const base = {
    projectName: 'Объект', personName: 'Иван Петров', personId: 41,
    canonicalMaterialMeta: (_project, name, unit) => ({name, unit}),
    parseJournalMaterials: value => value || [],
    materialNameKey: materialLookupText,
    materialTransfers: [{projectName: 'Объект', toPerson: 'Иван Петров', toUserId: 41,
      materialName: 'Кабель', unit: 'м', quantity: 10, signed: true}],
  };
  const row = overrides => buildPersonalMaterialRowsForProject({...base, ...overrides})[0];

  test('a journal user ID excludes another worker with the same name', () => {
    expect(row({workJournal: [{project: 'Объект', masterId: 42, masterName: 'Иван Петров',
      materialsUsed: [{name: 'Кабель', unit: 'м', quantity: 4}]}]})).toMatchObject({quantity: 10, used: 0});
  });

  test.each([
    {sourceType: 'material_return_user', sourceId: 42},
    {source_type: 'material_return_user', source_id: 42},
    {sourceType: 'material_return_user'},
  ])('an identified return cannot fall back to a matching name: %p', source => {
    expect(row({history: [{project: 'Объект', type: 'возврат от мастера', issuedBy: 'Иван Петров',
      material: 'Кабель', unit: 'м', quantity: 3, ...source}]})).toMatchObject({quantity: 10, returned: 0});
  });

  test('renamed workers retain consumption and returns linked to their user ID', () => {
    expect(row({
      workJournal: [{project: 'Объект', master_id: '41', master_name: 'Прежняя фамилия',
        materials_used: [{name: 'Кабель', unit: 'м', quantity: 2}]}],
      history: [{project: 'Объект', type: 'возврат от мастера', issued_by: 'Прежняя фамилия',
        source_type: 'material_return_user', source_id: '41', material: 'Кабель', unit: 'м', quantity: 3}],
    })).toMatchObject({quantity: 5, used: 2, returned: 3});
  });

  test('historical name-only consumption and returns remain visible', () => {
    expect(row({
      workJournal: [{project: 'Объект', masterName: 'Иван Петров', materialsUsed: [{name: 'Кабель', unit: 'м', quantity: 2}]}],
      history: [{project: 'Объект', type: 'возврат от мастера', issuedBy: 'Иван Петров', material: 'Кабель', unit: 'м', quantity: 3}],
    })).toMatchObject({quantity: 5, used: 2, returned: 3});
  });

  test.each(['Отклонено', 'Аннулировано'])(
    'v2 work with status %s still consumes only its personal source', status => {
      expect(row({workJournal: [{
        project: 'Объект', masterId: 41, masterName: 'Иван Петров',
        status, materialAccountingVersion: 2,
        materialsUsed: [{name: 'Кабель', unit: 'м', quantity: 7,
          personalQuantity: 2, warehouseQuantity: 5, warehouseMaterialId: 31}],
      }]})).toMatchObject({quantity: 8, used: 2});
    },
  );

  test.each(['Отклонено', 'Аннулировано'])(
    'legacy work with status %s contributes no personal consumption', status => {
      expect(row({workJournal: [{
        project: 'Объект', masterId: 41, masterName: 'Иван Петров', status,
        materialsUsed: [{name: 'Кабель', unit: 'м', quantity: 7}],
      }]})).toMatchObject({quantity: 10, used: 0});
    },
  );

  test('v2 database field names preserve personal consumption after annulment', () => {
    expect(row({workJournal: [{
      project: 'Объект', master_id: 41, master_name: 'Прежняя фамилия',
      status: 'Аннулировано', material_accounting_version: 2,
      materials_used: [{name: 'Кабель', unit: 'м', quantity: 7,
        personalQuantity: 2, warehouseQuantity: 5, warehouseMaterialId: 31}],
    }]})).toMatchObject({quantity: 8, used: 2});
  });

  test.each([1, 2])('v%s counts each line against its own signed issue only', version => {
    const journal = {project: 'Объект', masterId: 41, status: 'Подтверждено',
      workPackage: 'Пакет-1', materialAccountingVersion: version,
      materialsUsed: [
        {name: 'Кабель', unit: 'м', quantity: 1, personalQuantity: 1, work_package: 'Пакет-3'},
        {name: 'Кабель', unit: 'м', quantity: 2, personalQuantity: 2, workPackage: 'Основная'},
      ]};
    const options = {workJournal: [journal], materialTransfers: [
      ...base.materialTransfers, {...base.materialTransfers[0], work_package: 'Пакет-3', quantity: 1},
    ]};
    // Personal balance is object-wide: a work package must not hide a signed
    // issue or a write-off recorded under another package.
    expect(row({...options, workPackage: 'Пакет-3'})).toMatchObject({received: 11, used: 3, quantity: 8});
    expect(row({...options, workPackage: 'Основная'})).toMatchObject({received: 11, used: 3, quantity: 8});
    expect(row({...options, workPackage: 'Не выбран'})).toMatchObject({received: 11, used: 3, quantity: 8});
    expect(row({workJournal: [journal]})).toMatchObject({received: 10, used: 3, quantity: 7});
  });

  test('aggregates cross-package gypsum with historical litre alias into sheets', () => {
    const result = buildPersonalMaterialRowsForProject({
      ...base,
      workPackage: 'Раздел 2',
      materialTransfers: [{...base.materialTransfers[0], materialName: 'Гипсокартон', unit: 'лист', quantity: 6,
        workPackage: 'Раздел 1'}],
      workJournal: [{project: 'Объект', masterId: 41, masterName: 'Иван Петров', workPackage: 'Раздел 2',
        materialsUsed: [{name: 'Гипсокартон', unit: 'л', quantity: 2}]}],
      canonicalMaterialMeta: (_project, name, unit) => ({name, unit}),
    });
    expect(result[0]).toMatchObject({name: 'Гипсокартон', unit: 'лист', received: 6, used: 2, quantity: 4});
  });

  test('does not convert liquid primer for gypsum board into sheets', () => {
    const result = buildPersonalMaterialRowsForProject({
      ...base,
      materialTransfers: [{...base.materialTransfers[0], materialName: 'Грунтовка для гипсокартона', unit: 'л', quantity: 5}],
      canonicalMaterialMeta: (_project, name, unit) => ({name, unit}),
    });
    expect(result[0]).toMatchObject({name: 'Грунтовка для гипсокартона', unit: 'л', quantity: 5});
  });

  test('keeps an authorized package for aggregated personal return', () => {
    const result = buildPersonalMaterialRowsForProject({
      ...base,
      workPackage: '',
      materialTransfers: [{
        ...base.materialTransfers[0],
        workPackage: 'Электрика',
        quantity: 5,
      }],
    });
    expect(result[0]).toMatchObject({
      quantity: 5,
      workPackage: 'Электрика',
      returnWorkPackage: 'Электрика',
      returnWorkPackages: ['Электрика'],
    });
  });

  test('v2 consumption uses the material source package, not the journal work package', () => {
    expect(row({
      workPackage: 'Пакет-3',
      materialTransfers: [{projectName: 'Объект', toPerson: 'Иван Петров', toUserId: 41,
        materialName: 'Кабель', unit: 'м', quantity: 2, signed: true, workPackage: 'Пакет-3'}],
      workJournal: [{project: 'Объект', masterId: 41, masterName: 'Иван Петров',
        workPackage: 'Пакет-1', materialAccountingVersion: 2,
        materialsUsed: [{name: 'Кабель', unit: 'м', personalQuantity: 2,
          warehouseQuantity: 0, workPackage: 'Пакет-3'}]}],
    })).toMatchObject({workPackage: 'Пакет-3', received: 2, used: 2, quantity: 0});
  });
});
