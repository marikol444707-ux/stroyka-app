// A requirement statement is a project total, not a package-level stock ledger.
// Input rows have already passed owner scoping, canonical alias resolution,
// unit conversion, receipt deduplication and request allocation. Do not repeat
// those decisions here or combine similar-looking names by a fuzzy match.
export function summarizeProjectMaterialRequirements(rows) {
  const groups = new Map();
  for (const row of rows) {
    // Reconciliation emits normalized physical units. Unknown or conflicting
    // units are kept separate; never add e.g. a count of sheets to square metres.
    const key = row.materialKey && row.unit && !row.unitMismatch
      ? JSON.stringify([row.materialKey, row.unit]) : Symbol();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map(group => {
    if (group.length === 1) return group[0];
    const sum = field => group.reduce((total,row) => total + Number(row[field] || 0), 0);
    const unique = field => [...new Set(group.flatMap(row => row[field] || []))];
    const combined = {...group[0]};
    // Sum primitive evidence; do not sum per-package shortage / toBuy (a
    // package with receipts and no plan must still cover the object's plan).
    for (const field of ['planQty','planSum','normPlanQty','requested','inTransit',
      'invoiceReceived','supplyReceived','received','movedNet','supplied','issued',
      'used','masterBalance','stock','expectedStock','usedWithoutIssue',
      'invalidPlanCount','normSourceCount']) combined[field] = sum(field);
    for (const field of ['sections','workRefs','reviewReasons']) combined[field] = unique(field);
    for (const field of ['planDetails','invalidPlanDetails','normDetails','invoiceDetails',
      'supplyDetails','movementDetails']) combined[field] = group.flatMap(row => row[field] || []);
    const {planQty,normPlanQty,supplied,requested,inTransit,stock,expectedStock,used} = combined;
    const reviewRequired = group.some(row => row.reviewRequired || row.invalidPlanCount > 0);
    const coveredWithPipeline = supplied + requested + inTransit;
    const controlPlanQty = planQty > 0 ? planQty : normPlanQty;
    const stockDiff = stock - expectedStock;
    return {
      ...combined,
      // This row is for printing only; the per-package rows remain unchanged.
      workPackage:'',packageName:'',planSourceCount:combined.planDetails.length,
      reviewRequired,procurementEligible:planQty > 0 && !reviewRequired,
      controlPlanQty,coveredWithPipeline,stockDiff,stockMismatch:Math.abs(stockDiff) > 0.0001,
      normOverEstimateQty: planQty > 0 ? Math.max(0,normPlanQty-planQty) : normPlanQty,
      usedOverControlQty: controlPlanQty > 0 ? Math.max(0,used-controlPlanQty) : 0,
      shortage: planQty > 0 ? Math.max(0,planQty-supplied) : 0,
      toBuy: planQty > 0 && !reviewRequired ? Math.max(0,planQty-coveredWithPipeline) : 0,
      over: controlPlanQty > 0 ? Math.max(0,supplied-controlPlanQty) : coveredWithPipeline,
      isOutsideEstimate: !planQty && !normPlanQty && (coveredWithPipeline > 0 || stock > 0 || combined.issued > 0 || used > 0),
    };
  }).sort((a,b) => (b.toBuy-a.toBuy) || (b.shortage-a.shortage) || (Number(b.isOutsideEstimate)-Number(a.isOutsideEstimate)) || a.name.localeCompare(b.name,'ru'));
}
