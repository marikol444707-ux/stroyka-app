export function applyRecognizedForm(current, incoming, {overwrite = false} = {}) {
  const next = {...(current || {})};
  Object.entries(incoming || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || String(value).trim() === '') return;
    if (!overwrite && String(next[key] || '').trim()) return;
    next[key] = value;
  });
  return next;
}

export function clientFormFromRecognition(result) {
  const form = result?.form || {};
  const extracted = result?.extracted || {};
  return {
    name: form.fullName || form.name || extracted.counterpartyName || '',
    inn: form.inn || extracted.inn || '',
    kpp: form.kpp || extracted.kpp || '',
    ogrn: form.ogrn || extracted.ogrn || '',
    phone: form.phone || extracted.phone || '',
    email: form.email || extracted.email || '',
    legalAddress: form.legalAddress || extracted.legalAddress || '',
    actualAddress: form.actualAddress || extracted.postalAddress || extracted.legalAddress || '',
    directorName: form.directorName || extracted.signerName || '',
    directorPosition: form.directorPosition || extracted.signerPosition || '',
    basis: form.basis || extracted.signerBasis || '',
    bankName: form.bankName || extracted.bank || '',
    bik: form.bik || extracted.bik || '',
    rs: form.rs || extracted.bankAccount || '',
    ks: form.ks || extracted.corrAccount || '',
  };
}

function recognizedShortName(result, fullName) {
  return result?.form?.shortName || result?.extracted?.counterpartyShortName || fullName;
}

export function companyFormFromRecognition(result) {
  const mapped = clientFormFromRecognition(result);
  return {
    fullName: mapped.name,
    shortName: recognizedShortName(result, mapped.name),
    inn: mapped.inn,
    kpp: mapped.kpp,
    ogrn: mapped.ogrn,
    legalAddress: mapped.legalAddress,
    actualAddress: mapped.actualAddress,
    phone: mapped.phone,
    email: mapped.email,
    directorName: mapped.directorName,
    directorPosition: mapped.directorPosition,
    basis: mapped.basis,
    bankName: mapped.bankName,
    bik: mapped.bik,
    rs: mapped.rs,
    ks: mapped.ks,
  };
}

export function counterpartyValuesFromRecognition(result) {
  const mapped = clientFormFromRecognition(result);
  return {
    counterparty_full_name: mapped.name,
    counterparty_short_name: recognizedShortName(result, mapped.name),
    counterparty_name: mapped.name,
    counterparty_inn: mapped.inn,
    counterparty_kpp: mapped.kpp,
    counterparty_ogrn: mapped.ogrn,
    counterparty_legal_address: mapped.legalAddress,
    counterparty_postal_address: mapped.actualAddress,
    counterparty_bank_name: mapped.bankName,
    counterparty_bik: mapped.bik,
    counterparty_rs: mapped.rs,
    counterparty_ks: mapped.ks,
    counterparty_signer_position: mapped.directorPosition,
    counterparty_signer_fio: mapped.directorName,
    counterparty_signer_basis: mapped.basis,
    counterparty_phone: mapped.phone,
    counterparty_email: mapped.email,
    person_fio: mapped.name,
    person_phone: mapped.phone,
    person_email: mapped.email,
    person_inn: mapped.inn,
    person_reg_address: mapped.legalAddress,
  };
}
